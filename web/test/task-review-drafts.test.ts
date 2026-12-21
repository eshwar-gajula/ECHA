import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clearSubmittedTaskReview, taskReviewDraftKey, updateTaskReviewDraft } from '../src/ui/task-review-drafts';

test('review drafts are isolated across tasks and projects', () => {
  const first = taskReviewDraftKey('project-a', 'task-1');
  const second = taskReviewDraftKey('project-a', 'task-2');
  const otherProject = taskReviewDraftKey('project-b', 'task-1');
  let drafts = updateTaskReviewDraft({}, first, 'First review');
  drafts = updateTaskReviewDraft(drafts, second, 'Second review');
  drafts = updateTaskReviewDraft(drafts, otherProject, 'Other project');
  assert.equal(drafts[first], 'First review');
  assert.equal(drafts[second], 'Second review');
  assert.equal(drafts[otherProject], 'Other project');
  const cleared = clearSubmittedTaskReview(drafts, first, 'First review');
  assert.equal(cleared[first], undefined);
  assert.equal(cleared[second], 'Second review');
  assert.equal(cleared[otherProject], 'Other project');
  assert.equal(drafts[first], 'First review');
});

test('late submission cannot clear a changed draft or a different task', () => {
  const key = taskReviewDraftKey('project', 'task');
  const drafts = updateTaskReviewDraft({}, key, 'New edit');
  assert.equal(clearSubmittedTaskReview(drafts, key, 'Old edit'), drafts);
  assert.equal(clearSubmittedTaskReview(drafts, taskReviewDraftKey('project', 'other'), 'New edit'), drafts);
  assert.deepEqual(updateTaskReviewDraft(drafts, key, ''), {});
});

test('composite keys do not collide when identifiers contain separators', () => {
  assert.notEqual(taskReviewDraftKey('a:b', 'c'), taskReviewDraftKey('a', 'b:c'));
});
