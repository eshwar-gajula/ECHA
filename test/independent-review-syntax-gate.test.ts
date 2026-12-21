import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewWorkspaceModuleLinks } from '../src/independent-module-review.js';
import { acceptsWorkspaceReview } from '../src/workspace-review-gate.js';
import type { IndependentWorkspaceReview } from '../src/independent-workspace-review.js';

test('syntax defects block completion even when a reviewer acknowledges the exact finding', () => {
  const findings = reviewWorkspaceModuleLinks({ 'broken.ts': 'export const value = ;' });
  assert.equal(findings[0]?.rule, 'syntax-error');
  assert.equal(findings[0]?.severity, 'high');
  const review: IndependentWorkspaceReview = {
    sourceFingerprint: 'a'.repeat(64), testSnapshotFingerprint: 'b'.repeat(64), reviewFingerprint: 'c'.repeat(64),
    filesReviewed: 1, filesAvailable: 1, truncated: false, findings, evidence: [], limitation: 'Bounded review.'
  };
  const finding = findings[0]!;
  assert.equal(acceptsWorkspaceReview(review), false);
  assert.equal(acceptsWorkspaceReview(review, { reviewFingerprint: review.reviewFingerprint, acknowledgments: [{
    path: finding.path, line: finding.line, rule: finding.rule, rationale: 'The operator inspected the reported source location.'
  }] }), false);
});

test('configuration-sensitive type diagnostics remain reviewable', () => {
  const findings = reviewWorkspaceModuleLinks({ 'typed.ts': 'export const value: string = 42;' });
  assert.deepEqual(findings.map(f => [f.rule, f.severity]), [['local-type-mismatch', 'review']]);
});
