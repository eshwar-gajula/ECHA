import type { ArtifactVerification, ProjectArtifact } from '../api';
import { MAX_PROJECT_ARTIFACT_BYTES } from '../api';

/** Check the bytes returned for a saved revision against the separately stored receipt. */
export async function checkArtifactReceipt(receipt: ArtifactVerification, artifact: ProjectArtifact): Promise<boolean> {
  if (receipt.projectId !== artifact.projectId || receipt.artifactId !== artifact.id || receipt.version !== artifact.version ||
      receipt.method !== 'sha256-metadata-v1' || receipt.outcome !== 'passed' ||
      !receipt.checks || ![receipt.checks.content, receipt.checks.encoding, receipt.checks.ancestry, receipt.checks.current].every(value => value === true) ||
      !/^[a-f0-9]{64}$/u.test(receipt.expectedSha256) ||
      receipt.expectedSha256 !== receipt.actualSha256 || receipt.expectedBytes !== receipt.actualBytes ||
      artifact.sha256 !== receipt.expectedSha256 || artifact.byteLength !== receipt.expectedBytes) return false;
  const bytes = new TextEncoder().encode(artifact.content);
  if (!bytes.length || bytes.byteLength > MAX_PROJECT_ARTIFACT_BYTES || bytes.byteLength !== receipt.expectedBytes) return false;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const sha256 = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  return sha256 === receipt.expectedSha256;
}
