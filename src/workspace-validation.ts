import { Worker } from 'node:worker_threads';
import { captureWorkspaceSnapshot } from './workspace-snapshot.js';
import type { NativeWorkspaceAddon, NativeWorkspaceRoot } from './native-workspace.js';
import type { WorkspaceDirectoryIdentity } from './workspace-boundary.js';

export type SourceDiagnostic = { path: string | null; line: number | null; column: number | null; code: number; message: string; severity: 'error' | 'warning' | 'other' };
export type WorkspaceBuildOutput = { path: string; bytes: number; sha256: string };
export type WorkspaceValidation = { diagnostics: SourceDiagnostic[]; filesChecked: number; sourceFingerprint: string; truncated: boolean; durationMs: number; mode: 'bounded-typescript'; build?: { success: boolean; outputs: WorkspaceBuildOutput[]; truncated: boolean } };
let activeValidations = 0;

export async function lintWorkspaceSources(identity: WorkspaceDirectoryIdentity, capability: NativeWorkspaceRoot,
  addon: NativeWorkspaceAddon, signal: AbortSignal): Promise<WorkspaceValidation> {
  if (activeValidations >= 2) throw new Error('WORKSPACE_VALIDATION_BUSY');
  activeValidations++;
  try {
    return await validateWorkspaceSourcesInternal(identity, capability, addon, AbortSignal.any([signal, AbortSignal.timeout(30_000)]), false, true);
  } finally { activeValidations--; }
}

export async function validateWorkspaceSources(identity: WorkspaceDirectoryIdentity, capability: NativeWorkspaceRoot,
  addon: NativeWorkspaceAddon, signal: AbortSignal, emit = false): Promise<WorkspaceValidation> {
  if (activeValidations >= 2) throw new Error('WORKSPACE_VALIDATION_BUSY');
  activeValidations++;
  try {
    return await validateWorkspaceSourcesInternal(identity, capability, addon, AbortSignal.any([signal, AbortSignal.timeout(30_000)]), emit);
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') throw new Error('WORKSPACE_VALIDATION_TIMEOUT');
    throw error;
  } finally { activeValidations--; }
}

async function validateWorkspaceSourcesInternal(identity: WorkspaceDirectoryIdentity, capability: NativeWorkspaceRoot,
  addon: NativeWorkspaceAddon, signal: AbortSignal, emit = false, lint = false): Promise<WorkspaceValidation> {
  const started = Date.now();
  const snapshot = await captureWorkspaceSnapshot(identity, capability, addon, signal, 'typescript');
  const { files, count, truncated, fingerprint: sourceFingerprint } = snapshot;
  if (!count) return { diagnostics: [], filesChecked: 0, sourceFingerprint, truncated, durationMs: Date.now() - started, mode: 'bounded-typescript', ...(emit ? { build: { success: false, outputs: [], truncated: false } } : {}) };
  signal.throwIfAborted();
  const workerName = lint ? 'workspace-lint-worker' : 'workspace-validation-worker';
  const workerUrl = new URL('./' + workerName + (import.meta.url.endsWith('.ts') ? '.ts' : '.js'), import.meta.url);
  const worker = new Worker(workerUrl, { workerData: { files, emit }, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 256 } });
  try {
    const result = await new Promise<{ diagnostics: SourceDiagnostic[]; truncated: boolean; build?: WorkspaceValidation['build'] }>((resolve, reject) => {
      const timeout = setTimeout(() => finish(() => reject(new Error('WORKSPACE_VALIDATION_TIMEOUT'))), 15_000);
      const abort = () => finish(() => reject(signal.reason ?? new Error('REQUEST_CANCELLED')));
      const finish = (action: () => void) => { clearTimeout(timeout); signal.removeEventListener('abort', abort); action(); };
      signal.addEventListener('abort', abort, { once: true });
      worker.once('message', (result: { diagnostics: SourceDiagnostic[]; truncated: boolean; build?: WorkspaceValidation['build'] }) => finish(() => resolve(result)));
      worker.once('error', () => finish(() => reject(new Error('WORKSPACE_VALIDATION_FAILED'))));
      worker.once('exit', () => finish(() => reject(new Error('WORKSPACE_VALIDATION_FAILED'))));
      if (signal.aborted) abort();
    });
    // A compiler result describes its captured inputs. Refuse to present it as
    // current if the workspace changed while the worker was running.
    const current = await captureWorkspaceSnapshot(identity, capability, addon, signal, 'typescript');
    signal.throwIfAborted();
    if (current.fingerprint !== sourceFingerprint) throw new Error('WORKSPACE_VALIDATION_CHANGED');
    return { diagnostics: result.diagnostics, filesChecked: count, sourceFingerprint, truncated: truncated || result.truncated, durationMs: Date.now() - started, mode: 'bounded-typescript', ...(result.build ? { build: { ...result.build, success: result.build.success && !truncated } } : {}) };
  } finally { await worker.terminate(); }
}
