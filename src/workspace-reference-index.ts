import { Worker } from 'node:worker_threads';
import { isSecurityReviewPath } from './secure-code-review.js';
import { captureWorkspaceSnapshot } from './workspace-snapshot.js';
import type { NativeWorkspaceAddon, NativeWorkspaceRoot } from './native-workspace.js';
import type { WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import type { WorkspaceReference } from './workspace-reference-analysis.js';

type Input = { path: string; line: number; column: number; limit?: number };
type Result = { references: WorkspaceReference[]; truncated: boolean };
let active = 0;

export function validWorkspaceReferenceSearch(value: unknown): value is Input {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const input = value as Record<string, unknown>;
  return Object.keys(input).every(key => ['path', 'line', 'column', 'limit'].includes(key)) &&
    isSecurityReviewPath(input.path) && !input.path.includes('\\') &&
    Number.isSafeInteger(input.line) && Number(input.line) >= 1 && Number(input.line) <= 65536 &&
    Number.isSafeInteger(input.column) && Number(input.column) >= 1 && Number(input.column) <= 65536 &&
    (input.limit === undefined || (Number.isSafeInteger(input.limit) && Number(input.limit) >= 1 && Number(input.limit) <= 100));
}

async function analyze(files: Record<string, string>, input: Input, signal: AbortSignal): Promise<Result> {
  signal.throwIfAborted();
  const worker = new Worker(new URL(import.meta.url.endsWith('.ts') ? './workspace-reference-worker.ts' : './workspace-reference-worker.js', import.meta.url), {
    workerData: { files, input }, execArgv: import.meta.url.endsWith('.ts') ? ['--import', 'tsx'] : [],
    resourceLimits: { maxOldGenerationSizeMb: 256 }
  });
  try {
    return await new Promise<Result>((resolve, reject) => {
      let settled = false;
      const finish = (action: () => void) => {
        if (settled) return;
        settled = true; clearTimeout(timer); signal.removeEventListener('abort', abort); action();
      };
      const abort = () => finish(() => reject(signal.reason ?? new Error('REQUEST_CANCELLED')));
      const timer = setTimeout(() => finish(() => reject(new Error('WORKSPACE_REFERENCE_TIMEOUT'))), 15_000);
      signal.addEventListener('abort', abort, { once: true });
      worker.once('message', (message: { ok: boolean; missing?: boolean; result?: Result }) => finish(() => {
        if (!message.ok || !message.result || !Array.isArray(message.result.references) || message.result.references.length > (input.limit ?? 50) ||
            typeof message.result.truncated !== 'boolean') {
          reject(new Error(message.missing ? 'WORKSPACE_REFERENCE_TARGET_NOT_FOUND' : 'WORKSPACE_REFERENCE_FAILED')); return;
        }
        resolve(message.result);
      }));
      worker.once('error', () => finish(() => reject(new Error('WORKSPACE_REFERENCE_FAILED'))));
      worker.once('exit', () => finish(() => reject(new Error('WORKSPACE_REFERENCE_FAILED'))));
      if (signal.aborted) abort();
    });
  } finally { await worker.terminate(); }
}

export async function searchWorkspaceReferences(identity: WorkspaceDirectoryIdentity, capability: NativeWorkspaceRoot,
  addon: NativeWorkspaceAddon, input: Input, signal: AbortSignal) {
  if (!validWorkspaceReferenceSearch(input)) throw new Error('INVALID_REFERENCE_SEARCH');
  if (active >= 2) throw new Error('WORKSPACE_REFERENCE_BUSY');
  active++;
  try {
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
    const snapshot = await captureWorkspaceSnapshot(identity, capability, addon, bounded, 'symbols');
    if (!Object.hasOwn(snapshot.files, input.path)) throw new Error('WORKSPACE_REFERENCE_TARGET_NOT_FOUND');
    const result = await analyze(snapshot.files, input, bounded);
    const current = await captureWorkspaceSnapshot(identity, capability, addon, bounded, 'symbols');
    bounded.throwIfAborted();
    if (current.fingerprint !== snapshot.fingerprint) throw new Error('WORKSPACE_REFERENCE_CHANGED');
    return { ...result, truncated: result.truncated || snapshot.truncated, filesIndexed: snapshot.count, sourceFingerprint: snapshot.fingerprint };
  } finally { active--; }
}
