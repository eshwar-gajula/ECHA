import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { IndependentWorkspaceReview, WorkspaceEvidence } from '../src/api.js';
import { currentVerificationEvidence, selectedVerificationEvidence, WorkspaceEvidenceSelection } from '../src/ui/workspace-evidence-selection.js';

const build: WorkspaceEvidence = { id: 'build-id', taskId: 'task', kind: 'build', sourceFingerprint: 'source', success: true,
  complete: true, current: true, files: 2, resultFingerprint: 'result', durationMs: 10, createdAt: '2026-01-01T00:00:00Z' };
const tests: WorkspaceEvidence = { ...build, id: 'test-id', kind: 'test', snapshotFingerprint: 'tests' };
const lint: WorkspaceEvidence = { ...build, id: 'lint-id', kind: 'lint' };
const review: IndependentWorkspaceReview = { sourceFingerprint: 'source', testSnapshotFingerprint: 'tests', reviewFingerprint: 'review',
  filesReviewed: 2, filesAvailable: 2, truncated: false, findings: [], limitation: '', evidence: [build, tests] };

test('only current, complete, passing evidence from the task and reviewed snapshots is selectable', () => {
  const entries = [build, tests, { ...build, id: 'foreign', taskId: 'other' }, { ...build, id: 'changed', sourceFingerprint: 'old' },
    { ...build, id: 'incomplete', complete: false }, { ...tests, id: 'selected', complete: false }, { ...tests, id: 'stale', current: false }];
  assert.deepEqual(currentVerificationEvidence(entries, 'task', review, 'build'), [build]);
  assert.deepEqual(currentVerificationEvidence(entries, 'task', review, 'test'), [tests]);
  assert.deepEqual(currentVerificationEvidence(entries, 'task', undefined, 'build'), []);
  assert.deepEqual(currentVerificationEvidence(entries, 'task', { ...review, evidence: [] }, 'test'), []);
  assert.equal(selectedVerificationEvidence({ build: 'build-id', test: 'selected' }, [build], [tests]), null);
  assert.deepEqual(selectedVerificationEvidence({ build: 'build-id', test: 'test-id' }, [build], [tests]), ['build-id', 'test-id']);
});

test('optional lint must be a current successful complete result of the reviewed sources', () => {
  const entries = [lint, { ...lint, id: 'old-lint', sourceFingerprint: 'old' }, { ...lint, id: 'failed-lint', success: false }];
  assert.deepEqual(currentVerificationEvidence(entries, 'task', { ...review, evidence: entries }, 'lint'), [lint]);
  assert.deepEqual(selectedVerificationEvidence({ build: build.id, test: tests.id, lint: lint.id }, [build], [tests], [lint]), [build.id, tests.id, lint.id]);
  assert.equal(selectedVerificationEvidence({ build: build.id, test: tests.id, lint: 'missing' }, [build], [tests], [lint]), null);
});

test('selection is explicit and accessible even with valid evidence available', () => {
  const html = renderToStaticMarkup(createElement(WorkspaceEvidenceSelection, { entries: [build, tests], taskId: 'task', review,
    disabled: false, onVerify: () => {} }));
  assert.match(html, /<fieldset aria-label="Verification evidence selection"/u);
  assert.match(html, /Build evidence/u);
  assert.match(html, /Isolated test evidence/u);
  assert.match(html, /<button type="button" disabled="">Verify with build and tests/u);
});
