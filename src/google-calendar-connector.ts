import { createHash } from 'node:crypto';
import type { Store } from './storage.js';
import { googleOAuthConfiguration, refreshGoogleCalendarToken, revokeGoogleCalendarToken } from './google-oauth-token.js';

const ENDPOINT = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const MAX_BYTES = 524_288;
const SESSION_MS = 15 * 60_000;
const WINDOW_MS = 7 * 24 * 60 * 60_000;
type CalendarSession = { controller: AbortController; hash: string; token: string; tokenExpiresAt: number; expiresAt: number; start: number;
  cursors: Map<number, string>; busy: boolean };
export type CalendarEvent = { id: string; title: string; start: string; end: string | null; allDay: boolean };
export class CalendarConnectorError extends Error {
  constructor(readonly code: string, readonly retryAt?: number) { super(code); }
}

function credential(env: NodeJS.ProcessEnv, now: number) {
  const token = env.ECHA_GOOGLE_CALENDAR_ACCESS_TOKEN;
  const expiry = env.ECHA_GOOGLE_CALENDAR_TOKEN_EXPIRES_AT;
  const expiresAt = expiry ? Date.parse(expiry) : NaN;
  if (!token || !/^[A-Za-z0-9._~+/=-]{16,2048}$/u.test(token) || !Number.isFinite(expiresAt) || expiresAt <= now) return undefined;
  return { token, expiresAt, hash: createHash('sha256').update(token).update(String(expiresAt)).digest('hex') };
}
function oauthIdentity(env: NodeJS.ProcessEnv) {
  const config = googleOAuthConfiguration(env);
  return config ? createHash('sha256').update(JSON.stringify(config)).digest('hex') : undefined;
}
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
async function readJson(response: Response) {
  if (Number(response.headers.get('content-length') ?? 0) > MAX_BYTES || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new CalendarConnectorError('CALENDAR_INVALID_RESPONSE');
  }
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_BYTES) { await reader.cancel().catch(() => {}); throw new CalendarConnectorError('CALENDAR_INVALID_RESPONSE'); }
      chunks.push(part.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch { throw new CalendarConnectorError('CALENDAR_INVALID_RESPONSE'); }
  finally { reader.releaseLock(); }
}
function event(value: unknown): CalendarEvent | undefined {
  if (!object(value) || typeof value.id !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/u.test(value.id) ||
      !object(value.start)) return undefined;
  const date = typeof value.start.date === 'string' ? value.start.date : undefined;
  const start = date ?? value.start.dateTime;
  const end = object(value.end) ? value.end.date ?? value.end.dateTime : null;
  const validDate = (candidate: unknown): candidate is string => typeof candidate === 'string' &&
    /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d))?$/u.test(candidate) && Number.isFinite(Date.parse(candidate));
  if (!validDate(start) || (end !== null && !validDate(end))) return undefined;
  const title = typeof value.summary === 'string' ? value.summary.replace(/[\x00-\x1f\x7f]/gu, ' ').slice(0, 200) : 'Untitled event';
  return { id: value.id, title, start, end: typeof end === 'string' ? end : null, allDay: !!date };
}

/** Explicit project consent for read-only access to the primary calendar. */
export class GoogleCalendarConnector {
  private sessions = new Map<string, CalendarSession>();
  private connecting = new Map<string, AbortController>();
  private cooldown = 0;
  private requestBusy = false;
  private revoking = false;
  private revokedIdentity: string | undefined;
  constructor(private readonly store: Pick<Store, 'getProject' | 'getProjectPrivacyPolicy'>,
    private readonly env: NodeJS.ProcessEnv = process.env, private readonly fetcher: typeof fetch = fetch,
    private readonly now: () => number = Date.now) {}
  private project(id: string) {
    if (!this.store.getProject(id)) throw new CalendarConnectorError('PROJECT_NOT_FOUND');
  }
  enforceProjectPrivacy(id: string) {
    if (this.store.getProjectPrivacyPolicy(id)?.privacy !== 'cloud-assisted') this.disconnect(id);
  }
  private session(id: string) {
    const current = this.sessions.get(id), cred = credential(this.env, this.now());
    const identity = current && current.hash === (googleOAuthConfiguration(this.env) ? oauthIdentity(this.env) : cred?.hash);
    if (current && (!identity || current.expiresAt <= this.now())) {
      current.controller.abort(); this.sessions.delete(id); return undefined;
    }
    return current;
  }
  private allowed(id: string) {
    this.project(id);
    this.enforceProjectPrivacy(id);
    if (this.store.getProjectPrivacyPolicy(id)?.privacy !== 'cloud-assisted') throw new CalendarConnectorError('CALENDAR_LOCAL_ONLY');
  }
  status(id: string) {
    this.project(id);
    this.enforceProjectPrivacy(id);
    const session = this.session(id);
    const oauth = oauthIdentity(this.env);
    return { configured: oauth ? oauth !== this.revokedIdentity : !!credential(this.env, this.now()),
      canRevokeGrant: !!oauth && oauth !== this.revokedIdentity, connected: !!session,
      privacy: this.store.getProjectPrivacyPolicy(id)?.privacy ?? 'local-only',
      ...(session ? { expiresAt: session.expiresAt } : {}), ...(this.cooldown > this.now() ? { retryAt: this.cooldown } : {}) };
  }
  private async request(token: string, signal: AbortSignal, start?: number, cursor?: string) {
    signal.throwIfAborted();
    if (this.cooldown > this.now()) throw new CalendarConnectorError('CALENDAR_RATE_LIMITED', this.cooldown);
    if (this.requestBusy) throw new CalendarConnectorError('CALENDAR_BUSY');
    this.requestBusy = true;
    try {
      const url = new URL(ENDPOINT);
      url.searchParams.set('fields', start === undefined ? 'kind' : 'items(id,summary,start,end),nextPageToken');
      url.searchParams.set('maxResults', start === undefined ? '1' : '50');
      if (start !== undefined) {
        url.searchParams.set('timeMin', new Date(start).toISOString());
        url.searchParams.set('timeMax', new Date(start + WINDOW_MS).toISOString());
        url.searchParams.set('singleEvents', 'true'); url.searchParams.set('orderBy', 'startTime');
        if (cursor) url.searchParams.set('pageToken', cursor);
      }
      const timeout = AbortSignal.timeout(15_000);
      let response: Response;
      try {
        response = await this.fetcher(url, { method: 'GET', redirect: 'error', signal: AbortSignal.any([signal, timeout]),
          headers: { authorization: `Bearer ${token}`, accept: 'application/json' } });
      } catch { throw new CalendarConnectorError(signal.aborted ? 'CALENDAR_DISCONNECTED' : timeout.aborted ? 'CALENDAR_TIMEOUT' : 'CALENDAR_UNAVAILABLE'); }
      let quotaLimited = false;
      if (response.status === 403) {
        const problem = await readJson(response).catch(() => null);
        const details = object(problem) && object(problem.error) && Array.isArray(problem.error.errors) ? problem.error.errors : [];
        quotaLimited = details.some(detail => object(detail) && ['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded'].includes(String(detail.reason)));
      }
      if (response.status === 429 || quotaLimited) {
        const seconds = Number(response.headers.get('retry-after'));
        this.cooldown = this.now() + (Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 86400) : 60) * 1000;
        await response.body?.cancel().catch(() => {});
        throw new CalendarConnectorError('CALENDAR_RATE_LIMITED', this.cooldown);
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new CalendarConnectorError(response.status === 401 ? 'CALENDAR_AUTH_FAILED' :
          response.status === 403 ? 'CALENDAR_FORBIDDEN' : 'CALENDAR_UNAVAILABLE');
      }
      const data = await readJson(response);
      signal.throwIfAborted();
      if (!object(data)) throw new CalendarConnectorError('CALENDAR_INVALID_RESPONSE');
      return data;
    } finally { this.requestBusy = false; }
  }
  async connect(id: string, signal: AbortSignal) {
    this.allowed(id);
    const legacy = credential(this.env, this.now()), config = googleOAuthConfiguration(this.env);
    const identity = config ? oauthIdentity(this.env) : legacy?.hash;
    if (!identity || identity === this.revokedIdentity) throw new CalendarConnectorError('CALENDAR_NOT_CONFIGURED');
    if (this.revoking || this.session(id) || this.connecting.has(id)) throw new CalendarConnectorError('CALENDAR_ALREADY_CONNECTED');
    if (this.sessions.size + this.connecting.size >= 64) throw new CalendarConnectorError('CALENDAR_CAPACITY');
    const controller = new AbortController();
    this.connecting.set(id, controller);
    try {
      const operation = AbortSignal.any([signal, controller.signal]);
      const cred = config ? await refreshGoogleCalendarToken(config, this.fetcher, operation, this.now) : legacy!;
      this.allowed(id);
      operation.throwIfAborted();
      await this.request(cred.token, operation);
      this.allowed(id);
      if (operation.aborted || (config ? oauthIdentity(this.env) : credential(this.env, this.now())?.hash) !== identity) throw new CalendarConnectorError('CALENDAR_DISCONNECTED');
      this.sessions.set(id, { controller, hash: identity, token: cred.token, tokenExpiresAt: cred.expiresAt,
        expiresAt: config ? this.now() + SESSION_MS : Math.min(cred.expiresAt, this.now() + SESSION_MS),
        start: this.now(), cursors: new Map(), busy: false });
      return this.status(id);
    } finally { this.connecting.delete(id); }
  }
  disconnect(id: string) {
    this.project(id);
    this.connecting.get(id)?.abort();
    this.sessions.get(id)?.controller.abort();
    this.sessions.delete(id);
    return { disconnected: true };
  }

  /** Revokes the configured Google grant, which can affect other clients in the same Google project. */
  async revoke(id: string, signal: AbortSignal) {
    this.allowed(id);
    const config = googleOAuthConfiguration(this.env);
    if (!config) throw new CalendarConnectorError('CALENDAR_NOT_CONFIGURED');
    const identity = oauthIdentity(this.env);
    if (this.revoking) throw new CalendarConnectorError('CALENDAR_BUSY');
    this.revoking = true;
    try {
      // All sessions share the configured grant. Stop them before requesting revocation.
      for (const projectId of new Set([...this.sessions.keys(), ...this.connecting.keys()])) this.disconnect(projectId);
      await revokeGoogleCalendarToken(config, this.fetcher, signal);
      this.revokedIdentity = identity;
      return { revoked: true };
    } finally { this.revoking = false; }
  }
  async events(id: string, page: number, signal: AbortSignal) {
    this.allowed(id);
    const session = this.session(id);
    if (!session) throw new CalendarConnectorError('CALENDAR_NOT_CONNECTED');
    if (!Number.isSafeInteger(page) || page < 1 || page > 10 || (page > 1 && !session.cursors.has(page))) {
      throw new CalendarConnectorError('CALENDAR_INVALID_PAGE');
    }
    if (session.busy) throw new CalendarConnectorError('CALENDAR_BUSY');
    session.busy = true;
    try {
      const operation = AbortSignal.any([signal, session.controller.signal]);
      if (session.tokenExpiresAt <= this.now() + 30_000) {
        const config = googleOAuthConfiguration(this.env);
        if (!config) throw new CalendarConnectorError('CALENDAR_AUTH_FAILED');
        let refreshed;
        try { refreshed = await refreshGoogleCalendarToken(config, this.fetcher, operation, this.now); }
        catch (error) {
          if (error instanceof CalendarConnectorError && error.code === 'CALENDAR_OAUTH_REJECTED') this.disconnect(id);
          throw error;
        }
        this.allowed(id);
        if (this.session(id) !== session || operation.aborted) throw new CalendarConnectorError('CALENDAR_DISCONNECTED');
        session.token = refreshed.token; session.tokenExpiresAt = refreshed.expiresAt;
      }
      const data = await this.request(session.token, operation, session.start, session.cursors.get(page));
      this.allowed(id);
      if (this.session(id) !== session || signal.aborted) throw new CalendarConnectorError('CALENDAR_DISCONNECTED');
      if (data.items !== undefined && (!Array.isArray(data.items) || data.items.length > 50)) throw new CalendarConnectorError('CALENDAR_INVALID_RESPONSE');
      const items = (data.items ?? []) as unknown[];
      const events = items.map(event);
      if (events.some(item => !item)) throw new CalendarConnectorError('CALENDAR_INVALID_RESPONSE');
      const next = data.nextPageToken;
      if (next !== undefined && (typeof next !== 'string' || next.length < 1 || next.length > 2048 || /[\x00-\x20\x7f]/u.test(next))) {
        throw new CalendarConnectorError('CALENDAR_INVALID_RESPONSE');
      }
      if (typeof next === 'string' && page < 10) session.cursors.set(page + 1, next);
      return { events: events as CalendarEvent[], page, nextPage: next && page < 10 ? page + 1 : null,
        truncated: !!next && page === 10, windowStart: new Date(session.start).toISOString(), windowEnd: new Date(session.start + WINDOW_MS).toISOString() };
    } catch (error) {
      if (error instanceof CalendarConnectorError && error.code === 'CALENDAR_AUTH_FAILED') this.disconnect(id);
      throw error;
    } finally { session.busy = false; }
  }
  dispose() {
    for (const controller of this.connecting.values()) controller.abort();
    for (const session of this.sessions.values()) session.controller.abort();
    this.sessions.clear();
  }
}
