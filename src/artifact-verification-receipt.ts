import { Value } from 'typebox/value';
import { artifactVerificationSchema } from './artifact-verification-contracts.js';
import type { ArtifactVerification } from './storage.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/** Validate persisted evidence before exposing it as a verification receipt.
 * This checks internal consistency and scope, and does not authenticate the database. */
export function validArtifactVerification(value: unknown, scope: {
  id: string; projectId: string; artifactId: string; version: number; checkedAt: string;
}): value is ArtifactVerification {
  if (!Value.Check(artifactVerificationSchema, value)) return false;
  const receipt = value as ArtifactVerification;
  if (!uuid.test(receipt.id) || !uuid.test(receipt.projectId) || !uuid.test(receipt.artifactId) ||
      receipt.id !== scope.id || receipt.projectId !== scope.projectId || receipt.artifactId !== scope.artifactId ||
      receipt.version !== scope.version || receipt.checkedAt !== scope.checkedAt) return false;
  const time = Date.parse(receipt.checkedAt);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== receipt.checkedAt) return false;
  if ((receipt.actualSha256 === null) !== (receipt.actualBytes === null)) return false;
  if (receipt.checks.encoding && receipt.actualBytes === null) return false;
  const matches = receipt.actualBytes === receipt.expectedBytes && receipt.actualSha256 === receipt.expectedSha256;
  return receipt.checks.content === matches &&
    receipt.outcome === (Object.values(receipt.checks).every(Boolean) ? 'passed' : 'failed');
}
