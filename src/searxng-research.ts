import { validateResearchUrl } from './remote-research-source.js';
import { containsLikelySecretContent } from './workspace-policy.js';
import type { Privacy } from './models.js';
import { hasUnsafeResearchText } from './research-review-context.js';

const MAX_RESPONSE_BYTES = 512_000;
const TIMEOUT_MS = 12_000;
export type ResearchSearchResult = {
  url: string; title: string; snippet: string; engines: string[]; publishedAt: string | null;
};
export type SearxResearchOptions = {
  /** Trusted administrator configuration, never supplied by a search request. */
  origin?: string;
  projectPrivacy: (projectId: string) => Privacy | undefined;
  fetch?: typeof fetch;
};

/** Only literal loopback origins are accepted. No DNS, URL credentials or custom paths. */
export function searxngOrigin(value: string | undefined): string | undefined {
  if (!value || !/^http:\/\/(?:127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?\/?$/u.test(value)) return undefined;
  let url: URL;
  try { url = new URL(value); } catch { return undefined; }
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) return undefined;
  return url.origin;
}

/** Bound transports and streams even when an adapter ignores its abort signal. */
function untilAborted<T>(pending: Promise<T>, signal: AbortSignal, discard?: (value: T) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const abort = () => { if (!settled) { settled = true; reject(signal.reason); } };
    signal.addEventListener('abort', abort, { once: true });
    pending.then(value => {
      signal.removeEventListener('abort', abort);
      if (settled) { discard?.(value); return; }
      settled = true; resolve(value);
    }, error => {
      signal.removeEventListener('abort', abort);
      if (!settled) { settled = true; reject(error); }
    });
    if (signal.aborted) abort();
  });
}

async function boundedJson(response: Response, signal: AbortSignal): Promise<unknown> {
  if (!response.ok || !/^application\/json(?:\s*;|$)/iu.test(response.headers.get('content-type') ?? '') || !response.body) {
    void response.body?.cancel().catch(() => {});
    throw new Error('RESEARCH_SEARCH_UNAVAILABLE');
  }
  const declared = response.headers.get('content-length');
  if (declared && (!/^\d+$/u.test(declared) || Number(declared) > MAX_RESPONSE_BYTES)) {
    void response.body.cancel().catch(() => {});
    throw new Error('RESEARCH_SEARCH_LIMIT');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await untilAborted(reader.read(), signal);
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        throw new Error('RESEARCH_SEARCH_LIMIT');
      }
      chunks.push(value);
    }
  } finally { void reader.cancel().catch(() => {}); reader.releaseLock(); }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw new Error('RESEARCH_SEARCH_UNAVAILABLE'); }
}

/** Search is an external disclosure: SearXNG may forward the query to its configured engines. */
export async function searchSearxng(projectId: string, query: string, consent: boolean,
  options: SearxResearchOptions, callerSignal?: AbortSignal): Promise<ResearchSearchResult[]> {
  if (consent !== true) throw new Error('RESEARCH_SEARCH_CONSENT_REQUIRED');
  if (!/^[A-Za-z0-9_-]{1,128}$/u.test(projectId) || options.projectPrivacy(projectId) !== 'cloud-assisted') {
    throw new Error('RESEARCH_PRIVACY_DENIED');
  }
  if (typeof query !== 'string' || !query.trim() || query.length > 300 ||
      /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(query) || hasUnsafeResearchText(query) || containsLikelySecretContent(query)) {
    throw new Error('RESEARCH_SEARCH_QUERY_INVALID');
  }
  const origin = searxngOrigin(options.origin);
  if (!origin) throw new Error('RESEARCH_SEARCH_NOT_CONFIGURED');
  const signal = callerSignal ? AbortSignal.any([callerSignal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS);
  signal.throwIfAborted();
  let data: unknown;
  try {
    const response = await untilAborted((options.fetch ?? fetch)(new URL('/search', origin), {
      method: 'POST', redirect: 'error', credentials: 'omit', signal,
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ q: query.trim(), format: 'json', safesearch: '1' })
    }), signal, late => { void late.body?.cancel().catch(() => {}); });
    data = await boundedJson(response, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Error && error.message === 'RESEARCH_SEARCH_LIMIT') throw error;
    throw new Error('RESEARCH_SEARCH_UNAVAILABLE');
  }
  signal.throwIfAborted();
  if (options.projectPrivacy(projectId) !== 'cloud-assisted') throw new Error('RESEARCH_PRIVACY_DENIED');
  if (!data || typeof data !== 'object' || !('results' in data) || !Array.isArray(data.results)) {
    throw new Error('RESEARCH_SEARCH_UNAVAILABLE');
  }
  const results: ResearchSearchResult[] = [];
  const seen = new Set<string>();
  for (const item of data.results.slice(0, 50)) {
    if (!item || typeof item !== 'object' || typeof item.url !== 'string' || typeof item.title !== 'string') continue;
    // Inspect the complete provider fields before shortening them. Truncation
    // must not turn a secret or a directional control into apparently safe text.
    if (hasUnsafeResearchText(item.title) || containsLikelySecretContent(item.title) ||
        (typeof item.content === 'string' && (hasUnsafeResearchText(item.content) || containsLikelySecretContent(item.content)))) continue;
    let url: string;
    try { url = validateResearchUrl(item.url).toString(); } catch { continue; }
    const title = item.title.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/gu, ' ').trim().slice(0, 200);
    const snippet = typeof item.content === 'string' ? item.content.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/gu, ' ').trim().slice(0, 1000) : '';
    if (!title || seen.has(url) || containsLikelySecretContent(title) || containsLikelySecretContent(snippet)) continue;
    const engines = Array.isArray(item.engines) ? item.engines.filter((e: unknown): e is string =>
      typeof e === 'string' && /^[a-zA-Z0-9 _-]{1,64}$/u.test(e)).slice(0, 8) : [];
    const date = typeof item.publishedDate === 'string' ? Date.parse(item.publishedDate) : NaN;
    results.push({ url, title, snippet, engines, publishedAt: Number.isFinite(date) && date <= Date.now() ? new Date(date).toISOString() : null });
    seen.add(url);
    if (results.length === 10) break;
  }
  return results;
}
