import type { IndependentWorkspaceReview } from './independent-workspace-review.js';
import { scanSecretText } from './secret-leak-scan.js';

export type WorkspaceReviewAcknowledgment = {
  reviewFingerprint: string;
  acknowledgments: Array<{ path: string; line: number; rule: string; rationale: string }>;
};

const findingKey = (finding: { path: string; line: number; rule: string }) =>
  JSON.stringify([finding.path, finding.line, finding.rule]);

/** Every review indicator needs an explicit disposition for the exact reviewed tree.
 * High severity findings and incomplete coverage cannot be acknowledged away. */
export function acceptsWorkspaceReview(review: IndependentWorkspaceReview, acknowledgment?: WorkspaceReviewAcknowledgment): boolean {
  if (review.truncated || review.filesReviewed !== review.filesAvailable || review.findings.some(f => f.severity === 'high')) return false;
  if (!acknowledgment) return review.findings.length === 0;
  if (acknowledgment.reviewFingerprint !== review.reviewFingerprint || !Array.isArray(acknowledgment.acknowledgments) ||
      acknowledgment.acknowledgments.length !== review.findings.length || acknowledgment.acknowledgments.length > 100) return false;
  const expected = new Set(review.findings.map(findingKey));
  for (const item of acknowledgment.acknowledgments) {
    if (!item || typeof item.path !== 'string' || !Number.isSafeInteger(item.line) || item.line < 1 || typeof item.rule !== 'string' ||
        typeof item.rationale !== 'string' || item.rationale.trim().length < 20 || item.rationale.length > 1000 ||
        /[\u0000-\u001f\u007f-\u009f]/u.test(item.rationale) || scanSecretText(item.rationale).length > 0 ||
        !expected.delete(findingKey(item))) return false;
  }
  return expected.size === 0;
}
