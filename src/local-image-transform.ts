import { Worker } from 'node:worker_threads';

export type LocalImageTransformOptions = {
  format: 'png' | 'jpeg';
  width?: number;
  height?: number;
  quality?: number;
};
export type LocalImageTransformResult = {
  bytes: Uint8Array;
  mediaType: 'image/png' | 'image/jpeg';
  width: number;
  height: number;
};

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_DIMENSION = 4096;
const MAX_PIXELS = 12_000_000;
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
let active = 0;

/** Inspect headers before invoking a native decoder. Only PNG and JPEG are accepted. */
export function inspectLocalImage(input: Uint8Array): { format: 'png' | 'jpeg'; width: number; height: number } {
  if (!(input instanceof Uint8Array) || input.byteLength < 12 || input.byteLength > MAX_BYTES) throw new Error('IMAGE_INPUT_INVALID');
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  let width = 0, height = 0;
  let format: 'png' | 'jpeg';
  if (bytes.subarray(0, 8).equals(PNG)) {
    format = 'png';
    if (bytes.length < 33 || bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR' ||
        bytes[26] !== 0 || bytes[27] !== 0 || (bytes[28] !== 0 && bytes[28] !== 1)) throw new Error('IMAGE_INPUT_INVALID');
    width = bytes.readUInt32BE(16); height = bytes.readUInt32BE(20);
    let offset = 8, ended = false;
    while (offset + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(offset), type = bytes.toString('ascii', offset + 4, offset + 8);
      if (length > bytes.length - offset - 12 || type === 'acTL') throw new Error('IMAGE_INPUT_INVALID');
      offset += length + 12;
      if (type === 'IEND') { ended = length === 0 && offset === bytes.length; break; }
    }
    if (!ended) throw new Error('IMAGE_INPUT_INVALID');
  } else if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    format = 'jpeg';
    if (bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) throw new Error('IMAGE_INPUT_INVALID');
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset++] !== 0xff) throw new Error('IMAGE_INPUT_INVALID');
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === undefined || marker === 0xda || marker === 0xd9 || marker === 0) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) throw new Error('IMAGE_INPUT_INVALID');
      const length = bytes.readUInt16BE(offset);
      if (length < 2 || length > bytes.length - offset) throw new Error('IMAGE_INPUT_INVALID');
      if ([0xc0, 0xc1, 0xc2].includes(marker)) {
        if (length < 8) throw new Error('IMAGE_INPUT_INVALID');
        height = bytes.readUInt16BE(offset + 3); width = bytes.readUInt16BE(offset + 5); break;
      }
      offset += length;
    }
  } else throw new Error('IMAGE_INPUT_INVALID');
  if (width < 1 || height < 1 || width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_PIXELS)
    throw new Error('IMAGE_DIMENSIONS_EXCEEDED');
  return { format, width, height };
}

/** Decode and re-encode pixels locally in a disposable worker. No source metadata is copied. */
export async function transformLocalImage(input: Uint8Array, options: LocalImageTransformOptions, signal: AbortSignal): Promise<LocalImageTransformResult> {
  signal.throwIfAborted();
  // Validate the same immutable snapshot that is passed to the decoder.
  if (!(input instanceof Uint8Array) || input.byteLength > MAX_BYTES) throw new Error('IMAGE_INPUT_INVALID');
  const snapshot = Uint8Array.from(input);
  const original = inspectLocalImage(snapshot);
  if (!options || !['png', 'jpeg'].includes(options.format) ||
      (options.width === undefined) !== (options.height === undefined) ||
      (options.quality !== undefined && (options.format !== 'jpeg' || !Number.isInteger(options.quality) || options.quality < 1 || options.quality > 100)))
    throw new Error('IMAGE_OPTIONS_INVALID');
  const width = options.width ?? original.width, height = options.height ?? original.height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_PIXELS) throw new Error('IMAGE_OPTIONS_INVALID');
  if (active >= 2) throw new Error('IMAGE_TRANSFORM_BUSY');
  active++;
  let worker: Worker | undefined;
  try {
    worker = new Worker(new URL(import.meta.url.endsWith('.ts') ? './local-image-transform-worker.ts' : './local-image-transform-worker.js', import.meta.url), {
      workerData: { input: snapshot, originalWidth: original.width, originalHeight: original.height, format: options.format, quality: options.quality ?? 90, width, height },
      execArgv: import.meta.url.endsWith('.ts') ? ['--import', 'tsx'] : [],
      resourceLimits: { maxOldGenerationSizeMb: 128 }
    });
    const running = worker;
    return await new Promise<LocalImageTransformResult>((resolve, reject) => {
      let settled = false;
      const finish = (action: () => void) => {
        if (settled) return;
        settled = true; clearTimeout(timer); signal.removeEventListener('abort', abort); action();
      };
      const abort = () => finish(() => reject(signal.reason));
      const timer = setTimeout(() => finish(() => reject(new Error('IMAGE_TRANSFORM_TIMEOUT'))), 15_000);
      signal.addEventListener('abort', abort, { once: true });
      running.once('message', (result: Uint8Array) => finish(() => {
        if (!(result instanceof Uint8Array) || !result.length || result.length > MAX_BYTES) reject(new Error('IMAGE_OUTPUT_LIMIT'));
        else resolve({ bytes: result, mediaType: options.format === 'png' ? 'image/png' : 'image/jpeg', width, height });
      }));
      running.once('error', () => finish(() => reject(new Error('IMAGE_TRANSFORM_FAILED'))));
      running.once('exit', () => finish(() => reject(new Error('IMAGE_TRANSFORM_FAILED'))));
      if (signal.aborted) abort();
    });
  } finally {
    try { await worker?.terminate(); } finally { active--; }
  }
}
