import { createHash } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { captureWorkspaceSnapshot } from './workspace-snapshot.js';
import { isSecurityReviewPath } from './secure-code-review.js';
import { assertNewWorkspaceFile } from './workspace-create.js';
import type { SourceDiagnostic, WorkspaceValidation } from './workspace-validation.js';
import type { NativeWorkspaceAddon, NativeWorkspaceRoot } from './native-workspace.js';
import type { WorkspaceDirectoryIdentity } from './workspace-boundary.js';

type Proposal = { id: string; path: string; operation: 'replace' | 'create'; oldContent: string; newContent: string;
  originalSha256: string; updatedSha256: string; state: string; expiresAt: string };
let active = 0;
const hash = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

async function compile(files: Record<string, string>, signal: AbortSignal): Promise<{ diagnostics: SourceDiagnostic[]; truncated: boolean; build?: WorkspaceValidation['build'] }> {
  signal.throwIfAborted();
  const worker = new Worker(new URL(import.meta.url.endsWith('.ts') ? './workspace-validation-worker.ts' : './workspace-validation-worker.js', import.meta.url), {
    workerData: { files, emit: true, includeJavaScript: true }, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 256 }
  });
  try {
    return await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (action: () => void) => {
        if (settled) return;
        settled = true; clearTimeout(timer); signal.removeEventListener('abort', abort); action();
      };
      const abort = () => finish(() => reject(signal.reason ?? new Error('REQUEST_CANCELLED')));
      const timer = setTimeout(() => finish(() => reject(new Error('WORKSPACE_VALIDATION_TIMEOUT'))), 15_000);
      signal.addEventListener('abort', abort, { once: true });
      worker.once('message', value => finish(() => resolve(value)));
      worker.once('error', () => finish(() => reject(new Error('WORKSPACE_VALIDATION_FAILED'))));
      worker.once('exit', () => finish(() => reject(new Error('WORKSPACE_VALIDATION_FAILED'))));
      if (signal.aborted) abort();
    });
  } finally { await worker.terminate(); }
}

/** Check a pending proposal using an in-memory overlay. This never writes to
 * the workspace, runs project scripts, or creates an approval. */
export async function verifyWorkspaceProposal(identity: WorkspaceDirectoryIdentity, capability: NativeWorkspaceRoot,
  addon: NativeWorkspaceAddon, proposal: Proposal, signal: AbortSignal) {
  if (proposal.state !== 'pending' || !Number.isFinite(Date.parse(proposal.expiresAt)) || Date.parse(proposal.expiresAt) <= Date.now()) {
    throw new Error('PATCH_PROPOSAL_EXPIRED_OR_CLOSED');
  }
  if (!isSecurityReviewPath(proposal.path) || proposal.path.includes('\\') || proposal.oldContent.includes('\0') || proposal.newContent.includes('\0') ||
      Buffer.byteLength(proposal.oldContent) > 65_536 || Buffer.byteLength(proposal.newContent) > 65_536 ||
      hash(proposal.oldContent) !== proposal.originalSha256 || hash(proposal.newContent) !== proposal.updatedSha256 ||
      (proposal.operation === 'create' && proposal.oldContent !== '')) throw new Error('INVALID_PATCH_PROPOSAL');
  if (active >= 2) throw new Error('WORKSPACE_VALIDATION_BUSY');
  active++;
  try {
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
    const snapshot = await captureWorkspaceSnapshot(identity, capability, addon, bounded, 'symbols');
    if (snapshot.truncated) throw new Error('WORKSPACE_VALIDATION_INCOMPLETE');
    if (proposal.operation === 'create') {
      try { await assertNewWorkspaceFile(identity, capability, proposal.path); }
      catch { bounded.throwIfAborted(); throw new Error('PATCH_PRECONDITION_FAILED'); }
    }
    const exists = Object.hasOwn(snapshot.files, proposal.path);
    if (proposal.operation === 'create' ? exists : !exists || hash(snapshot.files[proposal.path]!) !== proposal.originalSha256) {
      throw new Error('PATCH_PRECONDITION_FAILED');
    }
    const overlay = { ...snapshot.files, [proposal.path]: proposal.newContent };
    if (Object.keys(overlay).length > 128 || Object.values(overlay).reduce((n, text) => n + Buffer.byteLength(text), 0) > 4 * 1024 * 1024) {
      throw new Error('WORKSPACE_VALIDATION_INCOMPLETE');
    }
    const baseline = await compile(snapshot.files, bounded);
    const result = await compile(overlay, bounded);
    const current = await captureWorkspaceSnapshot(identity, capability, addon, bounded, 'symbols');
    bounded.throwIfAborted();
    if (current.fingerprint !== snapshot.fingerprint) throw new Error('WORKSPACE_VALIDATION_CHANGED');
    if (baseline.truncated || result.truncated || result.build?.truncated) throw new Error('WORKSPACE_VALIDATION_INCOMPLETE');
    const counts = new Map<string, number>();
    const key = (d: SourceDiagnostic) => JSON.stringify([d.path, d.code, d.message]);
    for (const d of baseline.diagnostics) if (d.severity === 'error') counts.set(key(d), (counts.get(key(d)) ?? 0) + 1);
    const introduced: SourceDiagnostic[] = [];
    for (const d of result.diagnostics) {
      if (d.severity !== 'error') continue;
      const n = counts.get(key(d)) ?? 0;
      if (n) counts.set(key(d), n - 1); else introduced.push(d);
    }
    // Compiler messages can contain source literals. Expose only locations and codes.
    const diagnostics = introduced.map(({ path, line, column, code }) => ({ path, line, column, code }));
    return { proposalId: proposal.id, originalSha256: proposal.originalSha256, updatedSha256: proposal.updatedSha256,
      sourceFingerprint: snapshot.fingerprint, filesChecked: Object.keys(overlay).length, baselineErrors: baseline.diagnostics.filter(d => d.severity === 'error').length,
      resultingErrors: result.diagnostics.filter(d => d.severity === 'error').length, introducedErrors: diagnostics.length,
      buildSucceeded: result.build?.success === true, diagnostics, mode: 'bounded-typescript-overlay' as const };
  } finally { active--; }
}
