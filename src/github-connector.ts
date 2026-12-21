import type { Store } from './storage.js';
import { createHash } from 'node:crypto';

export type GitHubRepository = {
  id: number; fullName: string; private: boolean; archived: boolean; defaultBranch: string;
  url: string; updatedAt: string | null;
};
type Session = { login: string; credentialHash: string; controller: AbortController; nextRequestAt: number; busy: boolean };
const API = 'https://api.github.com';
const MAX_RESPONSE_BYTES = 1_048_576;
const TIMEOUT_MS = 15_000;

export class GitHubConnectorError extends Error {
  constructor(readonly code: string, readonly retryAt?: number) { super(code); }
}

function tokenFromEnvironment(env: NodeJS.ProcessEnv): string | undefined {
  const token = env.ECHA_GITHUB_TOKEN;
  return token && token.length >= 16 && token.length <= 512 && /^[A-Za-z0-9_]+$/u.test(token) ? token : undefined;
}
const credentialHash = (token: string) => createHash('sha256').update(token).digest('hex');

async function boundedJson(response: Response): Promise<unknown> {
  if (Number(response.headers.get('content-length') ?? 0) > MAX_RESPONSE_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw new GitHubConnectorError('GITHUB_RESPONSE_TOO_LARGE');
  }
  if (!response.body) throw new GitHubConnectorError('GITHUB_INVALID_RESPONSE');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => {});
        throw new GitHubConnectorError('GITHUB_RESPONSE_TOO_LARGE');
      }
      chunks.push(part.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch (error) {
    if (error instanceof GitHubConnectorError) throw error;
    throw new GitHubConnectorError('GITHUB_INVALID_RESPONSE');
  } finally { reader.releaseLock(); }
}

function repository(value: unknown): GitHubRepository | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const r = value as Record<string, unknown>;
  if (!Number.isSafeInteger(r.id) || (r.id as number) <= 0 || typeof r.full_name !== 'string' ||
      !/^[A-Za-z0-9_-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/u.test(r.full_name) ||
      typeof r.private !== 'boolean' || typeof r.archived !== 'boolean' || typeof r.default_branch !== 'string' ||
      r.default_branch.length > 255 || /[\x00-\x1f\x7f]/u.test(r.default_branch)) return undefined;
  const updatedAt = typeof r.updated_at === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/u.test(r.updated_at) ? r.updated_at : null;
  return { id: r.id as number, fullName: r.full_name, private: r.private, archived: r.archived,
    defaultBranch: r.default_branch, url: `https://github.com/${r.full_name}`, updatedAt };
}

/** Read-only, project-scoped GitHub access. Connection consent is process-local and never persisted. */
export class GitHubConnector {
  private readonly sessions = new Map<string, Session>();
  private readonly connecting = new Map<string, AbortController>();
  private requestBusy = false;
  private nextRequestAt = 0;
  constructor(private readonly store: Pick<Store, 'getProject' | 'getProjectPrivacyPolicy'>,
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly fetcher: typeof fetch = fetch,
    private readonly now: () => number = Date.now) {}

  private project(projectId: string) {
    if (!this.store.getProject(projectId)) throw new GitHubConnectorError('PROJECT_NOT_FOUND');
  }
  /** Call synchronously after a project privacy change to cancel active external requests. */
  enforceProjectPrivacy(projectId: string): void {
    if (this.store.getProjectPrivacyPolicy(projectId)?.privacy !== 'cloud-assisted') {
      this.connecting.get(projectId)?.abort();
      this.sessions.get(projectId)?.controller.abort();
      this.sessions.delete(projectId);
    }
  }
  private requireExternalAccess(projectId: string) {
    this.project(projectId);
    this.enforceProjectPrivacy(projectId);
    if (this.store.getProjectPrivacyPolicy(projectId)?.privacy !== 'cloud-assisted') {
      throw new GitHubConnectorError('GITHUB_LOCAL_ONLY');
    }
  }
  private currentSession(projectId: string) {
    this.enforceProjectPrivacy(projectId);
    const session = this.sessions.get(projectId);
    const token = tokenFromEnvironment(this.env);
    if (session && (!token || credentialHash(token) !== session.credentialHash)) {
      session.controller.abort();
      this.sessions.delete(projectId);
      return undefined;
    }
    return session;
  }
  status(projectId: string) {
    this.project(projectId);
    const session = this.currentSession(projectId);
    const retryAt = Math.max(this.nextRequestAt, session?.nextRequestAt ?? 0);
    return { configured: !!tokenFromEnvironment(this.env), connected: !!session,
      privacy: this.store.getProjectPrivacyPolicy(projectId)?.privacy ?? 'local-only',
      ...(session ? { login: session.login } : {}), ...(retryAt > this.now() ? { retryAt } : {}) };
  }
  private async request(path: '/user' | '/user/repos', token: string, signal: AbortSignal, page?: number) {
    if (this.nextRequestAt > this.now()) throw new GitHubConnectorError('GITHUB_RATE_LIMITED', this.nextRequestAt);
    if (this.requestBusy) throw new GitHubConnectorError('GITHUB_BUSY');
    this.requestBusy = true;
    try {
      const result = await this.requestOnce(path, token, signal, page);
      if (result.retryAt) this.nextRequestAt = result.retryAt;
      return result;
    } catch (error) {
      if (error instanceof GitHubConnectorError && error.code === 'GITHUB_RATE_LIMITED') {
        this.nextRequestAt = error.retryAt ?? this.now() + 60_000;
      }
      throw error;
    } finally { this.requestBusy = false; }
  }
  private async requestOnce(path: '/user' | '/user/repos', token: string, signal: AbortSignal, page?: number) {
    const url = new URL(path, API);
    if (path === '/user/repos') {
      url.searchParams.set('per_page', '50');
      url.searchParams.set('page', String(page));
      url.searchParams.set('sort', 'full_name');
    }
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    let response: Response;
    try {
      response = await this.fetcher(url, { method: 'GET', redirect: 'error', signal: AbortSignal.any([signal, timeout]),
        headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`,
          'x-github-api-version': '2022-11-28', 'user-agent': 'ECHA-readonly-connector' } });
    } catch {
      throw new GitHubConnectorError(signal.aborted ? 'GITHUB_DISCONNECTED' : timeout.aborted ? 'GITHUB_TIMEOUT' : 'GITHUB_UNAVAILABLE');
    }
    const remaining = response.headers.get('x-ratelimit-remaining');
    const reset = Number(response.headers.get('x-ratelimit-reset'));
    const retry = Number(response.headers.get('retry-after'));
    const retryAt = Number.isFinite(retry) && retry > 0 ? this.now() + retry * 1000 :
      remaining === '0' && Number.isFinite(reset) && reset > 0 ? reset * 1000 : this.now() + 60_000;
    let secondaryLimit = false;
    if (response.status === 403 && remaining !== '0' && !response.headers.has('retry-after')) {
      const error = await boundedJson(response).catch(() => null) as { message?: unknown } | null;
      secondaryLimit = typeof error?.message === 'string' && /secondary rate limit|abuse detection/iu.test(error.message);
    }
    if (response.status === 429 || (response.status === 403 && (remaining === '0' || response.headers.has('retry-after') || secondaryLimit))) {
      await response.body?.cancel().catch(() => {});
      throw new GitHubConnectorError('GITHUB_RATE_LIMITED', Math.max(this.now() + 1000, retryAt));
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new GitHubConnectorError(response.status === 401 ? 'GITHUB_AUTH_FAILED' :
        response.status === 403 ? 'GITHUB_FORBIDDEN' : 'GITHUB_UNAVAILABLE');
    }
    const data = await boundedJson(response);
    return { data, link: response.headers.get('link'), ...(remaining === '0' ? { retryAt } : {}) };
  }
  async connect(projectId: string, signal: AbortSignal) {
    this.requireExternalAccess(projectId);
    this.currentSession(projectId);
    const token = tokenFromEnvironment(this.env);
    if (!token) throw new GitHubConnectorError('GITHUB_NOT_CONFIGURED');
    if (this.connecting.has(projectId) || this.sessions.has(projectId)) throw new GitHubConnectorError('GITHUB_ALREADY_CONNECTED');
    if (this.sessions.size + this.connecting.size >= 64) throw new GitHubConnectorError('GITHUB_CAPACITY');
    const controller = new AbortController();
    this.connecting.set(projectId, controller);
    try {
      const result = await this.request('/user', token, AbortSignal.any([signal, controller.signal]));
      this.requireExternalAccess(projectId);
      if (tokenFromEnvironment(this.env) !== token) throw new GitHubConnectorError('GITHUB_NOT_CONFIGURED');
      const data = result.data as { login?: unknown } | null;
      if (!data || typeof data.login !== 'string' || !/^[A-Za-z0-9-]{1,100}$/u.test(data.login)) throw new GitHubConnectorError('GITHUB_INVALID_RESPONSE');
      if (controller.signal.aborted || signal.aborted) throw new GitHubConnectorError('GITHUB_DISCONNECTED');
      this.sessions.set(projectId, { login: data.login, credentialHash: credentialHash(token), controller, nextRequestAt: result.retryAt ?? 0, busy: false });
      return this.status(projectId);
    } finally { this.connecting.delete(projectId); }
  }
  disconnect(projectId: string) {
    this.project(projectId);
    this.connecting.get(projectId)?.abort();
    const session = this.sessions.get(projectId);
    session?.controller.abort();
    this.sessions.delete(projectId);
    return { disconnected: true };
  }
  async repositories(projectId: string, page: number, signal: AbortSignal) {
    this.requireExternalAccess(projectId);
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000) throw new GitHubConnectorError('GITHUB_INVALID_PAGE');
    const session = this.currentSession(projectId);
    if (!session) throw new GitHubConnectorError('GITHUB_NOT_CONNECTED');
    if (session.nextRequestAt > this.now()) throw new GitHubConnectorError('GITHUB_RATE_LIMITED', session.nextRequestAt);
    if (session.busy) throw new GitHubConnectorError('GITHUB_BUSY');
    const token = tokenFromEnvironment(this.env);
    if (!token || credentialHash(token) !== session.credentialHash) {
      this.disconnect(projectId); throw new GitHubConnectorError('GITHUB_NOT_CONFIGURED');
    }
    session.busy = true;
    try {
      const result = await this.request('/user/repos', token, AbortSignal.any([signal, session.controller.signal]), page);
      this.requireExternalAccess(projectId);
      if (this.currentSession(projectId) !== session) throw new GitHubConnectorError('GITHUB_DISCONNECTED');
      if (session.controller.signal.aborted || signal.aborted) throw new GitHubConnectorError('GITHUB_DISCONNECTED');
      if (result.retryAt) session.nextRequestAt = result.retryAt;
      if (!Array.isArray(result.data) || result.data.length > 50) throw new GitHubConnectorError('GITHUB_INVALID_RESPONSE');
      const repos = result.data.map(repository);
      if (repos.some(repo => !repo)) throw new GitHubConnectorError('GITHUB_INVALID_RESPONSE');
      // Never follow a server-provided URL with credentials. Only recognize the expected next page.
      let hasNext = false;
      for (const entry of (result.link ?? '').split(',')) {
        const match = /^\s*<([^>]+)>;\s*rel="next"\s*$/u.exec(entry);
        if (!match) continue;
        try {
          const next = new URL(match[1]!);
          hasNext = next.origin === API && next.pathname === '/user/repos' &&
            next.searchParams.get('page') === String(page + 1) && page < 1000;
        } catch { /* Ignore malformed pagination links. */ }
      }
      return { repositories: repos as GitHubRepository[], page, nextPage: hasNext ? page + 1 : null };
    } catch (error) {
      if (error instanceof GitHubConnectorError && error.code === 'GITHUB_RATE_LIMITED') session.nextRequestAt = error.retryAt ?? this.now() + 60_000;
      if (error instanceof GitHubConnectorError && error.code === 'GITHUB_AUTH_FAILED') this.disconnect(projectId);
      throw error;
    } finally { session.busy = false; }
  }
  dispose() {
    for (const controller of this.connecting.values()) controller.abort();
    for (const session of this.sessions.values()) session.controller.abort();
    this.sessions.clear();
  }
}
