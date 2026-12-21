import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PersonalAgentTaskLink } from '../src/ui/personal-agent-task-link';
import type { TaskState } from '../src/api';

function render(state: TaskState) {
  return renderToStaticMarkup(createElement(PersonalAgentTaskLink, {
    task: { id: 'task-1', objective: 'Review release notes', state }, onOpenTask() {}
  }));
}

test('a report awaiting review has a named native button for the review handoff', () => {
  const html = render('verifying');
  assert.match(html, /<button[^>]*aria-label="Review report: Review release notes"/u);
  assert.match(html, />Review report<\/button>/u);
});

test('other task states open the saved task without implying a pending review', () => {
  for (const state of ['queued', 'paused', 'running', 'waiting', 'completed', 'failed', 'blocked', 'cancelled', 'recovering'] as const) {
    assert.match(render(state), /<button[^>]*aria-label="Open task: Review release notes"/u);
  }
});
