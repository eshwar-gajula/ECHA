import { createHash } from 'node:crypto';
import type { WorkspaceReadClaim } from './task-contracts.js';
import type { IndependentWorkspaceReview } from './independent-workspace-review.js';
import { verifiedReviewProvenance } from './independent-workspace-review.js';
import { acceptsWorkspaceReview, type WorkspaceReviewAcknowledgment } from './workspace-review-gate.js';
import { workspaceClaimsDigest, workspaceIdentityDigest } from './workspace-claim-digest.js';
import type { WorkspaceDirectoryIdentity } from './workspace-boundary.js';
export { workspaceClaimsDigest } from './workspace-claim-digest.js';

/** Metadata retained with a successful independent workspace verification. */
export type WorkspaceVerificationAttestation = {
  version: 1;
  sourceSha256: string;
  testSnapshotSha256: string;
  reviewSha256: string;
  claimsSha256: string;
  evidenceIds: string[];
};

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
const sha256 = /^[a-f0-9]{64}$/u;
const id = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

const issued = new WeakMap<WorkspaceVerificationAttestation, { projectId: string; taskId: string; identitySha256: string }>();

/** Bind the historical receipt to its project, task and completion revision.
 * This detects inconsistent journal rows; it is not a signature against a database administrator. */
export function workspaceAttestationJournalDigest(projectId: string, taskId: string, revision: number,
  value: WorkspaceVerificationAttestation): string {
  return digest(JSON.stringify(['echa-workspace-attestation-journal-v1', projectId, taskId, revision, value.version,
    value.sourceSha256, value.testSnapshotSha256, value.reviewSha256, value.claimsSha256, [...value.evidenceIds].sort()]));
}

/** Bind the reviewed snapshots and exact verified claims without retaining source text or paths. */
export function workspaceVerificationAttestation(review: IndependentWorkspaceReview, claims: readonly WorkspaceReadClaim[],
  evidenceIds: readonly string[], projectId: string, taskId: string, acknowledgment?: WorkspaceReviewAcknowledgment): WorkspaceVerificationAttestation {
  const identitySha256 = verifiedReviewProvenance(review, { projectId, taskId }, claims);
  if (!identitySha256 || !acceptsWorkspaceReview(review, acknowledgment)) {
    throw new Error('INVALID_VERIFICATION_ATTESTATION');
  }
  // Evidence must be the current successful build/test pair and optional lint result in this review.
  const requested = new Set(evidenceIds);
  const entries = review.evidence.filter(entry => requested.has(entry.id));
  if (evidenceIds.length && (![2, 3].includes(evidenceIds.length) || entries.length !== evidenceIds.length ||
      !entries.some(entry => entry.kind === 'build' && entry.success && entry.complete && entry.current) ||
      !entries.some(entry => entry.kind === 'test' && entry.success && entry.complete && entry.current) ||
      (evidenceIds.length === 3 && !entries.some(entry => entry.kind === 'lint' && entry.success && entry.complete && entry.current)))) {
    throw new Error('INVALID_VERIFICATION_ATTESTATION');
  }
  const result: WorkspaceVerificationAttestation = {
    version: 1, sourceSha256: review.sourceFingerprint, testSnapshotSha256: review.testSnapshotFingerprint,
    reviewSha256: review.reviewFingerprint, claimsSha256: workspaceClaimsDigest(claims), evidenceIds: [...evidenceIds].sort()
  };
  if (!validWorkspaceVerificationAttestation(result)) throw new Error('INVALID_VERIFICATION_ATTESTATION');
  Object.freeze(result.evidenceIds);
  Object.freeze(result);
  issued.set(result, { projectId, taskId, identitySha256 });
  return result;
}

/** One process-local use, bound to the task that initiated the independent review. */
export function consumeWorkspaceVerificationAttestation(value: WorkspaceVerificationAttestation, projectId: string, taskId: string,
  identity: WorkspaceDirectoryIdentity): boolean {
  const scope = issued.get(value);
  if (!scope || !identity || scope.projectId !== projectId || scope.taskId !== taskId || scope.identitySha256 !== workspaceIdentityDigest(identity) ||
      !validWorkspaceVerificationAttestation(value)) return false;
  issued.delete(value);
  return true;
}

/** Validate again at the persistence boundary. */
export function validWorkspaceVerificationAttestation(value: WorkspaceVerificationAttestation): boolean {
  return !!value && Object.keys(value).sort().join(',') === 'claimsSha256,evidenceIds,reviewSha256,sourceSha256,testSnapshotSha256,version' &&
    value.version === 1 && [value.sourceSha256, value.testSnapshotSha256, value.reviewSha256, value.claimsSha256]
    .every(item => typeof item === 'string' && sha256.test(item)) && Array.isArray(value.evidenceIds) &&
    [0, 2, 3].includes(value.evidenceIds.length) && new Set(value.evidenceIds).size === value.evidenceIds.length &&
    value.evidenceIds.every(item => typeof item === 'string' && id.test(item)) &&
    value.reviewSha256 === digest(JSON.stringify(['echa-independent-review-v1', value.sourceSha256, value.testSnapshotSha256]));
}
