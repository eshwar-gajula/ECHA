/** Local-only Ollama embedding client. No credential or remote-provider support. */
export type OllamaEmbeddingIdentity = { model: string; digest: string };
export type OllamaEmbeddingBatch = { identity: OllamaEmbeddingIdentity; dimensions: number; vectors: number[][] };
export type OllamaEmbeddingOptions = { endpoint: string; model: string; timeoutMs?: number; fetcher?: typeof fetch };

const MAX_RESPONSE = 8 * 1024 * 1024;
const MAX_INPUT_BYTES = 64 * 1024;
const MAX_DIMENSIONS = 8192;
const MAX_BATCH = 16;
const modelPattern = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}:[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/u;

function originFor(value: string): string {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('INVALID_OLLAMA_ENDPOINT'); }
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || !url.port ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('INVALID_OLLAMA_ENDPOINT');
  return url.origin;
}

/** Bound even a transport or stream implementation that ignores cancellation. */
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
  if (!response.ok) { void response.body?.cancel().catch(() => {}); throw new Error('OLLAMA_EMBED_HTTP_ERROR'); }
  if (!/^application\/json(?:\s*;|$)/iu.test(response.headers.get('content-type') ?? '')) {
    void response.body?.cancel().catch(() => {}); throw new Error('INVALID_OLLAMA_RESPONSE');
  }
  const length = response.headers.get('content-length');
  if (length && (!/^\d+$/u.test(length) || Number(length) > MAX_RESPONSE)) {
    void response.body?.cancel().catch(() => {}); throw new Error('INVALID_OLLAMA_RESPONSE');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('INVALID_OLLAMA_RESPONSE');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await untilAborted(reader.read(), signal);
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_RESPONSE) throw new Error('INVALID_OLLAMA_RESPONSE');
      chunks.push(part.value);
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    return JSON.parse(text) as unknown;
  } catch { signal.throwIfAborted(); throw new Error('INVALID_OLLAMA_RESPONSE'); }
  finally { void reader.cancel().catch(() => {}); }
}

export class OllamaEmbeddings {
  private readonly origin: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly fetcher: typeof fetch;

  constructor(options: OllamaEmbeddingOptions) {
    this.origin = originFor(options.endpoint);
    if (!modelPattern.test(options.model) || /(?:^|[:-])cloud$/iu.test(options.model)) throw new Error('INVALID_OLLAMA_MODEL');
    this.model = options.model;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    if (!Number.isSafeInteger(this.timeoutMs) || this.timeoutMs < 100 || this.timeoutMs > 120_000) throw new Error('INVALID_OLLAMA_TIMEOUT');
    this.fetcher = options.fetcher ?? fetch;
  }

  private async request(path: '/api/tags' | '/api/show' | '/api/embed', body: object | undefined, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const deadline = AbortSignal.timeout(this.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
    try {
      const response = await untilAborted(this.fetcher(this.origin + path, { method: body ? 'POST' : 'GET', redirect: 'error',
        headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}), signal: combined }), combined,
        late => { void late.body?.cancel().catch(() => {}); });
      if (response.redirected) { void response.body?.cancel().catch(() => {}); throw new Error('INVALID_OLLAMA_RESPONSE'); }
      const value = await boundedJson(response, combined);
      combined.throwIfAborted();
      return value;
    } catch (error) {
      signal?.throwIfAborted();
      if (deadline.aborted) throw new Error('OLLAMA_EMBED_TIMEOUT');
      if (error instanceof Error && ['INVALID_OLLAMA_RESPONSE', 'OLLAMA_EMBED_HTTP_ERROR'].includes(error.message)) throw error;
      throw new Error('OLLAMA_EMBED_UNAVAILABLE');
    }
  }

  /** Resolve the exact installed tag, refusing ambiguous or digest-less entries. */
  async resolveIdentity(signal?: AbortSignal): Promise<OllamaEmbeddingIdentity> {
    const value = await this.request('/api/tags', undefined, signal);
    if (!value || typeof value !== 'object' || !('models' in value) || !Array.isArray(value.models) || value.models.length > 2048) throw new Error('INVALID_OLLAMA_RESPONSE');
    const matches = value.models.filter((item: unknown) => !!item && typeof item === 'object' &&
      (('name' in item && item.name === this.model) || ('model' in item && item.model === this.model)));
    if (matches.length !== 1) throw new Error('OLLAMA_MODEL_NOT_FOUND');
    const entry = matches[0] as Record<string, unknown>;
    if (entry.remote_host || entry.remote_model) throw new Error('OLLAMA_REMOTE_MODEL_DENIED');
    if (entry.name !== this.model || (entry.model !== undefined && entry.model !== this.model) ||
        typeof entry.digest !== 'string' || !/^(?:sha256:)?[a-f0-9]{64}$/u.test(entry.digest)) throw new Error('INVALID_OLLAMA_RESPONSE');
    return { model: this.model, digest: entry.digest.replace(/^sha256:/u, '') };
  }

  /** Verify the tag before and after embedding so a concurrent retag cannot mix index identities. */
  async embed(input: readonly string[], signal?: AbortSignal, beforeDispatch?: () => void): Promise<OllamaEmbeddingBatch> {
    if (!Array.isArray(input) || input.length < 1 || input.length > MAX_BATCH || input.some(text =>
      typeof text !== 'string' || !text.trim() || text.includes('\0') || Buffer.byteLength(text, 'utf8') > MAX_INPUT_BYTES) ||
      input.reduce((sum, text) => sum + Buffer.byteLength(text, 'utf8'), 0) > MAX_INPUT_BYTES) throw new Error('INVALID_OLLAMA_INPUT');
    const identity = await this.resolveIdentity(signal);
    const show = await this.request('/api/show', { model: this.model }, signal);
    if (!show || typeof show !== 'object' || ('remote_host' in show && show.remote_host) ||
        ('remote_model' in show && show.remote_model) || !('capabilities' in show) ||
        !Array.isArray(show.capabilities) || !show.capabilities.includes('embedding')) throw new Error('OLLAMA_REMOTE_MODEL_DENIED');
    // Callers with mutable private sources may fence the actual request after
    // the asynchronous identity and capability checks have completed.
    signal?.throwIfAborted();
    beforeDispatch?.();
    const value = await this.request('/api/embed', { model: this.model, input, truncate: false }, signal);
    if (!value || typeof value !== 'object' || !('model' in value) || value.model !== this.model ||
        !('embeddings' in value) || !Array.isArray(value.embeddings) || value.embeddings.length !== input.length) throw new Error('INVALID_OLLAMA_RESPONSE');
    let dimensions = 0;
    const vectors: number[][] = [];
    for (const vector of value.embeddings) {
      if (!Array.isArray(vector) || vector.length < 1 || vector.length > MAX_DIMENSIONS ||
          (dimensions && vector.length !== dimensions) || vector.some(n => typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 1e6)) throw new Error('INVALID_OLLAMA_RESPONSE');
      dimensions = vector.length;
      if (!vector.some(n => n !== 0)) throw new Error('INVALID_OLLAMA_RESPONSE');
      vectors.push(vector as number[]);
    }
    const after = await this.resolveIdentity(signal);
    if (after.digest !== identity.digest) throw new Error('OLLAMA_MODEL_CHANGED');
    return { identity, dimensions, vectors };
  }
}
