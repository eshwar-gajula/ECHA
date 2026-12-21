import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { specialistAllowsTool } from '../src/specialists.js';
import { Store } from '../src/storage.js';
import { setProjectPermissions } from '../src/project-permissions.js';
import { ToolRegistry, registerWorkspaceIsolatedTestTool } from '../src/tools.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { validIsolatedTestPaths } from '../src/workspace-isolated-tests.js';

const addon = loadNativeWorkspaceAddon();

test('isolated agent test selection rejects ambiguous paths and limits', () => {
  for (const paths of [[], ['../a.test.js'], ['/a.test.js'], ['a.test.js', 'a.test.js'], ['a.js'],
    ['a.test.js', null], ['a.test.js;echo'], Array.from({ length: 17 }, (_, i) => `${i}.test.js`)]) {
    assert.equal(validIsolatedTestPaths(paths), false);
  }
  assert.equal(validIsolatedTestPaths(['src/a.test.ts', 'test/b.spec.js']), true);
});

test('selected agent tests produce partial evidence and the full run remains distinct', {
  skip: !addon || process.env.ECHA_TEST_DOCKER !== '1'
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-selected-agent-tests-')), store = new Store(':memory:');
  try {
    const source = 'import test from "node:test"; test("fixture", () => {});';
    writeFileSync(join(root, 'first.test.js'), source); writeFileSync(join(root, 'second.test.js'), source);
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const project = store.createProject('Selected tests'), task = store.createTask(project.id, 'Diagnose tests');
      store.transitionTask(project.id, task.id, task.revision, 'running');
      const registry = new ToolRegistry(store);
      registerWorkspaceIsolatedTestTool(registry, project.id, task.id, store, identity, { capability, addon: addon! });
      const grant = { projectId: project.id, scopes: ['workspace.test'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
      const invoke = (input: unknown, key: string) => registry.invoke(project.id, task.id, 'workspace.testSources', input, key, grant, new AbortController().signal);
      await assert.rejects(invoke({ paths: ['../first.test.js'] }, 'invalid'), /INVALID_TOOL_INPUT/u);
      const selected = await invoke({ paths: ['first.test.js'] }, 'selected') as { complete: boolean; success: boolean; scope: string; selectedPaths: string[] };
      assert.deepEqual([selected.success, selected.complete, selected.scope, selected.selectedPaths], [true, false, 'selected', ['first.test.js']]);
      const all = await invoke({}, 'all') as { complete: boolean; success: boolean; scope: string };
      assert.deepEqual([all.success, all.complete, all.scope], [true, true, 'all']);
      assert.deepEqual(store.workspaceEvidence(project.id, task.id).map(item => item.complete).sort(), [false, true]);
      writeFileSync(join(root, 'first.test.js'), 'import test from "node:test"; test("diagnostic", () => { throw new Error("fixture diagnostic detail"); });');
      const failure = await invoke({ paths: ['first.test.js'] }, 'failure') as { success: boolean; untrustedOutput: string };
      assert.equal(failure.success, false);
      assert.match(failure.untrustedOutput, /fixture diagnostic detail/u);
      const journal = store.db.prepare('SELECT result FROM tool_effects WHERE task_id=?').all(task.id);
      assert.doesNotMatch(JSON.stringify(journal), /fixture diagnostic detail/u);
    } finally { capability.close?.(); }
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
test('isolated execution respects the project terminal policy at API and tool dispatch', async () => {
  const store = new Store(':memory:'), models = new ModelRegistry([]), token = randomBytes(32).toString('hex');
  const app = createApi(store, token, models);
  try {
    const project = store.createProject('Restricted tests'), task = store.createTask(project.id, 'Test');
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const registry = new ToolRegistry(store);
    let dispatched = false;
    registry.register({ id: 'workspace.testSources', scope: 'workspace.test', sideEffect: true,
      validate: (value: unknown): value is object => !!value && typeof value === 'object',
      authorize: async () => {
        setProjectPermissions(store.db, project.id, { workspaceWrites: 'approval-required', terminal: 'disabled', revision: 0 });
        return true;
      }, run: async () => { dispatched = true; return {}; } });
    const grant = { projectId: project.id, scopes: ['workspace.test'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
    await assert.rejects(registry.invoke(project.id, task.id, 'workspace.testSources', {}, 'race', grant, new AbortController().signal), /PROJECT_PERMISSION_DENIED/u);
    await assert.rejects(registry.invoke(project.id, task.id, 'workspace.testSources', {}, 'disabled', grant, new AbortController().signal), /PROJECT_PERMISSION_DENIED/u);
    assert.equal(dispatched, false);
    const response = await app.request(`/v1/projects/${project.id}/tasks/${task.id}/workspace/test`, {
      method: 'POST', headers: { authorization: 'Bearer ' + token }
    });
    assert.equal(response.status, 403);
    assert.equal(store.workspaceEvidence(project.id, task.id).length, 0);
  } finally { app.dispose(); store.close(); }
});
test('isolated test authorization rejects invalid scopes before claiming work', async () => {
  const store = new Store(':memory:'), registry = new ModelRegistry([]), harness = new Harness(store, registry);
  const token = randomBytes(32).toString('hex'), app = createApi(store, token, registry, undefined, harness);
  try {
    const project = store.createProject('Scoped tests'), task = store.createTask(project.id, 'Test');
    const base = { isolatedTestsAuthorized: true, privacy: 'local-only', engine: 'native', taskId: task.id, workspaceRoot: '.' };
    const path = `/v1/projects/${project.id}/tasks/run-next`;
    const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
    assert.equal((await app.request(path, { method: 'POST', body: JSON.stringify(base) })).status, 401);
    for (const body of [{ ...base, isolatedTestsAuthorized: 'true' }, { ...base, privacy: 'cloud-assisted' },
      { ...base, taskId: undefined }, { ...base, workspaceRoot: '' }, { ...base, engine: 'codex-app-server' },
      { ...base, browserUrl: 'http://127.0.0.1/' }, { ...base, securityReviewAuthorized: true }, { ...base, pluginSkill: {} }]) {
      assert.equal((await app.request(path, { method: 'POST', headers, body: JSON.stringify(body) })).status, 400);
    }
    await assert.rejects(harness.runNext(project.id, { privacy: 'cloud-assisted', taskId: task.id, workspaceRoot: '.', isolatedTestsAuthorized: true }, () => {}), /ISOLATED_TEST_SCOPE_INVALID/u);
    assert.equal(store.getTask(project.id, task.id)?.state, 'queued');
    for (const role of ['general', 'coding', 'engineering', 'debug', 'testing', 'qa'] as const) assert.equal(specialistAllowsTool(role, 'workspace_testSources'), true);
    for (const role of ['research', 'security', 'conversation', 'supervisor'] as const) assert.equal(specialistAllowsTool(role, 'workspace_testSources'), false);
  } finally { app.dispose(); store.close(); }
});

test('authorized native agent must inspect a real isolated passing result before reporting completion', {
  skip: !addon || process.env.ECHA_TEST_DOCKER !== '1'
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-agent-isolated-')), previous = process.env.ECHA_WORKSPACE_ROOT;
  const store = new Store(':memory:');
  const surfaces: string[][] = [];
  const complete = { type: 'function', function: { name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'Fixture verified.' }) } };
  const run = { type: 'function', function: { name: 'workspace_testSources', arguments: '{}' } };
  const selected = { type: 'function', function: { name: 'workspace_testSources', arguments: JSON.stringify({ paths: ['fixture.test.js'] }) } };
  const invalid = { type: 'function', function: { name: 'workspace_testSources', arguments: JSON.stringify({ paths: ['../bad.test.js'] }) } };
  const missing = { type: 'function', function: { name: 'workspace_testSources', arguments: JSON.stringify({ paths: ['missing.test.js'] }) } };
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }], (async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (request.url.endsWith('/models')) return Response.json({ data: [{ id: 'model', capabilities: ['chat', 'tools'] }] });
    const payload = await request.json() as { tools: Array<{ function: { name: string } }>; messages: Array<{ role: string; content: string }> };
    const names = payload.tools.map(tool => tool.function.name); surfaces.push(names);
    const calls = !names.includes('workspace_testSources') ? [complete] : surfaces.length === 3 ? [invalid] :
      surfaces.length === 4 ? [missing] : surfaces.length === 5 ? [selected] :
        surfaces.length === 7 || surfaces.length === 9 ? [run] : [complete];
    if (surfaces.length === 4 || surfaces.length === 5) {
      const code = surfaces.length === 4 ? 'INVALID_TOOL_INPUT' : 'ISOLATED_TEST_NOT_IN_SNAPSHOT';
      assert.ok(payload.messages.some(message => message.role === 'tool' && message.content.includes(code)));
    }
    if (surfaces.length === 6 || surfaces.length === 9) {
      assert.ok(payload.messages.some(message => message.role === 'tool' && message.content.includes('ISOLATED_TEST_RESULT_REQUIRED')));
    }
    if (surfaces.length === 8) {
      assert.ok(payload.messages.some(message => message.role === 'tool' && message.content.includes('"complete":true')));
      // Change the captured input after the first successful container run.
      writeFileSync(join(root, 'fixture.test.js'), 'import test from "node:test"; test("changed test", () => {});');
    }
    return Response.json({ choices: [{ message: { tool_calls: calls } }] });
  }) as typeof fetch);
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    writeFileSync(join(root, 'fixture.test.js'), 'import test from "node:test"; test("real test", () => {});');
    const project = store.createProject('Agent tests'), harness = new Harness(store, registry, root, undefined, undefined, addon!);
    for (const authorized of [false, true]) {
      const task = store.createTask(project.id, 'Run tests');
      const result = await harness.runNext(project.id, { privacy: 'local-only', taskId: task.id, workspaceRoot: root, isolatedTestsAuthorized: authorized, maxSteps: 12 }, () => {});
      assert.equal(result?.state, 'verifying', result?.evidence);
      const evidence = store.workspaceEvidence(project.id, task.id);
      assert.equal(evidence.length, authorized ? 3 : 0);
      if (authorized) assert.deepEqual(evidence.map(item => item.complete).sort(), [false, true, true]);
    }
    assert.equal(surfaces.length, 10); assert.equal(surfaces[0]!.includes('workspace_testSources'), false);
  } finally { store.close(); if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true }); }
});
