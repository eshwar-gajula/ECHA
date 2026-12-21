import { parentPort, workerData } from 'node:worker_threads';
import { analyzeWorkspaceRename } from './workspace-rename-analysis.js';

try {
  const { files, input } = workerData as { files: Record<string, string>; input: { path: string; line: number; column: number; newName: string } };
  const entries = Object.entries(files);
  if (entries.length > 128 || entries.reduce((n, [, text]) => n + Buffer.byteLength(text), 0) > 4 * 1024 * 1024 ||
      entries.some(([path, text]) => path.length > 1000 || Buffer.byteLength(text) > 65_536 || text.includes('\0'))) throw new Error('INVALID_RENAME_SOURCE');
  parentPort!.postMessage({ ok: true, result: analyzeWorkspaceRename(files, input) });
} catch (error) {
  const code = error instanceof Error && ['WORKSPACE_RENAME_INVALID', 'WORKSPACE_RENAME_TARGET_NOT_FOUND',
    'WORKSPACE_RENAME_COLLISION', 'WORKSPACE_RENAME_LIMIT'].includes(error.message) ? error.message : 'WORKSPACE_RENAME_FAILED';
  parentPort!.postMessage({ ok: false, code });
}
