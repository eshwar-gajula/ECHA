import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { taskResponseSchema, generateGatewayOpenApi } from '../src/task-contracts.js';
import { followUpEligibilitySchema, followUpInputSchema, followUpKeySchema } from '../src/task-follow-up-contracts.js';

test('follow-up contracts enforce bounded instructions and keys', () => {
  for (const value of ['', '  ', 'a\u0000b', 'x'.repeat(4001)]) assert.equal(Value.Check(followUpInputSchema, { instruction: value }), false);
  assert.equal(Value.Check(followUpInputSchema, { instruction: 'Continue', extra: true }), false);
  assert.equal(Value.Check(followUpInputSchema, { instruction: 'Continue\ncarefully' }), true);
  for (const key of ['', 'bad key', 'x'.repeat(129)]) assert.equal(Value.Check(followUpKeySchema, key), false);
  assert.equal(Value.Check(followUpKeySchema, 'follow-up:1'), true);
});

test('follow-up eligibility reports scoped reasons and matches creation checks', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const app = createApi(store, token), headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const project = store.createProject('Eligibility'), other = store.createProject('Other');
    const task = store.createTask(project.id, 'Review workspace');
    const url = `/v1/projects/${project.id}/tasks/${task.id}/follow-up-eligibility`;
    const check = async () => {
      const response = await app.request(url, { headers });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const result: unknown = await response.json();
      assert.ok(Value.Check(followUpEligibilitySchema, result));
      return result;
    };
    assert.equal((await app.request(url)).status, 401);
    assert.equal((await app.request(url.replace(project.id, other.id), { headers })).status, 404);
    assert.deepEqual(await check(), { eligible: false, reason: 'task-state' });
    const running = store.transitionTask(project.id, task.id, 0, 'running');
    store.setTaskWorkspaceIdentity(project.id, task.id, { path: process.cwd(), device: '1', inode: '2' });
    const patch = store.createPatchProposal(project.id, task.id, 'file.ts', 'old', 'new', new Date(Date.now() + 60_000).toISOString());
    store.transitionTask(project.id, task.id, running.revision, 'verifying');
    assert.deepEqual(await check(), { eligible: false, reason: 'unresolved-patches' });
    store.rejectPatchProposal(project.id, patch.id);
    assert.deepEqual(await check(), { eligible: true, reason: null });
    const child = store.createTaskFollowUp(project.id, task.id, 'Reconsider the change', 'eligibility-test');
    assert.ok(child.id);
    assert.deepEqual(await check(), { eligible: false, reason: 'superseded' });
    assert.throws(() => store.createTaskFollowUp(project.id, task.id, 'Another change', 'other-key'), /TASK_FOLLOW_UP_UNAVAILABLE/u);
    const uncertain = store.createTask(project.id, 'Check an uncertain effect');
    store.transitionTask(project.id, uncertain.id, 0, 'blocked');
    store.claimToolEffect(project.id, uncertain.id, 'terminal.exec', 'a'.repeat(64), 'uncertain');
    assert.deepEqual(store.taskFollowUpEligibility(project.id, uncertain.id), { eligible: false, reason: 'unresolved-effects' });
    const agent = store.createPersonalAgent(project.id, { name: 'Watcher', goal: 'Review failures' });
    const managed = store.createPersonalAgentTask(project.id, agent.id, 'Review failures', 'eligibility-managed');
    assert.deepEqual(store.taskFollowUpEligibility(project.id, managed.id), { eligible: false, reason: 'managed-task' });
    assert.ok(generateGatewayOpenApi().paths['/v1/projects/{projectId}/tasks/{taskId}/follow-up-eligibility']?.get);
  } finally { app.dispose(); store.close(); }
});

test('authenticated follow-up publishes a scoped task and supports idempotent replay', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const app = createApi(store, token);
  try {
    const project = store.createProject('Parent'), other = store.createProject('Other');
    const parent = store.createTask(project.id, 'Original');
    store.transitionTask(project.id, parent.id, parent.revision, 'cancelled');
    const url = `/v1/projects/${project.id}/tasks/${parent.id}/follow-ups`;
    const headers = { authorization: `Bearer ${token}`, 'idempotency-key': 'follow-up:1', 'content-type': 'application/json' };
    const post = (path: string, instruction: string) => app.request(path, { method: 'POST', headers, body: JSON.stringify({ instruction }) });
    assert.equal((await app.request(url, { method: 'POST' })).status, 401);
    assert.equal((await post(url.replace(project.id, other.id), 'Continue')).status, 404);
    assert.equal((await post(url, 'bad\u0000instruction')).status, 400);
    const created = await post(url, 'Continue'); assert.equal(created.status, 201);
    const task = await created.json() as { id: string; projectId: string; state: string };
    assert.ok(Value.Check(taskResponseSchema, task)); assert.equal(task.projectId, project.id); assert.equal(task.state, 'queued');
    const replay = await post(url, 'Continue'); assert.equal(replay.status, 201);
    assert.equal((await replay.json() as { id: string }).id, task.id);
    assert.equal((await post(url, 'Different')).status, 409);
    const contract = generateGatewayOpenApi().paths['/v1/projects/{projectId}/tasks/{taskId}/follow-ups']!.post;
    assert.equal(contract.responses[201].content['application/json'].schema, taskResponseSchema);
  } finally { app.dispose(); store.close(); }
});
