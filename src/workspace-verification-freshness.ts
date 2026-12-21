import type { NativeWorkspaceAddon, NativeWorkspaceRoot } from './native-workspace.js';
import type { Store } from './storage.js';
import { assertWorkspaceDirectoryIdentity, type WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { captureWorkspaceSnapshot } from './workspace-snapshot.js';
import { readWorkspaceVerificationReceipt } from './workspace-verification-receipt.js';
import { Type } from 'typebox';

const observation = Type.Union([Type.Literal('matches'), Type.Literal('changed'), Type.Literal('incomplete')]);
export const workspaceVerificationFreshnessSchema = Type.Object({ schemaVersion: Type.Literal(1), taskId: Type.String(),
  completedRevision: Type.Integer({ minimum: 1 }), observedAt: Type.String({ format: 'date-time' }), source: observation, tests: observation },
{ additionalProperties: false });

export type WorkspaceVerificationFreshness = {
  schemaVersion: 1; taskId: string; completedRevision: number; observedAt: string;
  source: 'matches' | 'changed' | 'incomplete'; tests: 'matches' | 'changed' | 'incomplete';
};
let activeInspections = 0;

/** Compare a historical receipt with the bounded inputs used by the runners.
 * This read-only observation cannot establish an atomic filesystem snapshot. */
export async function inspectWorkspaceVerificationFreshness(store: Store, projectId: string, taskId: string,
  identity: WorkspaceDirectoryIdentity, capability: NativeWorkspaceRoot, addon: NativeWorkspaceAddon, signal: AbortSignal,
  capture = captureWorkspaceSnapshot): Promise<WorkspaceVerificationFreshness> {
  signal.throwIfAborted();
  if (activeInspections >= 2) throw new Error('WORKSPACE_VERIFICATION_BUSY');
  activeInspections++;
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  try {
    const receipt = readWorkspaceVerificationReceipt(store, projectId, taskId);
    if (!receipt) throw new Error('WORKSPACE_VERIFICATION_RECEIPT_NOT_FOUND');
    const matchesIdentity = () => {
      const bound = store.getTaskWorkspaceRequirement(projectId, taskId);
      return !!bound && bound.path === identity.path && bound.device === identity.device && bound.inode === identity.inode;
    };
    if (!matchesIdentity()) throw new Error('WORKSPACE_ROOT_CHANGED');
    await assertWorkspaceDirectoryIdentity(identity);
    const compare = (snapshot: Awaited<ReturnType<typeof captureWorkspaceSnapshot>>, expected: string) =>
      snapshot.truncated || !snapshot.count ? 'incomplete' as const : snapshot.fingerprint === expected ? 'matches' as const : 'changed' as const;
    const sourceSnapshot = await capture(identity, capability, addon, bounded, 'typescript');
    const testsSnapshot = await capture(identity, capability, addon, bounded, 'node-tests');
    const sourceAgain = await capture(identity, capability, addon, bounded, 'typescript');
    const testsAgain = await capture(identity, capability, addon, bounded, 'node-tests');
    await assertWorkspaceDirectoryIdentity(identity);
    const current = readWorkspaceVerificationReceipt(store, projectId, taskId);
    if (!current || JSON.stringify(current) !== JSON.stringify(receipt) || !matchesIdentity()) throw new Error('WORKSPACE_VERIFICATION_CHANGED');
    const stable = (a: typeof sourceSnapshot, b: typeof sourceSnapshot) => a.fingerprint === b.fingerprint && a.truncated === b.truncated && a.count === b.count;
    bounded.throwIfAborted();
    return { schemaVersion: 1, taskId, completedRevision: receipt.completedRevision, observedAt: new Date().toISOString(),
      source: stable(sourceSnapshot, sourceAgain) ? compare(sourceSnapshot, receipt.attestation.sourceSha256) : 'incomplete',
      tests: stable(testsSnapshot, testsAgain) ? compare(testsSnapshot, receipt.attestation.testSnapshotSha256) : 'incomplete' };
  } catch (error) {
    if (bounded.aborted && !signal.aborted) throw new Error('WORKSPACE_VERIFICATION_TIMEOUT');
    throw error;
  } finally { activeInspections--; }
}
