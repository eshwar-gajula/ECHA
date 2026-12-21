import { createHash } from 'node:crypto';
import { resolve4 } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { parseDocument } from './documents.js';
import type { Privacy } from './models.js';
import { containsLikelySecretContent } from './workspace-policy.js';
import { publicationEvidence, type PublicationEvidence } from './research-publication-evidence.js';

const MAX_BYTES = 512_000;
const MAX_TEXT = 200_000;
const TIMEOUT_MS = 15_000;
export const MAX_RESEARCH_REDIRECTS = 3;
const redirectStatuses = new Set([301, 302, 303, 307, 308]);
// Conservative IPv4-only policy. IPv6, including mapped and translation addresses, is excluded.
const blocked = new BlockList();
for (const [address, prefix] of [ ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4] ] as const) {
  blocked.addSubnet(address, prefix, 'ipv4');
}

export type RemoteResearchSource = {
  url: string; title: string; fetchedAt: string; publishedAt: string | null; publicationBasis?: PublicationEvidence['basis'] | 'unknown'; modifiedAt: string | null;
  sha256: string; text: string; excerpts: string[];
};
export type PinnedResearchRequest = { url: URL; address: string; signal: AbortSignal; maxBytes: number };
export type ResearchHttpResponse = { status: number; location?: string; contentType?: string; contentEncoding?: string; lastModified?: string; body: Uint8Array };
export type RemoteResearchDependencies = {
  /** Project authorization and current privacy policy must be resolved by the caller. */
  projectPrivacy: (projectId: string) => Privacy | undefined;
  resolve?: (hostname: string) => Promise<string[]>;
  request?: (input: PinnedResearchRequest) => Promise<ResearchHttpResponse>;
};

function fail(code: string): never { throw new Error(code); }

/** Classify access barriers without retaining their response bodies. */
function requireAccessibleStatus(status: number): void {
  if ([401, 402, 403, 407, 451].includes(status)) fail('RESEARCH_ACCESS_RESTRICTED');
  if (status !== 200) fail('RESEARCH_HTTP_UNAVAILABLE');
}

export function isPublicResearchIPv4(address: string): boolean {
  return isIP(address) === 4 && !blocked.check(address, 'ipv4');
}

export function validateResearchUrl(raw: string): URL {
  if (typeof raw !== 'string' || raw.length > 2048 || /[\u0000-\u0020\u007f\\]/u.test(raw)) return fail('RESEARCH_URL_INVALID');
  let url: URL;
  try { url = new URL(raw); } catch { return fail('RESEARCH_URL_INVALID'); }
  const host = url.hostname.toLowerCase();
  let decodedPath: string;
  try { decodedPath = decodeURIComponent(url.pathname); } catch { return fail('RESEARCH_URL_INVALID'); }
  // Reject literal IPs, local names, non-default ports, query credentials and fragments.
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash ||
      /[\u0000-\u001f\u007f]/u.test(decodedPath) || containsLikelySecretContent(decodedPath) ||
      isIP(host.replace(/^\[|\]$/gu, '')) || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/u.test(host) ||
      /(?:^|\.)(?:localhost|local|internal|home|lan|test|invalid|example|onion)$/u.test(host)) return fail('RESEARCH_URL_INVALID');
  return url;
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => { signal.removeEventListener('abort', abort); reject(signal.reason); };
    signal.addEventListener('abort', abort, { once: true });
    promise.then(value => { signal.removeEventListener('abort', abort); resolve(value); },
      error => { signal.removeEventListener('abort', abort); reject(error); });
  });
}

/** Connect to the validated address with the original hostname for TLS and HTTP identity. */
async function requestPinned({ url, address, signal, maxBytes }: PinnedResearchRequest): Promise<ResearchHttpResponse> {
  if (!isPublicResearchIPv4(address)) return fail('RESEARCH_ADDRESS_REJECTED');
  return new Promise((resolve, reject) => {
    const req = httpsRequest({ protocol: 'https:', hostname: url.hostname, port: 443, path: url.pathname,
      method: 'GET', agent: false, servername: url.hostname, rejectUnauthorized: true, signal,
      headers: { accept: 'text/html, text/plain, text/markdown', 'accept-encoding': 'identity', 'user-agent': 'ECHA-Research/1' },
      lookup: (_hostname, options, callback) => {
        if (options.all) callback(null, [{ address, family: 4 }]);
        else callback(null, address, 4);
      }
    }, res => {
      const status = res.statusCode ?? 0;
      const length = res.headers['content-length'];
      if (redirectStatuses.has(status)) {
        // Never consume a redirect body. The caller independently validates and
        // resolves the next hop before opening another pinned connection.
        resolve({ status, ...(res.headers.location ? { location: res.headers.location } : {}), body: new Uint8Array() });
        res.destroy();
        return;
      }
      try { requireAccessibleStatus(status); }
      catch (error) { res.destroy(); reject(error); return; }
      if (length !== undefined && (!/^\d+$/u.test(length) || Number(length) > maxBytes)) {
        res.destroy(); reject(new Error('RESEARCH_SIZE_LIMIT')); return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) { res.destroy(); reject(new Error('RESEARCH_SIZE_LIMIT')); }
        else chunks.push(chunk);
      });
      res.on('error', () => reject(new Error('RESEARCH_NETWORK_FAILED')));
      res.on('aborted', () => reject(new Error('RESEARCH_NETWORK_FAILED')));
      res.on('end', () => resolve({ status, contentType: res.headers['content-type'], contentEncoding: res.headers['content-encoding'],
        lastModified: res.headers['last-modified'], body: Buffer.concat(chunks, size) }));
    });
    req.on('error', () => reject(new Error('RESEARCH_NETWORK_FAILED')));
    req.end();
  });
}

function sourceTitle(html: string, fallback: string): string {
  const title = /<title\b[^>]*>([\s\S]{0,512}?)<\/title\s*>/iu.exec(html)?.[1];
  if (!title) return fallback;
  return title.replace(/<[^>]*>/gu, ' ').replace(/&amp;/giu, '&').replace(/&lt;/giu, '<').replace(/&gt;/giu, '>')
    .replace(/&quot;/giu, '"').replace(/&#39;/gu, "'").replace(/\s+/gu, ' ').trim().slice(0, 200) || fallback;
}

/** Fetch one explicitly approved project source. Caller owns persistence and citation binding. */
export async function ingestRemoteResearchSource(projectId: string, rawUrl: string, consent: boolean,
  dependencies: RemoteResearchDependencies, callerSignal?: AbortSignal): Promise<RemoteResearchSource> {
  if (consent !== true) return fail('RESEARCH_CONSENT_REQUIRED');
  if (typeof projectId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/u.test(projectId)) return fail('RESEARCH_PROJECT_INVALID');
  const assertPrivacy = () => {
    if (dependencies.projectPrivacy(projectId) !== 'cloud-assisted') fail('RESEARCH_PRIVACY_DENIED');
  };
  assertPrivacy();
  let url = validateResearchUrl(rawUrl);
  const origin = url.origin;
  const visited = new Set([url.href]);
  const signal = callerSignal ? AbortSignal.any([callerSignal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS);
  signal.throwIfAborted();
  let response: ResearchHttpResponse;
  for (let hops = 0; ; hops++) {
    assertPrivacy(); signal.throwIfAborted();
    let addresses: string[];
    try { addresses = await abortable((dependencies.resolve ?? resolve4)(url.hostname), signal); }
    catch { signal.throwIfAborted(); return fail('RESEARCH_DNS_FAILED'); }
    if (!Array.isArray(addresses) || !addresses.length || addresses.length > 16 || addresses.some(address => !isPublicResearchIPv4(address))) {
      return fail('RESEARCH_ADDRESS_REJECTED');
    }
    assertPrivacy(); signal.throwIfAborted();
    try {
      response = await abortable((dependencies.request ?? requestPinned)({ url, address: addresses[0]!, signal, maxBytes: MAX_BYTES }), signal);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof Error && ['RESEARCH_SIZE_LIMIT', 'RESEARCH_HTTP_UNAVAILABLE', 'RESEARCH_ACCESS_RESTRICTED'].includes(error.message)) throw error;
      return fail('RESEARCH_NETWORK_FAILED');
    }
    assertPrivacy(); signal.throwIfAborted();
    if (!redirectStatuses.has(response.status)) break;
    if (hops >= MAX_RESEARCH_REDIRECTS || !response.location || response.location.length > 2048 ||
        /[\u0000-\u0020\u007f\\?#]/u.test(response.location)) return fail('RESEARCH_HTTP_UNAVAILABLE');
    let destination: URL;
    try { destination = validateResearchUrl(new URL(response.location, url).href); }
    catch { return fail('RESEARCH_HTTP_UNAVAILABLE'); }
    if (destination.origin !== origin || visited.has(destination.href)) return fail('RESEARCH_HTTP_UNAVAILABLE');
    visited.add(destination.href);
    url = destination;
  }
  requireAccessibleStatus(response.status);
  if (response.body.byteLength > MAX_BYTES || !response.body.byteLength) return fail('RESEARCH_SIZE_LIMIT');
  if (response.contentEncoding && response.contentEncoding.toLowerCase() !== 'identity') return fail('RESEARCH_ENCODING_UNSUPPORTED');
  const type = response.contentType?.split(';')[0]?.trim().toLowerCase();
  if (!type || !['text/html', 'text/plain', 'text/markdown'].includes(type)) return fail('RESEARCH_CONTENT_TYPE_UNSUPPORTED');
  const charset = /(?:^|;)\s*charset\s*=\s*["']?([^;"'\s]+)/iu.exec(response.contentType ?? '')?.[1];
  if (charset && !/^utf-?8$/iu.test(charset)) return fail('RESEARCH_ENCODING_UNSUPPORTED');
  let raw: string;
  try { raw = new TextDecoder('utf-8', { fatal: true }).decode(response.body); }
  catch { return fail('RESEARCH_CONTENT_INVALID'); }
  if (raw.includes('\0') || containsLikelySecretContent(raw)) return fail('RESEARCH_CONTENT_REJECTED');
  const parsed = await parseDocument({ name: type === 'text/html' ? 'source.html' : 'source.txt', bytes: response.body },
    { maxBytes: MAX_BYTES, maxChunks: 100, maxExtractedCharacters: MAX_TEXT, overlapCharacters: 0 }, signal);
  const excerpts = parsed.chunks.map(chunk => chunk.text).filter(Boolean);
  const text = excerpts.join('');
  if (!text || text.length > MAX_TEXT || containsLikelySecretContent(text)) return fail('RESEARCH_CONTENT_REJECTED');
  const date = response.lastModified ? Date.parse(response.lastModified) : NaN;
  const modifiedAt = Number.isFinite(date) && date <= Date.now() ? new Date(date).toISOString() : null;
  const title = type === 'text/html' ? sourceTitle(raw, url.hostname) : url.hostname;
  if (containsLikelySecretContent(title)) return fail('RESEARCH_CONTENT_REJECTED');
  assertPrivacy(); signal.throwIfAborted();
  const publication = type === 'text/html' ? publicationEvidence(raw, Date.now(), url.toString()) : null;
  return { url: url.toString(), title, fetchedAt: new Date().toISOString(), publishedAt: publication?.date ?? null,
    publicationBasis: publication?.basis ?? 'unknown', modifiedAt,
    sha256: createHash('sha256').update(text, 'utf8').digest('hex'), text, excerpts: excerpts.slice(0, 10) };
}
