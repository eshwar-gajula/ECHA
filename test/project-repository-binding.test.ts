import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { generateGatewayOpenApi, runTaskFields } from '../src/task-contracts.js';
import { Value } from 'typebox/value';
import { projectRepositoryBindingResponseSchema, projectRepositoryBindingUpdateSchema } from '../src/project-repository-binding.js';
import { getProjectRepositoryBinding, resolveProjectRepositoryBinding, setProjectRepositoryBinding } from '../src/project-repository-binding.js';
import { exportProjectWorkspace, workspaceExportResponseSchema } from '../src/project-workspace-export.js';
import { Value } from 'typebox/value';
import { Store } from '../src/storage.js';
import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';

test('published repository binding contract matches the validated request and response', () => {
  const document = generateGatewayOpenApi();
  const route = document.paths['/v1/projects/{projectId}/repository-binding'];
  assert.ok(route?.get); assert.ok(route?.put);
  const update = route.put.requestBody as { content: { 'application/json': { schema: unknown } } };
  assert.deepEqual(update.content['application/json'].schema, projectRepositoryBindingUpdateSchema);
  const response = route.get.responses[200] as { content: { 'application/json': { schema: unknown } } };
  assert.deepEqual(response.content['application/json'].schema, projectRepositoryBindingResponseSchema);
  assert.equal(Value.Check(runTaskFields.useProjectRepository, true), true);
  assert.equal(Value.Check(runTaskFields.useProjectRepository, false), false);
});

test('schema 67 migrates existing projects without changing their data', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-repository-migration-'));
  const path = join(directory, 'store.db');
  let store = new Store(path);
  try {
    const project = store.createProject('Existing');
    store.db.exec('DROP TABLE project_repository_bindings; ALTER TABLE patch_proposals DROP COLUMN created_identity; ALTER TABLE patch_proposals DROP COLUMN operation; PRAGMA user_version=67');
    store.close(); store = new Store(path);
    assert.equal(store.getProject(project.id)?.name, 'Existing');
    assert.deepEqual(getProjectRepositoryBinding(store.db, project.id), { configured: false, name: null, revision: 0, updatedAt: null });
    assert.equal(Number(store.db.prepare('PRAGMA user_version').get()?.user_version), DATABASE_SCHEMA_VERSION);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('repository binding validates real Git roots, isolates projects and survives restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-project-repository-'));
  const root = join(directory, 'allowed'), repo = join(root, 'repo'), outside = join(directory, 'outside');
  mkdirSync(repo, { recursive: true }); mkdirSync(outside);
  for (const path of [repo, outside]) execFileSync('git', ['init', '--quiet', path], { stdio: 'ignore' });
  const dbPath = join(directory, 'store.db');
  let store = new Store(dbPath);
  const signal = new AbortController().signal;
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    assert.deepEqual(getProjectRepositoryBinding(store.db, a.id), { configured: false, name: null, revision: 0, updatedAt: null });
    await assert.rejects(setProjectRepositoryBinding(store.db, a.id, { workspaceRoot: outside, revision: 0 }, root, signal), /WORKSPACE_NOT_AUTHORIZED/u);
    await assert.rejects(setProjectRepositoryBinding(store.db, a.id, { workspaceRoot: root, revision: 0 }, root, signal), /REPOSITORY_UNAVAILABLE/u);
    await assert.rejects(setProjectRepositoryBinding(store.db, a.id, { workspaceRoot: 'relative', revision: 0 }, root, signal), /INVALID_REPOSITORY_BINDING/u);
    const cancelled = AbortSignal.abort(new Error('cancelled'));
    await assert.rejects(setProjectRepositoryBinding(store.db, a.id, { workspaceRoot: repo, revision: 0 }, root, cancelled), /cancelled/u);
    const bound = await setProjectRepositoryBinding(store.db, a.id, { workspaceRoot: repo, revision: 0 }, root, signal);
    assert.equal(bound?.name, 'repo'); assert.equal(bound?.revision, 1);
    assert.equal(JSON.stringify(bound).includes(directory), false);
    const snapshot = exportProjectWorkspace(store, a.id, { sections: ['settings'] });
    assert.equal(Value.Check(workspaceExportResponseSchema, snapshot), true);
    assert.deepEqual(snapshot?.settings?.repository, { configured: true, name: 'repo', revision: 1 });
    assert.equal(JSON.stringify(snapshot).includes(directory), false);
    assert.equal(await setProjectRepositoryBinding(store.db, a.id, { workspaceRoot: null, revision: 0 }, root, signal), null);
    store.close(); store = new Store(dbPath);
    assert.equal(getProjectRepositoryBinding(store.db, b.id).configured, false);
    assert.equal((await resolveProjectRepositoryBinding(store.db, a.id, root, signal))?.path, realpathSync.native(repo));
    assert.equal(await resolveProjectRepositoryBinding(store.db, b.id, root, signal), undefined);
    await assert.rejects(resolveProjectRepositoryBinding(store.db, a.id, outside, signal), /WORKSPACE_NOT_AUTHORIZED/u);
    renameSync(repo, join(root, 'moved')); mkdirSync(repo);
    await assert.rejects(resolveProjectRepositoryBinding(store.db, a.id, root, signal), /WORKSPACE_ROOT_CHANGED/u);
    const cleared = await setProjectRepositoryBinding(store.db, a.id, { workspaceRoot: null, revision: 1 }, root, signal);
    assert.equal(cleared?.revision, 2); assert.equal(cleared?.configured, false);
    assert.equal(store.events(a.id).filter(event => event.type === 'project.repository-binding-updated').length, 2);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('task execution explicitly selects the bound repository and persists its authorized identity', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-repository-run-'));
  const repo = join(directory, 'repo'); mkdirSync(repo); execFileSync('git', ['init', '--quiet', repo], { stdio: 'ignore' });
  const previous = process.env.ECHA_WORKSPACE_ROOT; process.env.ECHA_WORKSPACE_ROOT = directory;
  const store = new Store(':memory:');
  const a = store.createProject('A'), b = store.createProject('B');
  const task = store.createTask(a.id, 'Review repository');
  let observedWorkspace: string | undefined;
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
      const running = store.getTask(a.id, task.id);
      if (running?.state === 'running') observedWorkspace = store.getTaskWorkspaceIdentity(a.id, task.id)?.path;
      return Response.json({ choices: [{ message: { content: 'Workspace reviewed.' } }] });
    }) as typeof fetch);
  const token = 'repository-run-token-00000000000000';
  const app = createApi(store, token, registry, undefined, new Harness(store, registry, directory));
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const run = (projectId: string, body: unknown) => app.request(`/v1/projects/${projectId}/tasks/run-next`, { method: 'POST', headers, body: JSON.stringify(body) });
  try {
    await setProjectRepositoryBinding(store.db, a.id, { workspaceRoot: repo, revision: 0 }, directory, new AbortController().signal);
    assert.equal((await run(a.id, { taskId: task.id, useProjectRepository: true, workspaceRoot: repo })).status, 400);
    assert.equal((await run(b.id, { taskId: task.id, useProjectRepository: true })).status, 409);
    const result = await run(a.id, { taskId: task.id, useProjectRepository: true, privacy: 'local-only' });
    assert.equal(result.status, 200);
    assert.equal(observedWorkspace, realpathSync.native(repo));
    assert.ok(store.events(a.id).some(event => event.type === 'task.execution-bound' && (event.payload as { taskId?: string }).taskId === task.id));
    assert.notEqual(store.getTask(a.id, task.id)?.state, 'queued');
    assert.equal(store.getTaskWorkspaceIdentity(b.id, task.id), undefined);
  } finally { app.dispose(); store.close(); if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous; rmSync(directory, { recursive: true, force: true }); }
});

test('authenticated repository binding API rejects invalid scope and exposes no absolute paths', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-repository-api-'));
  const repo = join(directory, 'repo'); mkdirSync(repo); execFileSync('git', ['init', '--quiet', repo], { stdio: 'ignore' });
  const previous = process.env.ECHA_WORKSPACE_ROOT; process.env.ECHA_WORKSPACE_ROOT = directory;
  const store = new Store(':memory:'), token = 'repository-test-token-000000000000';
  const app = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const request = (url: string, body?: unknown) => app.request(url, { headers, ...(body === undefined ? {} : { method: 'PUT', body: JSON.stringify(body) }) });
  try {
    const project = store.createProject('A'), other = store.createProject('B');
    const url = `/v1/projects/${project.id}/repository-binding`;
    assert.equal((await app.request(url)).status, 401);
    assert.equal((await request('/v1/projects/missing/repository-binding')).status, 404);
    assert.equal((await request(url, { workspaceRoot: repo, revision: 0, extra: true })).status, 400);
    const result = await request(url, { workspaceRoot: repo, revision: 0 });
    assert.equal(result.status, 200); assert.equal(result.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await result.json().then(value => ({ ...value, updatedAt: null })), { configured: true, name: 'repo', revision: 1, updatedAt: null });
    assert.equal((await request(url, { workspaceRoot: null, revision: 0 })).status, 409);
    assert.equal((await (await request(`/v1/projects/${other.id}/repository-binding`)).json()).configured, false);
  } finally { app.dispose(); store.close(); if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous; rmSync(directory, { recursive: true, force: true }); }
});
