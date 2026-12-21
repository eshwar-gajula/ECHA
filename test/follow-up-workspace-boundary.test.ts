import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

test('follow-ups retain the exact parent workspace after its execution binding is released', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-follow-up-root-'));
  const first = join(root, 'first'), other = join(root, 'other');
  mkdirSync(first); mkdirSync(other);
  const previous = process.env.ECHA_WORKSPACE_ROOT, token = randomBytes(32).toString('hex');
  const store = new Store(':memory:'), registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request) => String(input).endsWith('/models')
      ? Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] })
      : Response.json({ choices: [{ message: { tool_calls: [{ id: 'done', type: 'function', function: {
        name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'Inspection completed.' }) } }] } }] })) as typeof fetch);
  const harness = new Harness(store, registry, root);
  const app = createApi(store, token, registry, undefined, harness);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    const project = store.createProject('Workspace inheritance'), parent = store.createTask(project.id, 'Inspect first');
    const running = store.transitionTask(project.id, parent.id, 0, 'running');
    const identity = (await captureWorkspaceDirectoryIdentity(first))!;
    store.setTaskWorkspaceIdentity(project.id, parent.id, identity);
    store.transitionTask(project.id, parent.id, running.revision, 'blocked', 'Needs rework');
    store.deleteTaskWorkspaceIdentity(project.id, parent.id);
    const child = store.createTaskFollowUp(project.id, parent.id, 'Continue inspection', 'followup-root');
    assert.equal(child.requiresInheritedWorkspace, true);
    assert.equal(store.listTasks(project.id).find(task => task.id === child.id)?.requiresInheritedWorkspace, true);
    assert.equal(JSON.stringify(child).includes(identity.path), false, 'the private workspace path is not exposed');
    assert.deepEqual(store.getTaskWorkspaceRequirement(project.id, child.id), { ...identity, inherited: true });
    const run = (workspaceRoot?: string) => app.request(`/v1/projects/${project.id}/tasks/run-next`, { method: 'POST', headers,
      body: JSON.stringify({ taskId: child.id, privacy: 'local-only', ...(workspaceRoot ? { workspaceRoot } : {}) }) });
    for (const response of [await run(), await run(other)]) {
      assert.equal(response.status, 409);
      assert.deepEqual(await response.json(), { error: 'TASK_FOLLOW_UP_WORKSPACE_REQUIRED' });
    }
    assert.equal(store.getTask(project.id, child.id)?.state, 'queued');
    assert.throws(() => store.claimTaskRunLease(project.id, child.id), /TASK_FOLLOW_UP_WORKSPACE_REQUIRED/u);
    assert.equal(store.claimNextTaskLease(project.id), undefined, 'automatic queue cannot bypass explicit workspace selection');
    await assert.rejects(harness.runNext(project.id, { privacy: 'local-only', taskId: child.id, workspaceRoot: other }, () => {}),
      /TASK_FOLLOW_UP_WORKSPACE_REQUIRED/u);
    renameSync(first, join(root, 'moved')); mkdirSync(first);
    assert.equal((await run(first)).status, 409, 'replacement at the same path has a different identity');
    rmSync(first, { recursive: true }); renameSync(join(root, 'moved'), first);
    const accepted = await run(first);
    assert.equal(accepted.status, 200);
    assert.equal((await accepted.json() as { state: string }).state, 'verifying');
    assert.deepEqual({ ...store.getTaskWorkspaceIdentity(project.id, child.id) }, identity);
    const current = store.getTask(project.id, child.id)!;
    store.transitionTask(project.id, child.id, current.revision, 'running');
    assert.throws(() => store.setTaskWorkspaceIdentity(project.id, child.id, { ...identity, path: other }), /TASK_WORKSPACE_IDENTITY_MISMATCH/u);
  } finally {
    app.dispose(); store.close(); registry.dispose();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true });
  }
});

test('migration fails closed for historical follow-ups whose workspace identity was already released', () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-followup-migration-')), database = join(root, 'state.sqlite');
  let store = new Store(database);
  try {
    const project = store.createProject('Legacy'), parent = store.createTask(project.id, 'Inspect workspace');
    const running = store.transitionTask(project.id, parent.id, 0, 'running');
    store.setTaskWorkspaceIdentity(project.id, parent.id, { path: root, device: '1', inode: '2' }, { engine: 'native', privacy: 'local-only' });
    store.transitionTask(project.id, parent.id, running.revision, 'blocked', 'Needs rework');
    const child = store.createTaskFollowUp(project.id, parent.id, 'Continue', 'legacy-child');
    store.deleteTaskWorkspaceIdentity(project.id, parent.id);
    store.db.exec('DROP TABLE task_workspace_requirements; PRAGMA user_version=83');
    store.close(); store = new Store(database);
    assert.equal(store.getTaskWorkspaceRequirement(project.id, child.id)?.inherited, true);
    assert.throws(() => store.claimTaskRunLease(project.id, child.id, { workspaceIdentity: { path: root, device: '1', inode: '2' } }),
      /TASK_FOLLOW_UP_WORKSPACE_REQUIRED/u);
    assert.equal(store.claimNextTaskLease(project.id), undefined);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
