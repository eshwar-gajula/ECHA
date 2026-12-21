import { Type } from 'typebox';
import type { Store } from './storage.js';
import { validWorkspaceVerificationAttestation, workspaceAttestationJournalDigest, type WorkspaceVerificationAttestation } from './task-verification-attestation.js';

const sha = Type.String({ pattern: '^[a-f0-9]{64}$' });
const uuid = Type.String({ pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' });
const strict = { additionalProperties: false };
export const workspaceVerificationReceiptSchema = Type.Object({
  schemaVersion: Type.Literal(1), taskId: uuid, completedRevision: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
  attestation: Type.Object({ version: Type.Literal(1), sourceSha256: sha, testSnapshotSha256: sha, reviewSha256: sha,
    claimsSha256: sha, evidenceIds: Type.Array(uuid, { maxItems: 3, uniqueItems: true }) }, strict)
}, strict);
export type WorkspaceVerificationReceipt = import('typebox').Static<typeof workspaceVerificationReceiptSchema>;

/** Read only the historical workspace completion journal. A receipt says nothing
 * about the current filesystem. Ignore malformed, unpaired or cross-project rows. */
export function readWorkspaceVerificationReceipt(store: Store, projectId: string, taskId: string): WorkspaceVerificationReceipt | undefined {
  const task = store.getTask(projectId, taskId);
  if (!task) return undefined;
  const rows = store.db.prepare(`SELECT sequence,payload FROM events
    WHERE scope_id=? AND type='task.workspace-verification-attested' AND length(payload)<=4096
      AND CASE WHEN json_valid(payload) THEN json_extract(payload,'$.taskId') END=?
    ORDER BY sequence DESC LIMIT 2`).all(projectId, taskId) as Array<{ sequence: number; payload: string }>;
  if (rows.length !== 1) return undefined;
  try {
    const { taskId: recordedTask, completedRevision, ...attestation } = JSON.parse(rows[0]!.payload) as {
      taskId: string; completedRevision: number;
    } & WorkspaceVerificationAttestation;
    if (recordedTask !== taskId || task.state !== 'completed' || !Number.isSafeInteger(completedRevision) || completedRevision < 1 ||
        completedRevision !== task.revision || !validWorkspaceVerificationAttestation(attestation) ||
        (attestation.evidenceIds.length !== 0 && attestation.evidenceIds.length !== 2 && attestation.evidenceIds.length !== 3)) return undefined;
    const digest = workspaceAttestationJournalDigest(projectId, taskId, completedRevision, attestation);
    const completion = store.db.prepare(`SELECT 1 FROM events WHERE scope_id=? AND type='task.verification-recorded'
      AND sequence<? AND length(payload)<=4096 AND CASE WHEN json_valid(payload) THEN
      json_extract(payload,'$.taskId')=? AND json_extract(payload,'$.method')='workspace'
      AND json_extract(payload,'$.completedRevision')=? AND json_extract(payload,'$.verifiedRevision')=?
      AND json_extract(payload,'$.workspaceAttestationSha256')=? END LIMIT 1`)
      .get(projectId, rows[0]!.sequence, taskId, completedRevision, completedRevision - 1, digest);
    if (!completion) return undefined;
    return { schemaVersion: 1, taskId, completedRevision, attestation };
  } catch { return undefined; }
}
