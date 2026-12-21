import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApi, type Task, type TaskPlanResponse } from '../src/api';
import { hasValidPlanCheck, TaskPlanPanel } from '../src/ui/task-plan';

const task: Task = {
  id: 'task-1', projectId: 'project-1', objective: 'Review work', state: 'queued', revision: 1,
  evidence: null, createdAt: '2026-12-18T12:00:00Z', updatedAt: '2026-12-18T12:00:00Z'
};
const response: TaskPlanResponse = {
  plan: { revision: 2, createdAt: task.createdAt, steps: [
    { id: 'inspect', objective: 'Inspect', acceptance: 'Review source', dependsOn: [], milestone: true },
    { id: 'finish', objective: 'Finish', acceptance: 'Check result', dependsOn: ['inspect'] }
  ] },
  readiness: { inspect: 'completed', finish: 'ready' },
  milestones: [{ stepId: 'inspect', state: 'completed', reusedFromRevision: 1,
    evidence: { reportSha256: 'a'.repeat(64), checkedFileClaims: 2 } }]
};

test('file acceptance checks require a relative path and a complete SHA-256', () => {
  const check = { kind: 'workspace-file-sha256' as const, path: 'src/main.ts', sha256: 'a'.repeat(64) };
  assert.equal(hasValidPlanCheck(check), true);
  for (const path of ['', '/src/main.ts', '../main.ts', 'src//main.ts', 'src/./main.ts', 'C:\\main.ts', 'src/\u0000main.ts']) {
    assert.equal(hasValidPlanCheck({ ...check, path }), false, path);
  }
  assert.equal(hasValidPlanCheck({ ...check, sha256: 'a'.repeat(63) }), false);
  assert.equal(hasValidPlanCheck({ ...check, sha256: 'g'.repeat(64) }), false);
  assert.equal(hasValidPlanCheck({ kind: 'tool-succeeded', toolId: 'browser.readPage' }), true);
});

test('task plan saves file evidence and browser tool checks without changing their shape', async () => {
  const original = globalThis.fetch;
  let body: unknown;
  globalThis.fetch = async (_input, init) => { body = JSON.parse(String(init?.body)); return Response.json(response); };
  try {
    const steps = [
      { ...response.plan!.steps[0]!, acceptanceCheck: { kind: 'workspace-file-sha256' as const, path: 'src/main.ts', sha256: 'a'.repeat(64) } },
      { ...response.plan!.steps[1]!, acceptanceCheck: { kind: 'tool-succeeded' as const, toolId: 'browser.readPage' as const } }
    ];
    await createApi('fixture-token').saveTaskPlan(task.projectId, task.id, 2, steps, []);
    assert.deepEqual((body as { steps: unknown }).steps, steps);
  } finally { globalThis.fetch = original; }
});

test('task plan API preserves milestone designation and revision-scoped evidence', async () => {
  const original = globalThis.fetch;
  const requests: RequestInit[] = [];
  globalThis.fetch = async (_input, init) => { requests.push(init ?? {}); return Response.json(response); };
  try {
    const client = createApi('fixture-token');
    assert.deepEqual(await client.taskPlan(task.projectId, task.id), response);
    assert.deepEqual(await client.saveTaskPlan(task.projectId, task.id, 2, response.plan!.steps, ['inspect']), response);
    const saved = JSON.parse(String(requests[1]?.body));
    assert.equal(saved.revision, 2);
    assert.equal(saved.steps[0].milestone, true);
    assert.deepEqual(saved.reuseCompletedStepIds, ['inspect']);
  } finally { globalThis.fetch = original; }
});

test('task plan exposes an accessible disclosure and edit entry point before opening', () => {
  const cache = new QueryClient();
  cache.setQueryData(['task-plan', task.projectId, task.id], response);
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: cache,
    children: createElement(TaskPlanPanel, { client: createApi('fixture-token'), projectId: task.projectId, task }) }));
  assert.match(html, /<details[^>]*class="task-plan"/u);
  assert.match(html, /<summary>Task plan<\/summary>/u);
  assert.doesNotMatch(html, /Report fingerprint|Edit task plan/u, 'the panel defers its controls until the disclosure is opened');
  cache.clear();
});
