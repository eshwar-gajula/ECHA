import { Worker } from 'node:worker_threads';
import { isSecurityReviewPath } from './secure-code-review.js';
import { validRenameIdentifier, type WorkspaceRenamePreview } from './workspace-rename-analysis.js';
import { captureWorkspaceSnapshot } from './workspace-snapshot.js';
import type { NativeWorkspaceAddon, NativeWorkspaceRoot } from './native-workspace.js';
import type { WorkspaceDirectoryIdentity } from './workspace-boundary.js';

type Input = { path: string; line: number; column: number; newName: string };
let active = 0;

export function validWorkspaceRenamePreview(value: unknown): value is Input {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const input = value as Record<string, unknown>;
  return Object.keys(input).every(key => ['path', 'line', 'column', 'newName'].includes(key)) &&
    isSecurityReviewPath(input.path) && !input.path.includes('\\') && validRenameIdentifier(input.newName) &&
    Number.isSafeInteger(input.line) && Number(input.line) >= 1 && Number(input.line) <= 65536 &&
    Number.isSafeInteger(input.column) && Number(input.column) >= 1 && Number(input.column) <= 65536;
}

async function analyze(files: Record<string, string>, input: Input, signal: AbortSignal): Promise<WorkspaceRenamePreview> {
  signal.throwIfAborted();
  const worker = new Worker(new URL(import.meta.url.endsWith('.ts') ? './workspace-rename-worker.ts' : './workspace-rename-worker.js', import.meta.url), {
    workerData: { files, input }, execArgv: import.meta.url.endsWith('.ts') ? ['--import', 'tsx'] : [],
    resourceLimits: { maxOldGenerationSizeMb: 256 }
  });
  try {
    return await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (action: () => void) => {
        if (settled) return;
        settled = true; clearTimeout(timer); signal.removeEventListener('abort', abort); action();
      };
      const abort = () => finish(() => reject(signal.reason ?? new Error('REQUEST_CANCELLED')));
      const timer = setTimeout(() => finish(() => reject(new Error('WORKSPACE_RENAME_TIMEOUT'))), 15_000);
      signal.addEventListener('abort', abort, { once: true });
      worker.once('message', (message: { ok: boolean; result?: WorkspaceRenamePreview; code?: string }) => finish(() => {
        if (!message.ok || !message.result || !Array.isArray(message.result.edits) || message.result.edits.length > 100) {
          const code = message.code;
          reject(new Error(code && ['WORKSPACE_RENAME_INVALID', 'WORKSPACE_RENAME_TARGET_NOT_FOUND', 'WORKSPACE_RENAME_COLLISION',
            'WORKSPACE_RENAME_LIMIT'].includes(code) ? code : 'WORKSPACE_RENAME_FAILED')); return;
        }
        resolve(message.result);
      }));
      worker.once('error', () => finish(() => reject(new Error('WORKSPACE_RENAME_FAILED'))));
      worker.once('exit', () => finish(() => reject(new Error('WORKSPACE_RENAME_FAILED'))));
      if (signal.aborted) abort();
    });
  } finally { await worker.terminate(); }
}

/** Preview only. Incomplete snapshots cannot safely support a cross-file rename. */
export async function previewWorkspaceRename(identity: WorkspaceDirectoryIdentity, capability: NativeWorkspaceRoot,
  addon: NativeWorkspaceAddon, input: Input, signal: AbortSignal) {
  if (!validWorkspaceRenamePreview(input)) throw new Error('WORKSPACE_RENAME_INVALID');
  if (active >= 2) throw new Error('WORKSPACE_RENAME_BUSY');
  active++;
  try {
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
    const snapshot = await captureWorkspaceSnapshot(identity, capability, addon, bounded, 'symbols');
    if (snapshot.truncated) throw new Error('WORKSPACE_RENAME_INCOMPLETE');
    if (!Object.hasOwn(snapshot.files, input.path)) throw new Error('WORKSPACE_RENAME_TARGET_NOT_FOUND');
    const result = await analyze(snapshot.files, input, bounded);
    const current = await captureWorkspaceSnapshot(identity, capability, addon, bounded, 'symbols');
    bounded.throwIfAborted();
    if (current.fingerprint !== snapshot.fingerprint) throw new Error('WORKSPACE_RENAME_CHANGED');
    return { ...result, sourceFingerprint: snapshot.fingerprint, filesIndexed: snapshot.count };
  } finally { active--; }
}
