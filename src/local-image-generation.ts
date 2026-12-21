import { inspectLocalImage, transformLocalImage } from './local-image-transform.js';

export type LocalImageGenerationRequest = { prompt: string; width: number; height: number; steps: number; seed?: number };
export type LocalImageGenerationResult = { bytes: Uint8Array; mediaType: 'image/png'; width: number; height: number };

/** Optional AUTOMATIC1111 txt2img integration. Configuration is supplied by the local operator. */
export function createLocalImageGenerator(endpoint: string | undefined, fetcher: typeof fetch = fetch) {
  if (!endpoint) return { configured: false as const };
  // Literal loopback only, avoiding DNS resolution, credentials, redirects and URL paths.
  if (!/^http:\/\/(?:127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?\/?$/u.test(endpoint)) throw new Error('IMAGE_GENERATOR_CONFIG_INVALID');
  let origin: string;
  try { origin = new URL(endpoint).origin; } catch { throw new Error('IMAGE_GENERATOR_CONFIG_INVALID'); }
  if (new URL(origin).port === '0') throw new Error('IMAGE_GENERATOR_CONFIG_INVALID');
  let active = false;
  return { configured: true as const, async generate(input: LocalImageGenerationRequest, signal: AbortSignal): Promise<LocalImageGenerationResult> {
    signal.throwIfAborted();
    if (!input || typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 2000 ||
        /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(input.prompt) ||
        !Number.isInteger(input.width) || !Number.isInteger(input.height) || input.width < 256 || input.height < 256 ||
        input.width > 1024 || input.height > 1024 || input.width % 8 !== 0 || input.height % 8 !== 0 ||
        !Number.isInteger(input.steps) || input.steps < 1 || input.steps > 50 ||
        (input.seed !== undefined && (!Number.isSafeInteger(input.seed) || input.seed < 0 || input.seed > 2147483647)))
      throw new Error('IMAGE_GENERATION_INPUT_INVALID');
    if (active) throw new Error('IMAGE_GENERATION_BUSY');
    // Bind response validation to the exact values sent to the provider.
    // Callers may reuse or mutate their request object while generation is pending.
    const { prompt, width, height, steps, seed } = input;
    active = true;
    const operation = AbortSignal.any([signal, AbortSignal.timeout(180_000)]);
    try {
      const pending = fetcher(origin + '/sdapi/v1/txt2img', {
        method: 'POST', redirect: 'error', credentials: 'omit', signal: operation,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt, width, height, steps,
          ...(seed === undefined ? {} : { seed }), batch_size: 1, n_iter: 1, send_images: true, save_images: false })
      });
      const response = await new Promise<Response>((resolve, reject) => {
        const abort = () => reject(operation.reason);
        operation.addEventListener('abort', abort, { once: true });
        pending.then(value => {
          operation.removeEventListener('abort', abort);
          if (operation.aborted) { void value.body?.cancel().catch(() => {}); reject(operation.reason); }
          else resolve(value);
        }, error => { operation.removeEventListener('abort', abort); reject(error); });
        if (operation.aborted) abort();
      });
      operation.throwIfAborted();
      if (!response.ok) { void response.body?.cancel().catch(() => {}); throw new Error('IMAGE_GENERATOR_UNAVAILABLE'); }
      if (response.redirected || (response.url && response.url !== origin + '/sdapi/v1/txt2img') ||
          !/^application\/json(?:\s*;|$)/iu.test(response.headers.get('content-type') ?? '') || !response.body) {
        void response.body?.cancel().catch(() => {});
        throw new Error('IMAGE_GENERATION_RESPONSE_INVALID');
      }
      // One base64 PNG of at most 8 MiB plus bounded response metadata.
      const maxResponse = 11_500_000;
      const length = response.headers.get('content-length');
      if (length && (!/^\d+$/u.test(length) || Number(length) > maxResponse)) {
        void response.body.cancel().catch(() => {}); throw new Error('IMAGE_GENERATION_RESPONSE_INVALID');
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      const abort = () => { void reader.cancel().catch(() => {}); };
      operation.addEventListener('abort', abort, { once: true });
      try {
        for (;;) {
          operation.throwIfAborted();
          const part = await reader.read();
          operation.throwIfAborted();
          if (part.done) break;
          size += part.value.byteLength;
          if (size > maxResponse) throw new Error('IMAGE_GENERATION_RESPONSE_INVALID');
          chunks.push(part.value);
        }
      } finally { operation.removeEventListener('abort', abort); void reader.cancel().catch(() => {}); }
      let json: unknown;
      try { json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
      catch { throw new Error('IMAGE_GENERATION_RESPONSE_INVALID'); }
      if (!json || typeof json !== 'object' || !('images' in json) || !Array.isArray(json.images) || json.images.length !== 1 ||
          typeof json.images[0] !== 'string' || json.images[0].length > 11_184_812 ||
          !/^[A-Za-z0-9+/]+={0,2}$/u.test(json.images[0]) || json.images[0].length % 4 !== 0)
        throw new Error('IMAGE_GENERATION_RESPONSE_INVALID');
      const bytes = Buffer.from(json.images[0], 'base64');
      // Node's base64 decoder accepts noncanonical padding and trailing bits.
      // Reject ambiguous encodings before handing the bytes to the decoder.
      if (bytes.toString('base64') !== json.images[0]) throw new Error('IMAGE_GENERATION_RESPONSE_INVALID');
      let image: ReturnType<typeof inspectLocalImage>;
      try { image = inspectLocalImage(bytes); } catch { throw new Error('IMAGE_GENERATION_RESPONSE_INVALID'); }
      if (image.format !== 'png' || image.width !== width || image.height !== height)
        throw new Error('IMAGE_GENERATION_RESPONSE_INVALID');
      // Decode and re-encode locally before returning pixels. This also removes
      // embedded generation metadata and rejects malformed image payloads.
      let decoded: Awaited<ReturnType<typeof transformLocalImage>>;
      try { decoded = await transformLocalImage(bytes, { format: 'png' }, operation); }
      catch { operation.throwIfAborted(); throw new Error('IMAGE_GENERATION_RESPONSE_INVALID'); }
      return { bytes: decoded.bytes, mediaType: 'image/png', width: image.width, height: image.height };
    } catch (error) {
      operation.throwIfAborted();
      if (error instanceof Error && ['IMAGE_GENERATOR_UNAVAILABLE', 'IMAGE_GENERATION_RESPONSE_INVALID'].includes(error.message)) throw error;
      throw new Error('IMAGE_GENERATOR_UNAVAILABLE');
    } finally { active = false; }
  } };
}
