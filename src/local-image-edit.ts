import { inspectLocalImage, transformLocalImage, type LocalImageTransformResult } from './local-image-transform.js';

export type LocalImageEditRequest = {
  source: Uint8Array; prompt: string; width: number; height: number; steps: number; denoising: number; seed?: number;
};
export type LocalImageEditResult = { bytes: Uint8Array; mediaType: 'image/png'; width: number; height: number };

/** Optional local AUTOMATIC1111 img2img. Only a single, re-encoded input image is sent. */
export function createLocalImageEditor(endpoint: string | undefined, fetcher: typeof fetch = fetch) {
  if (!endpoint) return { configured: false as const };
  if (!/^http:\/\/(?:127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?\/?$/u.test(endpoint)) throw new Error('IMAGE_EDITOR_CONFIG_INVALID');
  let origin: string;
  try { origin = new URL(endpoint).origin; } catch { throw new Error('IMAGE_EDITOR_CONFIG_INVALID'); }
  if (new URL(origin).port === '0') throw new Error('IMAGE_EDITOR_CONFIG_INVALID');
  let active = false;
  return { configured: true as const, async edit(input: LocalImageEditRequest, signal: AbortSignal): Promise<LocalImageEditResult> {
    signal.throwIfAborted();
    if (!input) throw new Error('IMAGE_EDIT_INPUT_INVALID');
    const { source: inputSource, prompt, width, height, steps, denoising, seed } = input;
    if (!(inputSource instanceof Uint8Array) || inputSource.byteLength > 8 * 1024 * 1024 ||
        typeof prompt !== 'string' || !prompt.trim() || prompt.length > 2000 ||
        /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(prompt) ||
        !Number.isInteger(width) || !Number.isInteger(height) || width < 256 || height < 256 ||
        width > 1024 || height > 1024 || width % 8 !== 0 || height % 8 !== 0 ||
        !Number.isInteger(steps) || steps < 1 || steps > 50 ||
        !Number.isFinite(denoising) || denoising < 0 || denoising > 1 ||
        (seed !== undefined && (!Number.isSafeInteger(seed) || seed < 0 || seed > 2147483647)))
      throw new Error('IMAGE_EDIT_INPUT_INVALID');
    if (active) throw new Error('IMAGE_EDIT_BUSY');
    active = true;
    const operation = AbortSignal.any([signal, AbortSignal.timeout(180_000)]);
    try {
      // Capture caller-owned bytes before the first asynchronous boundary.
      // The decoder and provider must both operate on this validated snapshot.
      let snapshot: Uint8Array;
      try { snapshot = Uint8Array.from(inputSource); }
      catch { throw new Error('IMAGE_EDIT_INPUT_INVALID'); }
      // Validate and re-encode before constructing the request. This strips source metadata
      // and prevents the provider from receiving arbitrary file contents or paths.
      let source: LocalImageTransformResult;
      try { source = await transformLocalImage(snapshot, { format: 'png', width, height }, operation); }
      catch { operation.throwIfAborted(); throw new Error('IMAGE_EDIT_INPUT_INVALID'); }
      operation.throwIfAborted();
      const pending = fetcher(origin + '/sdapi/v1/img2img', {
        method: 'POST', redirect: 'error', credentials: 'omit', signal: operation,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ init_images: [Buffer.from(source.bytes).toString('base64')], prompt,
          width, height, steps, denoising_strength: denoising,
          ...(seed === undefined ? {} : { seed }), batch_size: 1, n_iter: 1,
          include_init_images: false, send_images: true, save_images: false })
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
      if (operation.aborted) { void response.body?.cancel().catch(() => {}); operation.throwIfAborted(); }
      if (!response.ok) { void response.body?.cancel().catch(() => {}); throw new Error('IMAGE_EDITOR_UNAVAILABLE'); }
      if (response.redirected || (response.url && response.url !== origin + '/sdapi/v1/img2img') ||
          !/^application\/json(?:\s*;|$)/iu.test(response.headers.get('content-type') ?? '') || !response.body) {
        void response.body?.cancel().catch(() => {}); throw new Error('IMAGE_EDIT_RESPONSE_INVALID');
      }
      const length = response.headers.get('content-length'), maxResponse = 11_500_000;
      if (length && (!/^\d+$/u.test(length) || Number(length) > maxResponse)) {
        void response.body.cancel().catch(() => {}); throw new Error('IMAGE_EDIT_RESPONSE_INVALID');
      }
      const reader = response.body.getReader(), chunks: Uint8Array[] = [];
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
          if (size > maxResponse) throw new Error('IMAGE_EDIT_RESPONSE_INVALID');
          chunks.push(part.value);
        }
      } finally { operation.removeEventListener('abort', abort); void reader.cancel().catch(() => {}); }
      let json: unknown;
      try { json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
      catch { throw new Error('IMAGE_EDIT_RESPONSE_INVALID'); }
      if (!json || typeof json !== 'object' || !('images' in json) || !Array.isArray(json.images) || json.images.length !== 1 ||
          typeof json.images[0] !== 'string' || json.images[0].length > 11_184_812 ||
          !/^[A-Za-z0-9+/]+={0,2}$/u.test(json.images[0]) || json.images[0].length % 4 !== 0)
        throw new Error('IMAGE_EDIT_RESPONSE_INVALID');
      const bytes = Buffer.from(json.images[0], 'base64');
      if (bytes.toString('base64') !== json.images[0]) throw new Error('IMAGE_EDIT_RESPONSE_INVALID');
      try {
        const info = inspectLocalImage(bytes);
        if (info.format !== 'png' || info.width !== width || info.height !== height) throw new Error('invalid');
        const result = await transformLocalImage(bytes, { format: 'png' }, operation);
        return { bytes: result.bytes, mediaType: 'image/png', width: info.width, height: info.height };
      } catch { operation.throwIfAborted(); throw new Error('IMAGE_EDIT_RESPONSE_INVALID'); }
    } catch (error) {
      operation.throwIfAborted();
      if (error instanceof Error && ['IMAGE_EDIT_INPUT_INVALID', 'IMAGE_EDIT_RESPONSE_INVALID', 'IMAGE_EDITOR_UNAVAILABLE'].includes(error.message)) throw error;
      throw new Error('IMAGE_EDITOR_UNAVAILABLE');
    } finally { active = false; }
  } };
}
