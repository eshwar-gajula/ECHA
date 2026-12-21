import { parentPort, workerData } from 'node:worker_threads';
import { ArtifactPptxError, renderMarkdownPptxCore, type ArtifactPptxErrorCode } from './artifact-pptx.js';

type PptxWorkerInput = { markdown: string; revision?: number };
type PptxWorkerResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; error: { code: ArtifactPptxErrorCode; message: string } };

const port = parentPort;
if (!port) throw new Error('PowerPoint renderer worker requires a parent message port.');

const input = workerData as PptxWorkerInput;
try {
  const output = await renderMarkdownPptxCore(input.markdown, input.revision,
    () => port.postMessage({ type: 'progress', phase: 'writing' }));
  const transferable = new Uint8Array(output.byteLength);
  transferable.set(output);
  const result: PptxWorkerResult = { ok: true, bytes: transferable };
  port.postMessage({ type: 'result', result }, [transferable.buffer as ArrayBuffer]);
} catch (error) {
  const knownError = error instanceof ArtifactPptxError ? error : null;
  const code: ArtifactPptxErrorCode = knownError?.code ?? 'ARTIFACT_PPTX_RENDER_FAILED';
  const message = knownError?.message ?? 'PowerPoint rendering failed.';
  const result: PptxWorkerResult = { ok: false, error: { code, message } };
  port.postMessage({ type: 'result', result });
} finally {
  port.close();
}
