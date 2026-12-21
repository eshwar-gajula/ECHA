import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { IndependentWorkspaceReview } from '../src/api';
import { WorkspaceReviewCheck, workspaceFindingKey, workspaceReviewAcknowledgment } from '../src/ui/workspace-review-check';
import type { createApi } from '../src/api';

const finding = { path: 'src/view.js', line: 3, rule: 'unsafe-html', severity: 'review' } as const;
const review: IndependentWorkspaceReview = { sourceFingerprint: 'a'.repeat(64), testSnapshotFingerprint: 'b'.repeat(64),
  reviewFingerprint: 'c'.repeat(64), filesReviewed: 2, filesAvailable: 2, truncated: false, findings: [finding], evidence: [], limitation: 'Bounded review.' };

test('workspace review requires complete coverage, no high findings, and specific bounded rationales', () => {
  const reasons = { [workspaceFindingKey(finding)]: 'This is a reviewed static template.' };
  assert.equal(workspaceReviewAcknowledgment(null, reasons), null);
  assert.equal(workspaceReviewAcknowledgment(review, {}), null);
  assert.equal(workspaceReviewAcknowledgment({ ...review, truncated: true }, reasons), null);
  assert.equal(workspaceReviewAcknowledgment({ ...review, filesReviewed: 1 }, reasons), null);
  assert.equal(workspaceReviewAcknowledgment({ ...review, findings: [{ ...finding, severity: 'high' }] }, reasons), null);
  assert.equal(workspaceReviewAcknowledgment(review, { [workspaceFindingKey(finding)]: 'A reviewed template.\nInjected line.' }), null);
  assert.deepEqual(workspaceReviewAcknowledgment(review, reasons), { reviewFingerprint: review.reviewFingerprint,
    acknowledgments: [{ path: finding.path, line: finding.line, rule: finding.rule, rationale: reasons[workspaceFindingKey(finding)] }] });
  assert.deepEqual(workspaceReviewAcknowledgment({ ...review, findings: [] }, {}), { reviewFingerprint: review.reviewFingerprint, acknowledgments: [] });
});

test('review control exposes its scope and starts with verification disabled', () => {
  const html = renderToStaticMarkup(createElement(WorkspaceReviewCheck, { client: {} as ReturnType<typeof createApi>,
    projectId: 'project', taskId: 'task', children: acknowledgment => createElement('button', { disabled: !acknowledgment }, 'Verify') }));
  assert.match(html, /aria-label="Workspace source review"/u);
  assert.match(html, /Review saved sources/u);
  assert.match(html, /disabled=""[^>]*>Verify/u);
});
