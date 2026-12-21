import assert from 'node:assert/strict';
import test from 'node:test';
import { describeCommitObservation } from '../src/lib/git-commit-reconciliation';

const candidate = 'a'.repeat(40);
const status = { head: candidate, stagedEntries: 0, conflicts: 0, hiddenEntries: 0 };

test('commit reconciliation describes only observed HEAD and clean index status', () => {
  const result = describeCommitObservation(candidate, status);
  assert.match(result, /candidate is the current HEAD/u);
  assert.match(result, /Inspect the working tree/u);
  assert.doesNotMatch(result, /commit succeeded|safe to retry/iu);
});

test('staged, conflicted and withheld entries require inspection even if HEAD matches', () => {
  for (const field of ['stagedEntries', 'conflicts', 'hiddenEntries'] as const) {
    assert.match(describeCommitObservation(candidate, { ...status, [field]: 1 }), /need inspection/u);
  }
});

test('missing or different HEAD never establishes whether the commit happened', () => {
  assert.match(describeCommitObservation(undefined, status), /cannot be compared/u);
  assert.match(describeCommitObservation(candidate, { ...status, head: null }), /cannot be compared/u);
  assert.match(describeCommitObservation(candidate, { ...status, head: 'b'.repeat(40) }), /may have been created or superseded/u);
});
