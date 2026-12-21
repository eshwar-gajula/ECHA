import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';

test('authenticated plan response reports durable dependency readiness without leaking another project', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-plan-api-'));
  const store = new Store(join(directory, 'echa.db'));
  const first = store.createProject('First');
  const second = store.createProject('Second');
  const task = store.createTask(first.id, 'Execute a plan');
  const token = 'plan-readiness-api-token-at-least-32';
  const app = createApi(store, token);
  const url = `/v1/projects/${first.id}/tasks/${task.id}/plan`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const steps = [
      { id: 'first', objective: 'First', acceptance: 'Verified', dependsOn: [] },
      { id: 'second', objective: 'Second', acceptance: 'Verified', dependsOn: ['first'] }
    ];
    assert.equal((await app.request(url)).status, 401);
    assert.deepEqual(await (await app.request(url, { headers })).json(), { plan: null, readiness: null });
    assert.equal((await app.request(`/v1/projects/${second.id}/tasks/${task.id}/plan`, { headers })).status, 404);
    const saved = await app.request(url, { method: 'PUT', headers, body: JSON.stringify({ revision: 0, steps }) });
    assert.equal(saved.status, 200);
    assert.deepEqual((await saved.json()).readiness, { first: 'ready', second: 'waiting' });
    store.transitionTask(first.id, task.id, task.revision, 'running');
    const claim = store.claimTaskPlanStep(first.id, task.id, 1, 'first');
    assert.deepEqual((await (await app.request(url, { headers })).json()).readiness,
      { first: 'running', second: 'waiting' });
    store.finishTaskPlanStep(first.id, task.id, claim, 'completed');
    assert.deepEqual((await (await app.request(url, { headers })).json()).readiness,
      { first: 'completed', second: 'ready' });
  } finally {
    app.dispose(); store.close(); rmSync(directory, { recursive: true, force: true });
  }
});

test('authenticated replan requires explicit valid reuse and preserves reported progress only when opted in', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Replan API');
  const other = store.createProject('Other');
  const task = store.createTask(project.id, 'Replan');
  const token = 'replan-api-token-at-least-32-characters';
  const app = createApi(store, token);
  const url = `/v1/projects/${project.id}/tasks/${task.id}/plan`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const first = { id: 'first', objective: 'Inspect', acceptance: 'Reported', dependsOn: [] as string[] };
  const second = { id: 'second', objective: 'Build', acceptance: 'Reported', dependsOn: ['first'] };
  try {
    assert.equal((await app.request(url, { method: 'PUT', body: JSON.stringify({ revision: 0, steps: [first] }) })).status, 401);
    assert.equal((await app.request(`/v1/projects/${other.id}/tasks/${task.id}/plan`, { method: 'PUT', headers,
      body: JSON.stringify({ revision: 0, steps: [first] }) })).status, 404);
    assert.equal((await app.request(url, { method: 'PUT', headers,
      body: JSON.stringify({ revision: 0, steps: [first, second] }) })).status, 200);
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const claim = store.claimTaskPlanStep(project.id, task.id, 1, 'first');
    store.finishTaskPlanStep(project.id, task.id, claim, 'completed');
    const running = store.getTask(project.id, task.id)!;
    store.transitionTask(project.id, task.id, running.revision, 'blocked', 'Retry remaining work');
    const invalid = await app.request(url, { method: 'PUT', headers,
      body: JSON.stringify({ revision: 1, steps: [{ ...first, acceptance: 'Changed' }, second], reuseCompletedStepIds: ['first'] }) });
    assert.equal(invalid.status, 400);
    assert.deepEqual(await invalid.json(), { error: 'INVALID_PLAN_STEP_REUSE' });
    const saved = await app.request(url, { method: 'PUT', headers,
      body: JSON.stringify({ revision: 1, steps: [first, second], reuseCompletedStepIds: ['first'] }) });
    assert.equal(saved.status, 200);
    assert.deepEqual((await saved.json()).readiness, { first: 'completed', second: 'ready' });
  } finally { app.dispose(); store.close(); }
});
