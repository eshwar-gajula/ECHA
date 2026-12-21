import type { ProviderConfig } from './models.js';

export type LocalVisionModel = {
  id: string;
  providerId: string;
  kind: 'local';
  capabilities: ['vision'];
  capabilitySource: 'ollama-api-show';
  verifiedAt: string;
};

export type VisionImage = { mediaType: 'image/png' | 'image/jpeg'; bytes: Uint8Array };
export type VisionMessage = { role: 'system' | 'user' | 'assistant'; content: string };

const MAX_MODEL_ID_LENGTH = 256;
const MAX_TAGS_BYTES = 2_000_000;
const MAX_SHOW_BYTES = 256_000;
const MAX_CHAT_RESPONSE_BYTES = 2_000_000;
const MAX_CHAT_STREAM_BYTES = 32_000_000;
const MAX_VISION_IMAGES = 4;
const MAX_VISION_IMAGE_BYTES = 2_000_000;
const MAX_VISION_TOTAL_BYTES = 8_000_000;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

function ollamaRoot(baseUrl: string): string | undefined {
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== 'http:' || !LOOPBACK_HOSTS.has(url.hostname) || url.username || url.password || url.search || url.hash) return undefined;
    const path = url.pathname.replace(/\/+$/u, '');
    if (path !== '' && path !== '/v1') return undefined;
    url.pathname = '';
    return url.origin;
  } catch { return undefined; }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function boundedSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => { signal.removeEventListener('abort', onAbort); reject(signal.reason); };
    signal.addEventListener('abort', onAbort, { once: true });
    operation.then(value => { signal.removeEventListener('abort', onAbort); resolve(value); }, error => {
      signal.removeEventListener('abort', onAbort); reject(error);
    });
  });
}

async function readJson(response: Response, signal: AbortSignal, maxBytes: number): Promise<unknown> {
  if (!response.body) throw new Error('OLLAMA_VISION_INVALID_RESPONSE');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await abortable(reader.read(), signal);
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) throw new Error('OLLAMA_VISION_RESPONSE_TOO_LARGE');
      chunks.push(value);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown; }
    catch { throw new Error('OLLAMA_VISION_INVALID_RESPONSE'); }
  } finally { void reader.cancel().catch(() => {}); }
}

function validImage(image: VisionImage): boolean {
  const bytes = image.bytes;
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 8 || bytes.byteLength > MAX_VISION_IMAGE_BYTES) return false;
  if (image.mediaType === 'image/png') {
    return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  }
  return image.mediaType === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function validateImages(images: readonly VisionImage[]): void {
  if (!Array.isArray(images)) throw new Error('VISION_IMAGE_LIMIT_OR_FORMAT');
  const total = images.reduce((sum, image) => sum + (image.bytes?.byteLength ?? 0), 0);
  if (images.length < 1 || images.length > MAX_VISION_IMAGES || total > MAX_VISION_TOTAL_BYTES ||
      images.some(image => !validImage(image))) throw new Error('VISION_IMAGE_LIMIT_OR_FORMAT');
}

function modelName(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_MODEL_ID_LENGTH &&
    value.trim() === value && !/[\u0000-\u001f\u007f]/u.test(value) ? value : undefined;
}

export class OllamaVisionAdapter {
  private readonly cache = new Map<string, { checkedAt: number; models: LocalVisionModel[] }>();

  constructor(private readonly fetcher: typeof fetch = fetch, private readonly probeTimeoutMs = 5_000,
    private readonly requestTimeoutMs = 180_000) {}

  /** Recheck the selected model before sending image bytes. Local Ollama can proxy cloud models. */
  private async assertLocalVision(root: string, model: LocalVisionModel, signal?: AbortSignal): Promise<void> {
    if (!modelName(model.id) || /(?:^|[:-])cloud$/iu.test(model.id)) throw new Error('LOCAL_VISION_UNAVAILABLE');
    const check = boundedSignal(signal, this.probeTimeoutMs);
    try {
      const response = await abortable(this.fetcher(`${root}/api/show`, { method: 'POST',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: model.id }), signal: check, redirect: 'error' }), check);
      if (!response.ok) { void response.body?.cancel().catch(() => {}); throw new Error('LOCAL_VISION_UNAVAILABLE'); }
      const body = await readJson(response, check, MAX_SHOW_BYTES);
      if (!isRecord(body) || body.remote_host || body.remote_model || !Array.isArray(body.capabilities) || !body.capabilities.includes('vision')) {
        throw new Error('LOCAL_VISION_UNAVAILABLE');
      }
    } catch { signal?.throwIfAborted(); throw new Error('LOCAL_VISION_UNAVAILABLE'); }
  }

  async discover(config: ProviderConfig, force = false, signal?: AbortSignal): Promise<LocalVisionModel[]> {
    const root = config.kind === 'local' ? ollamaRoot(config.baseUrl) : undefined;
    if (!root) return [];
    const cacheKey = `${root}\u0000${config.id}`;
    const cached = this.cache.get(cacheKey);
    if (!force && cached && Date.now() - cached.checkedAt < 30_000) return cached.models.map(model => ({ ...model }));
    signal?.throwIfAborted();
    try {
      const tagsSignal = boundedSignal(signal, this.probeTimeoutMs);
      const tagsResponse = await this.fetcher(`${root}/api/tags`, { signal: tagsSignal, redirect: 'error' });
      if (!tagsResponse.ok) { await tagsResponse.body?.cancel().catch(() => {}); return []; }
      const tags = await readJson(tagsResponse, tagsSignal, MAX_TAGS_BYTES);
      if (!isRecord(tags) || !Array.isArray(tags.models) || tags.models.length > 10_000) return [];
      const ids = [...new Set(tags.models.flatMap(item => {
        if (!isRecord(item)) return [];
        const id = modelName(item.name) ?? modelName(item.model);
        return id && !/(?:^|[:-])cloud$/iu.test(id) && !item.remote_host && !item.remote_model ? [id] : [];
      }))].slice(0, 128);
      const verifiedAt = new Date().toISOString();
      const capabilityResults: LocalVisionModel[] = [];
      for (let index = 0; index < ids.length; index += 8) {
        signal?.throwIfAborted();
        const batch = ids.slice(index, index + 8);
        const result = await Promise.all(batch.map(async id => {
          try {
            const showSignal = boundedSignal(signal, this.probeTimeoutMs);
            const response = await this.fetcher(`${root}/api/show`, {
              method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: id }),
              signal: showSignal, redirect: 'error'
            });
            if (!response.ok) { await response.body?.cancel().catch(() => {}); return false; }
            const body = await readJson(response, showSignal, MAX_SHOW_BYTES);
            return isRecord(body) && !body.remote_host && !body.remote_model &&
              Array.isArray(body.capabilities) && body.capabilities.includes('vision');
          } catch { signal?.throwIfAborted(); return false; }
        }));
        for (let offset = 0; offset < batch.length; offset += 1) {
          if (result[offset]) capabilityResults.push({ id: batch[offset]!, providerId: config.id, kind: 'local',
            capabilities: ['vision'], capabilitySource: 'ollama-api-show', verifiedAt });
        }
      }
      this.cache.set(cacheKey, { checkedAt: Date.now(), models: capabilityResults });
      return capabilityResults.map(model => ({ ...model }));
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof Error && error.message === 'OLLAMA_VISION_RESPONSE_TOO_LARGE') return [];
      return [];
    }
  }

  async chat(config: ProviderConfig, model: LocalVisionModel, messages: readonly VisionMessage[], images: readonly VisionImage[],
    signal?: AbortSignal): Promise<unknown> {
    const root = config.kind === 'local' ? ollamaRoot(config.baseUrl) : undefined;
    if (!root || config.id !== model.providerId || model.capabilities[0] !== 'vision') throw new Error('LOCAL_VISION_UNAVAILABLE');
    validateImages(images);
    await this.assertLocalVision(root, model, signal);
    const payload = imagePayload(model.id, messages, images, false);
    const requestSignal = boundedSignal(signal, this.requestTimeoutMs);
    const response = await this.fetcher(`${root}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload), signal: requestSignal, redirect: 'error' });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`LOCAL_VISION_HTTP_${response.status}`);
    }
    const body = await readJson(response, requestSignal, MAX_CHAT_RESPONSE_BYTES);
    if (!isRecord(body) || !isRecord(body.message) || typeof body.message.content !== 'string' || !body.message.content.trim()) {
      throw new Error('LOCAL_VISION_INVALID_RESPONSE');
    }
    return { id: `ollama-vision-${Date.now()}`, object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: model.id,
      choices: [{ index: 0, message: { role: 'assistant', content: body.message.content }, finish_reason: 'stop' }] };
  }

  async streamChat(config: ProviderConfig, model: LocalVisionModel, messages: readonly VisionMessage[], images: readonly VisionImage[],
    signal?: AbortSignal): Promise<Response> {
    const root = config.kind === 'local' ? ollamaRoot(config.baseUrl) : undefined;
    if (!root || config.id !== model.providerId || model.capabilities[0] !== 'vision') throw new Error('LOCAL_VISION_UNAVAILABLE');
    validateImages(images);
    await this.assertLocalVision(root, model, signal);
    const requestSignal = boundedSignal(signal, this.requestTimeoutMs);
    const response = await this.fetcher(`${root}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(imagePayload(model.id, messages, images, true)), signal: requestSignal, redirect: 'error' });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`LOCAL_VISION_HTTP_${response.status}`);
    }
    if (!response.body || !response.headers.get('content-type')?.toLowerCase().includes('ndjson')) {
      await response.body?.cancel().catch(() => {});
      throw new Error('LOCAL_VISION_NOT_STREAMING');
    }
    return ollamaStreamAsSse(response.body, requestSignal);
  }
}

function imagePayload(model: string, messages: readonly VisionMessage[], images: readonly VisionImage[], stream: boolean): Record<string, unknown> {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 100 ||
      messages.some(message => !message || !['system', 'user', 'assistant'].includes(message.role) ||
        typeof message.content !== 'string' || message.content.length > 100_000)) throw new Error('LOCAL_VISION_INVALID_MESSAGES');
  const lastUser = messages.findLastIndex(message => message.role === 'user');
  if (lastUser < 0) throw new Error('LOCAL_VISION_INVALID_MESSAGES');
  const encoded = images.map(image => Buffer.from(image.bytes).toString('base64'));
  const providerMessages = messages.map((message, index) => index === lastUser
    ? { role: message.role, content: message.content, images: encoded }
    : { role: message.role, content: message.content });
  return { model, messages: providerMessages, stream };
}

function sseDelta(content: string): Uint8Array {
  return Buffer.from(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: null }] })}\n\n`);
}

const sseDone = Buffer.from('data: [DONE]\n\n');

function ollamaStreamAsSse(body: ReadableStream<Uint8Array>, signal: AbortSignal): Response {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let inputBytes = 0;
  let firstFrame: Uint8Array | undefined;
  let primed = false;
  let closed = false;
  let upstreamDone = false;
  let sourceEnded = false;

  const nextFrame = async (): Promise<Uint8Array | undefined> => {
    while (!closed) {
      if (upstreamDone) return undefined;
      const newline = pending.indexOf('\n');
      if (newline >= 0) {
        const line = pending.slice(0, newline).trim();
        pending = pending.slice(newline + 1);
        if (!line) continue;
        if (line.length > 2_000_000) throw new Error('LOCAL_VISION_STREAM_LINE_TOO_LARGE');
        let item: unknown;
        try { item = JSON.parse(line) as unknown; } catch { throw new Error('LOCAL_VISION_INVALID_STREAM'); }
        if (!isRecord(item)) throw new Error('LOCAL_VISION_INVALID_STREAM');
        if (typeof item.error === 'string') throw new Error('LOCAL_VISION_STREAM_FAILED');
        const content = isRecord(item.message) && typeof item.message.content === 'string' ? item.message.content : '';
        if (item.done === true) { upstreamDone = true; return content ? sseDelta(content) : sseDone; }
        if (content) return sseDelta(content);
        continue;
      }
      if (pending.length > 2_000_000) throw new Error('LOCAL_VISION_STREAM_LINE_TOO_LARGE');
      if (sourceEnded) throw new Error('LOCAL_VISION_STREAM_INCOMPLETE');
      const { done, value } = await abortable(reader.read(), signal);
      if (done) {
        pending += decoder.decode();
        sourceEnded = true;
        if (pending.trim()) pending += '\n';
        continue;
      }
      inputBytes += value.byteLength;
      if (inputBytes > MAX_CHAT_STREAM_BYTES) throw new Error('LOCAL_VISION_STREAM_TOO_LARGE');
      pending += decoder.decode(value, { stream: true });
    }
    return undefined;
  };

  return new Response(new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        firstFrame = await nextFrame();
        if (!firstFrame || firstFrame === sseDone) throw new Error('LOCAL_VISION_STREAM_EMPTY');
        primed = true;
        controller.enqueue(firstFrame);
      } catch (error) { closed = true; await reader.cancel(error).catch(() => {}); controller.error(error); }
    },
    async pull(controller) {
      if (!primed || closed) return;
      try {
        const frame = await nextFrame();
        if (!frame) {
          if (pending.trim()) throw new Error('LOCAL_VISION_INVALID_STREAM');
          closed = true;
          controller.enqueue(sseDone);
          controller.close();
        } else {
          controller.enqueue(frame);
          if (frame === sseDone) { closed = true; controller.close(); }
        }
      } catch (error) { closed = true; await reader.cancel(error).catch(() => {}); controller.error(error); }
    },
    async cancel(reason) { closed = true; await reader.cancel(reason).catch(() => {}); }
  }), { headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-store', 'x-content-type-options': 'nosniff' } });
}

export const VISION_IMAGE_LIMITS = { maxImages: MAX_VISION_IMAGES, maxImageBytes: MAX_VISION_IMAGE_BYTES,
  maxTotalBytes: MAX_VISION_TOTAL_BYTES } as const;
