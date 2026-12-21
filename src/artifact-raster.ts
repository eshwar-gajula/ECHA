import { Worker } from 'node:worker_threads';
import { renderArtifactChart } from './artifact-chart.js';
import { renderArtifactDiagram } from './artifact-diagram.js';

export type ArtifactRasterKind = 'chart' | 'diagram';
export type ArtifactRasterErrorCode = 'ARTIFACT_RASTER_INVALID' | 'ARTIFACT_RASTER_CANCELLED' |
  'ARTIFACT_RASTER_TIMEOUT' | 'ARTIFACT_RASTER_RENDER_FAILED' | 'ARTIFACT_RASTER_OUTPUT_TOO_LARGE';

export class ArtifactRasterError extends Error {
  constructor(readonly code: ArtifactRasterErrorCode, message: string) {
    super(message);
    this.name = 'ArtifactRasterError';
  }
}

const MAX_SVG_BYTES = 256_000;
export const MAX_ARTIFACT_PNG_BYTES = 4 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

type RasterMessage = { ok: true; bytes: Uint8Array } | { ok: false; code: 'ARTIFACT_RASTER_RENDER_FAILED' | 'ARTIFACT_RASTER_OUTPUT_TOO_LARGE' };

/** Export validated chart or diagram data as a PNG in an interruptible worker. */
export async function renderArtifactPng(kind: ArtifactRasterKind, input: unknown, options: { signal?: AbortSignal } = {}): Promise<{ bytes: Buffer; width: number; height: number; svg: string }> {
  const cancelled = () => new ArtifactRasterError('ARTIFACT_RASTER_CANCELLED', 'PNG export was cancelled.');
  if (options.signal?.aborted) throw cancelled();
  let rendered: { svg: string; width: number; height: number };
  try {
    if (kind === 'chart') rendered = renderArtifactChart(input);
    else if (kind === 'diagram') rendered = renderArtifactDiagram(input);
    else throw new Error('Invalid artifact kind');
  } catch {
    throw new ArtifactRasterError('ARTIFACT_RASTER_INVALID', 'Invalid chart or diagram data.');
  }
  if (Buffer.byteLength(rendered.svg, 'utf8') > MAX_SVG_BYTES) {
    throw new ArtifactRasterError('ARTIFACT_RASTER_INVALID', 'Rendered artifact exceeds the export size limit.');
  }
  const source = import.meta.url;
  const isTypeScript = source.endsWith('.ts');
  const worker = new Worker(new URL(isTypeScript ? './artifact-raster-worker.ts' : './artifact-raster-worker.js', source), {
    workerData: rendered,
    ...(isTypeScript ? { execArgv: ['--import', 'tsx'] } : {})
  });
  return await new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error, bytes?: Uint8Array) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      void worker.terminate();
      if (error) reject(error);
      else resolve({ ...rendered, bytes: Buffer.from(bytes!) });
    };
    const onAbort = () => finish(cancelled());
    const timer = setTimeout(() => finish(new ArtifactRasterError('ARTIFACT_RASTER_TIMEOUT', 'PNG export timed out.')), TIMEOUT_MS);
    options.signal?.addEventListener('abort', onAbort, { once: true });
    if (options.signal?.aborted) onAbort();
    worker.on('message', (message: RasterMessage) => {
      if (!message.ok) {
        const code = message.code === 'ARTIFACT_RASTER_OUTPUT_TOO_LARGE' ? message.code : 'ARTIFACT_RASTER_RENDER_FAILED';
        finish(new ArtifactRasterError(code, code === 'ARTIFACT_RASTER_OUTPUT_TOO_LARGE' ? 'PNG exceeds the export size limit.' : 'PNG rendering failed.'));
      } else if (!(message.bytes instanceof Uint8Array) || message.bytes.byteLength > MAX_ARTIFACT_PNG_BYTES) {
        finish(new ArtifactRasterError('ARTIFACT_RASTER_OUTPUT_TOO_LARGE', 'PNG exceeds the export size limit.'));
      } else finish(undefined, message.bytes);
    });
    worker.on('error', () => finish(new ArtifactRasterError('ARTIFACT_RASTER_RENDER_FAILED', 'PNG rendering failed.')));
    worker.on('exit', () => {
      if (!settled) finish(new ArtifactRasterError('ARTIFACT_RASTER_RENDER_FAILED', 'PNG rendering failed.'));
    });
  });
}
