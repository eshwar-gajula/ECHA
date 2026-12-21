import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TasksWorkspace } from '../src/ui/tasks-workspace';
import type { ReviewRecoveryStatus } from '../src/use-task-review-recovery';

function render(status: ReviewRecoveryStatus) {
  return renderToStaticMarkup(createElement(TasksWorkspace, { tasks: [], reviewRecoveryStatus: status,
    onCreateTask: async () => true, onCancelTask: () => {}, onVerifyTask: async () => true }));
}

test('recovery controls disclose tab scope and provide explicit opt-in and clear actions', () => {
  assert.match(render('off'), /Enable recovery/u);
  assert.match(render('off'), /Disconnecting clears them/u);
  assert.doesNotMatch(render('off'), /Turn off and clear saved drafts/u);
  assert.match(render('on'), /Turn off and clear saved drafts/u);
  assert.match(render('unreadable'), /Clear unreadable saved drafts/u);
  assert.match(render('unreadable'), /role="alert"/u);
  assert.match(render('save-error'), /Retry saving/u);
});
