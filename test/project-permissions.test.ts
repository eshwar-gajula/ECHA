import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/storage.js';
import { assertProjectCapability, getProjectPermissions, setProjectPermissions } from '../src/project-permissions.js';
import { ToolRegistry } from '../src/tools.js';
import { createApi } from '../src/api.js';

test('permissions default to existing approvals, persist across restart and isolate projects', () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-project-permissions-'));
  const path = join(dir, 'store.db');
  let store = new Store(path);
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    assert.deepEqual(getProjectPermissions(store.db, a.id), { workspaceWrites: 'approval-required', terminal: 'enabled', revision: 0, updatedAt: null });
    const update = { workspaceWrites: 'disabled', terminal: 'disabled', revision: 0 };
    assert.equal(setProjectPermissions(store.db, a.id, update)?.revision, 1);
    assert.equal(setProjectPermissions(store.db, a.id, update), null);
    assert.equal(store.events(a.id).filter(event => event.type === 'project.permissions-updated').length, 1);
    assert.throws(() => setProjectPermissions(store.db, a.id, { ...update, extra: true }), /INVALID_PROJECT_PERMISSIONS/u);
    assert.throws(() => assertProjectCapability(store.db, a.id, 'workspace.write'), /PROJECT_PERMISSION_DENIED/u);
    assert.throws(() => assertProjectCapability(store.db, a.id, 'terminal'), /PROJECT_PERMISSION_DENIED/u);
    assert.doesNotThrow(() => assertProjectCapability(store.db, b.id, 'workspace.write'));
    store.close(); store = new Store(path);
    assert.equal(getProjectPermissions(store.db, a.id)?.terminal, 'disabled');
    assert.equal(getProjectPermissions(store.db, b.id)?.revision, 0);
    assert.equal(getProjectPermissions(store.db, 'missing'), undefined);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('shared tool dispatch denies a disabled project even with a valid grant and approval', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Restricted');
    const task = store.createTask(project.id, 'Write file');
    store.transitionTask(project.id, task.id, task.revision, 'running');
    setProjectPermissions(store.db, project.id, { workspaceWrites: 'disabled', terminal: 'enabled', revision: 0 });
    const registry = new ToolRegistry(store);
    let ran = false;
    registry.register({ id: 'workspace.applyPatch', scope: 'workspace.write', sideEffect: true,
      validate: (value: unknown): value is string => typeof value === 'string', authorize: async () => true,
      run: async () => { ran = true; return {}; } });
    await assert.rejects(registry.invoke(project.id, task.id, 'workspace.applyPatch', 'input', 'unique',
      { projectId: project.id, scopes: ['workspace.write'], expiresAt: new Date(Date.now() + 60_000).toISOString() },
      new AbortController().signal), /PROJECT_PERMISSION_DENIED/u);
    assert.equal(ran, false);
    assert.equal(store.getToolEffect(task.id, 'unique'), undefined);
  } finally { store.close(); }
});

test('permission revocation during authorization prevents dispatch', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Race');
    const task = store.createTask(project.id, 'Write file');
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const registry = new ToolRegistry(store);
    let ran = false;
    registry.register({ id: 'workspace.applyPatch', scope: 'workspace.write', sideEffect: true, deferredDispatch: true,
      validate: (value: unknown): value is string => typeof value === 'string',
      authorize: async () => {
        setProjectPermissions(store.db, project.id, { workspaceWrites: 'disabled', terminal: 'enabled', revision: 0 });
        return true;
      },
      run: async (_input, _signal, markDispatched) => { markDispatched(); ran = true; return {}; } });
    await assert.rejects(registry.invoke(project.id, task.id, 'workspace.applyPatch', 'input', 'race',
      { projectId: project.id, scopes: ['workspace.write'], expiresAt: new Date(Date.now() + 60_000).toISOString() },
      new AbortController().signal), /PROJECT_PERMISSION_DENIED/u);
    assert.equal(ran, false);
  } finally { store.close(); }
});

test('authenticated terminal policy revokes active sessions and denies future input and commands', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-permissions-terminal-'));
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = root;
  const store = new Store(':memory:');
  const token = randomBytes(32).toString('hex');
  const app = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const request = (path: string, method = 'GET', body?: unknown) => app.request(path, { method, headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  try {
    execFileSync('git', ['init', '--quiet', root], { stdio: 'ignore', windowsHide: true });
    const project = store.createProject('Terminal');
    const base = `/v1/projects/${project.id}`;
    assert.equal((await app.request(`${base}/permissions`)).status, 401);
    const created = await request(`${base}/terminal/sessions`, 'POST', { command: 'git-object-check' });
    assert.equal(created.status, 201);
    const session = await created.json() as { id: string };
    const update = { workspaceWrites: 'approval-required', terminal: 'disabled', revision: 0 };
    assert.equal((await request(`${base}/permissions`, 'PUT', update)).status, 200);
    assert.equal((await request(`${base}/permissions`, 'PUT', update)).status, 409);
    const detail = await (await request(`${base}/terminal/sessions/${session.id}`)).json() as { state: string };
    assert.equal(detail.state, 'interrupted');
    assert.equal((await request(`${base}/terminal/sessions/${session.id}/input`, 'POST', { objectId: 'a'.repeat(40) })).status, 403);
    assert.equal((await request(`${base}/terminal/sessions`, 'POST', { command: 'git-object-check' })).status, 403);
    assert.equal((await request(`${base}/terminal/run`, 'POST', { command: 'node-version' })).status, 403);
    assert.equal((await request(`${base}/terminal/approvals`, 'POST', { command: 'git-log' })).status, 403);
  } finally {
    await app.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
