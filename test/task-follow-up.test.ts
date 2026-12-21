import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';

test('follow-ups preserve exact parent context, project isolation and idempotency without running work', async () => {
  const store = new Store(':memory:');
  const token = randomBytes(32).toString('hex');
  const app = createApi(store, token);
  try {
    const project = store.createProject('Follow-up'), other = store.createProject('Other');
    const task = store.createTask(project.id, 'Inspect source');
    const url = `/v1/projects/${project.id}/tasks/${task.id}/follow-ups`;
    const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json', 'idempotency-key': 'follow-up-1' };
    const request = (path: string, instruction = 'Fix the reported issue') => app.request(path, { method: 'POST', headers, body: JSON.stringify({ instruction }) });
    assert.equal((await app.request(url, { method: 'POST' })).status, 401);
    assert.equal((await request(url)).status, 409, 'active work cannot be forked through follow-up');
    const running = store.transitionTask(project.id, task.id, task.revision, 'running');
    store.transitionTask(project.id, task.id, running.revision, 'blocked', 'Build needs a correction.');
    assert.equal((await request(url.replace(project.id, other.id))).status, 404);
    const created = await request(url);
    assert.equal(created.status, 201);
    const child = await created.json() as { id: string; state: string };
    assert.equal(child.state, 'queued');
    assert.deepEqual(store.taskFollowUpContext(project.id, child.id), { parentTaskId: task.id, objective: 'Inspect source', state: 'blocked', evidence: 'Build needs a correction.' });
    assert.equal((await (await request(url)).json() as { id: string }).id, child.id);
    assert.equal((await request(url, 'Different instruction')).status, 409);
    assert.equal((await request(url, '   ')).status, 400);
  } finally { app.dispose(); store.close(); }
});

test('a workspace verification can be superseded only after proposals are resolved', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const app = createApi(store, token);
  try {
    const project = store.createProject('Rework'), task = store.createTask(project.id, 'Update source');
    const running = store.transitionTask(project.id, task.id, 0, 'running');
    store.setTaskWorkspaceIdentity(project.id, task.id, { path: process.cwd(), device: '1', inode: '2' });
    const patch = store.createPatchProposal(project.id, task.id, 'file.ts', 'old', 'new', new Date(Date.now() + 60_000).toISOString());
    store.transitionTask(project.id, task.id, running.revision, 'verifying', 'Original evidence');
    const url = `/v1/projects/${project.id}/tasks/${task.id}/follow-ups`;
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': 'workspace-rework' };
    const request = (key = 'workspace-rework') => app.request(url, { method: 'POST', headers: { ...headers, 'idempotency-key': key },
      body: JSON.stringify({ instruction: 'Reconsider the rejected change' }) });
    const blocked = await request();
    assert.equal(blocked.status, 409);
    assert.deepEqual(await blocked.json(), { error: 'TASK_FOLLOW_UP_UNRESOLVED_PATCHES' });
    store.rejectPatchProposal(project.id, patch.id);
    const created = await request();
    assert.equal(created.status, 201);
    const child = await created.json() as { id: string; state: string };
    assert.equal(child.state, 'queued');
    assert.equal(store.getTask(project.id, task.id)?.state, 'blocked');
    assert.match(store.getTask(project.id, task.id)?.evidence ?? '', /Original evidence/u);
    assert.equal(store.taskFollowUpContext(project.id, child.id)?.parentTaskId, task.id);
    assert.equal((await (await request()).json() as { id: string }).id, child.id);
    assert.equal((await request('other-key')).status, 409, 'superseded work cannot be forked again');
  } finally { app.dispose(); store.close(); }
});
