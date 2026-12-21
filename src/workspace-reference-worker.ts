import { parentPort, workerData } from 'node:worker_threads';
import { analyzeWorkspaceReferences } from './workspace-reference-analysis.js';

try {
  const { files, input } = workerData as { files: Record<string, string>; input: { path: string; line: number; column: number; limit?: number } };
  const entries = Object.entries(files);
  if (entries.length > 128 || entries.reduce((n, [, text]) => n + Buffer.byteLength(text), 0) > 4 * 1024 * 1024 ||
      entries.some(([path, text]) => path.length > 1000 || Buffer.byteLength(text) > 65_536 || text.includes('\0'))) throw new Error('INVALID_REFERENCE_SOURCE');
  parentPort!.postMessage({ ok: true, result: analyzeWorkspaceReferences(files, input) });
} catch (error) {
  parentPort!.postMessage({ ok: false, missing: error instanceof Error && error.message === 'WORKSPACE_REFERENCE_TARGET_NOT_FOUND' });
}
