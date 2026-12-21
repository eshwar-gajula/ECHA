import { Worker } from 'node:worker_threads';
import { inspectLocalImage } from './local-image-transform.js';

export type LocalImageComparison = {
  width: number; height: number; pixels: number; changedPixels: number; changedFraction: number;
  meanAbsoluteChannelDifference: number; maxChannelDifference: number;
  difference?: { mediaType: 'image/png'; bytes: Uint8Array };
};

let active = 0;
const MAX_BYTES = 8 * 1024 * 1024;

/** Compare decoded RGBA channels at identical coordinates. No alignment or perceptual scoring is performed. */
export async function compareLocalImages(first: Uint8Array, second: Uint8Array,
  options: { difference?: boolean }, signal: AbortSignal): Promise<LocalImageComparison> {
  signal.throwIfAborted();
  if (!options || (options.difference !== undefined && typeof options.difference !== 'boolean')) throw new Error('IMAGE_OPTIONS_INVALID');
  if (!(first instanceof Uint8Array) || !(second instanceof Uint8Array) ||
      first.byteLength > MAX_BYTES || second.byteLength > MAX_BYTES) throw new Error('IMAGE_INPUT_INVALID');
  // Take snapshots before validation so the worker sees the same bytes that were inspected.
  const left = Uint8Array.from(first), right = Uint8Array.from(second);
  const a = inspectLocalImage(left), b = inspectLocalImage(right);
  if (a.width !== b.width || a.height !== b.height) throw new Error('IMAGE_DIMENSIONS_MISMATCH');
  if (active >= 2) throw new Error('IMAGE_COMPARISON_BUSY');
  active++;
  let worker: Worker | undefined;
  try {
    worker = new Worker(new URL(import.meta.url.endsWith('.ts') ? './local-image-comparison-worker.ts' : './local-image-comparison-worker.js', import.meta.url), {
      workerData: { left, right, width: a.width, height: a.height, difference: options.difference === true },
      execArgv: import.meta.url.endsWith('.ts') ? ['--import', 'tsx'] : [],
      resourceLimits: { maxOldGenerationSizeMb: 128 }
    });
    const running = worker;
    return await new Promise<LocalImageComparison>((resolve, reject) => {
      let settled = false;
      const finish = (action: () => void) => {
        if (settled) return;
        settled = true; clearTimeout(timer); signal.removeEventListener('abort', abort); action();
      };
      const abort = () => finish(() => reject(signal.reason));
      const timer = setTimeout(() => finish(() => reject(new Error('IMAGE_COMPARISON_TIMEOUT'))), 15_000);
      signal.addEventListener('abort', abort, { once: true });
      running.once('message', (result: Omit<LocalImageComparison, 'difference'> & { difference?: Uint8Array }) => finish(() => {
        const pixels = a.width * a.height;
        if (!result || result.width !== a.width || result.height !== a.height || result.pixels !== pixels ||
            !Number.isInteger(result.changedPixels) || result.changedPixels < 0 || result.changedPixels > pixels ||
            !Number.isFinite(result.meanAbsoluteChannelDifference) || result.meanAbsoluteChannelDifference < 0 || result.meanAbsoluteChannelDifference > 255 ||
            !Number.isInteger(result.maxChannelDifference) || result.maxChannelDifference < 0 || result.maxChannelDifference > 255 ||
            (options.difference === true && (!(result.difference instanceof Uint8Array) || !result.difference.length || result.difference.length > MAX_BYTES)) ||
            (options.difference !== true && result.difference !== undefined)) {
          reject(new Error('IMAGE_COMPARISON_FAILED')); return;
        }
        resolve({ width: a.width, height: a.height, pixels, changedPixels: result.changedPixels,
          changedFraction: result.changedPixels / pixels, meanAbsoluteChannelDifference: result.meanAbsoluteChannelDifference,
          maxChannelDifference: result.maxChannelDifference,
          ...(result.difference ? { difference: { mediaType: 'image/png' as const, bytes: result.difference } } : {}) });
      }));
      running.once('error', () => finish(() => reject(new Error('IMAGE_COMPARISON_FAILED'))));
      running.once('exit', () => finish(() => reject(new Error('IMAGE_COMPARISON_FAILED'))));
      if (signal.aborted) abort();
    });
  } finally {
    try { await worker?.terminate(); } finally { active--; }
  }
}
