import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApi } from '../src/api';
import { ActivityCenter } from '../src/ui/activity-center';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('Inbox renders open, answered, and dismissed agent questions with accessible controls and escaped text', () => {
  const markup = renderToStaticMarkup(createElement(ActivityCenter, {
    view: 'inbox', events: [], tasks: [
      { id: 'task-1', title: 'Choose a branch', state: 'waiting', updatedAt: '2026-12-14T08:00:00.000Z' },
      { id: 'task-2', title: 'Update package', state: 'queued', updatedAt: '2026-12-14T08:10:00.000Z' },
      { id: 'task-3', title: 'Publish', state: 'blocked', updatedAt: '2026-12-14T08:20:00.000Z' }
    ],
    inboxItems: [
      { id: 'question:open-1', kind: 'agent-question', taskId: 'task-1', title: 'ECHA needs your input',
        question: 'Which release branch should I use? <script>alert(1)</script>', state: 'open', revision: 2,
        createdAt: '2026-12-14T08:00:00.000Z', updatedAt: '2026-12-14T08:00:00.000Z' },
      { id: 'question:answered-1', kind: 'agent-question', taskId: 'task-2', title: 'ECHA needs your input',
        question: 'Which package should I update?', answer: 'Update the stable package only.', state: 'answered', revision: 3,
        createdAt: '2026-12-14T08:05:00.000Z', updatedAt: '2026-12-14T08:10:00.000Z',
        answeredAt: '2026-12-14T08:10:00.000Z' },
      { id: 'question:dismissed-1', kind: 'agent-question', taskId: 'task-3', title: 'ECHA needs your input',
        question: 'Should I publish this?', state: 'dismissed', revision: 4,
        createdAt: '2026-12-14T08:15:00.000Z', updatedAt: '2026-12-14T08:20:00.000Z' }
    ],
    onAnswerQuestion: async () => true,
    onDismissQuestion: async () => true,
    onContinueTask: async () => true,
    onTaskSelect: () => {}
  }));

  assert.match(markup, /Needs your answer/);
  assert.match(markup, /<strong>1<\/strong> question needs your answer/);
  assert.match(markup, /Which release branch should I use\? &lt;script&gt;alert\(1\)&lt;\/script&gt;/,
    'agent text is rendered as text, never interpreted as markup');
  assert.match(markup, /<label for="inbox-question-answer-question-open-1">Your answer<\/label>/);
  assert.match(markup, /maxLength="4000"/);
  assert.match(markup, /Save answer/);
  assert.match(markup, /Dismiss question/);
  assert.match(markup, /<strong>Your answer<\/strong><p>Update the stable package only\.<\/p>/);
  assert.match(markup, /Answered/);
  assert.match(markup, /Continue task/);
  assert.match(markup, /Dismissed/);
  assert.match(markup, /This question was dismissed/);
  assert.equal((markup.match(/data-task-id="task-/gu) ?? []).length, 3, 'each question remains linked to its exact task');
});

test('agent question answer and dismiss API calls use encoded scoped routes and revision guards', async () => {
  const requests: Array<{ path: string; method: string; authorization: string | null; idempotencyKey: string | null; body: unknown }> = [];
  const task = { id: 'task / one', projectId: 'project / one', objective: 'Compare the packages', state: 'queued' as const,
    revision: 7, evidence: null, createdAt: '2026-12-14T08:00:00.000Z', updatedAt: '2026-12-14T08:20:00.000Z' };
  globalThis.fetch = (async (input, init) => {
    const path = new URL(String(input), 'http://localhost').pathname;
    requests.push({
      path,
      method: init?.method ?? 'GET',
      authorization: new Headers(init?.headers).get('authorization'),
      idempotencyKey: new Headers(init?.headers).get('idempotency-key'),
      body: init?.body ? JSON.parse(String(init.body)) as unknown : null
    });
    const dismissed = path.endsWith('/dismiss');
    const question = { id: 'question / one', kind: 'agent-question', taskId: task.id, title: 'ECHA needs your input',
      question: 'Which package?', state: dismissed ? 'dismissed' : 'answered', revision: 2,
      createdAt: task.createdAt, updatedAt: task.updatedAt,
      ...(!dismissed ? { answer: 'Stable only.', answeredAt: task.updatedAt } : {}) };
    return Response.json({ question, task, replayed: false });
  }) as typeof fetch;

  const client = createApi('inbox-question-client-token');
  const answerResult = await client.answerTaskQuestion('project / one', 'task / one', 'question / one', 'Stable only.', 1, 'retryable-answer-key');
  assert.equal(answerResult.question.state, 'answered');
  assert.equal(answerResult.task.state, 'queued');
  assert.equal(requests[0]?.idempotencyKey, 'retryable-answer-key');
  assert.deepEqual(requests[0], {
    path: '/v1/projects/project%20%2F%20one/tasks/task%20%2F%20one/questions/question%20%2F%20one/answer',
    method: 'POST', authorization: 'Bearer inbox-question-client-token', idempotencyKey: requests[0]?.idempotencyKey,
    body: { answer: 'Stable only.', revision: 1 }
  });

  const dismissResult = await client.dismissTaskQuestion('project / one', 'task / one', 'question / one', 2);
  assert.equal(dismissResult.question.state, 'dismissed');
  assert.deepEqual(requests[1], {
    path: '/v1/projects/project%20%2F%20one/tasks/task%20%2F%20one/questions/question%20%2F%20one/dismiss',
    method: 'POST', authorization: 'Bearer inbox-question-client-token', idempotencyKey: null,
    body: { revision: 2 }
  });
});
