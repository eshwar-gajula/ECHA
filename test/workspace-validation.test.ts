import { ToolRegistry, registerWorkspaceValidationTool, registerWorkspaceBuildTool } from '../src/tools.js';
import { specialistAllowsTool } from '../src/specialists.js';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { validateWorkspaceSources } from '../src/workspace-validation.js';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { randomBytes } from 'node:crypto';

const addon = loadNativeWorkspaceAddon();

test('validation and build reject a workspace changed after capture', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-validation-race-'));
  try {
    const path = join(root, 'index.ts');
    writeFileSync(path, 'export const value: number = 1;');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      for (const emit of [false, true]) {
        let listings = 0;
        const observed = new Proxy(capability, { get(target, property) {
          if (property === 'listDirectory') return async (...args: Parameters<typeof capability.listDirectory>) => {
            if (++listings === 2) writeFileSync(path, 'export const value: number = "changed";');
            return target.listDirectory(...args);
          };
          const value: unknown = Reflect.get(target, property);
          return typeof value === 'function' ? value.bind(target) : value;
        } });
        await assert.rejects(validateWorkspaceSources(identity, observed, addon!, new AbortController().signal, emit), /WORKSPACE_VALIDATION_CHANGED/u);
        writeFileSync(path, 'export const value: number = 1;');
      }
      const stable = await validateWorkspaceSources(identity, capability, addon!, new AbortController().signal, true);
      assert.equal(stable.build?.success, true);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('bounded workspace compiler checks cross-file types and withholds private sources', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-validation-'));
  try {
    mkdirSync(join(root, 'src'));
    mkdirSync(join(root, 'node_modules'));
    writeFileSync(join(root, 'src', 'types.ts'), 'export type Amount = number;');
    writeFileSync(join(root, 'src', 'main.ts'), 'import type { Amount } from "./types"; export const amount: Amount = "wrong";');
    writeFileSync(join(root, 'secret.ts'), 'const token = "' + ['ghp', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890'].join('_') + '";');
    writeFileSync(join(root, 'node_modules', 'bad.ts'), 'const x: number = "wrong";');
    const identity = await captureWorkspaceDirectoryIdentity(root);
    assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const result = await validateWorkspaceSources(identity, capability, addon!, new AbortController().signal);
      assert.equal(result.filesChecked, 2);
      assert.equal(result.truncated, false);
      assert.ok(result.diagnostics.some(item => item.path === 'src/main.ts' && item.code === 2322), JSON.stringify(result));
      assert.equal(result.diagnostics.some(item => item.path?.includes('secret') || item.path?.includes('node_modules')), false);
      assert.equal(result.diagnostics.some(item => item.code === 2307), false, JSON.stringify(result));
      const abort = new AbortController(); abort.abort();
      await assert.rejects(validateWorkspaceSources(identity, capability, addon!, abort.signal));
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('validation API requires authentication and an exact task workspace', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-validation-api-'));
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  const token = randomBytes(32).toString('hex');
  const store = new Store(':memory:');
  const registry = new ModelRegistry([]);
  const app = createApi(store, token, registry, undefined, new Harness(store, registry, root, undefined, undefined, addon!));
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    writeFileSync(join(root, 'index.ts'), 'export const count: number = "wrong";');
    const project = store.createProject('Validation');
    const other = store.createProject('Other');
    const task = store.createTask(project.id, 'Check sources');
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const identity = await captureWorkspaceDirectoryIdentity(root);
    assert.ok(identity);
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    const url = '/v1/projects/' + project.id + '/tasks/' + task.id + '/workspace/validate';
    const headers = { authorization: 'Bearer ' + token };
    assert.equal((await app.request(url, { method: 'POST' })).status, 401);
    assert.equal((await app.request(url.replace(project.id, other.id), { method: 'POST', headers })).status, 404);
    assert.equal((await app.request(url + '?path=outside', { method: 'POST', headers })).status, 400);
    const response = await app.request(url, { method: 'POST', headers });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const result = await response.json() as { diagnostics: Array<{ code: number; path: string }>; filesChecked: number };
    assert.equal(result.filesChecked, 1);
    assert.ok(result.diagnostics.some(item => item.code === 2322 && item.path === 'index.ts'));
    assert.equal(JSON.stringify(result).includes(root), false);
    writeFileSync(join(root, 'index.ts'), 'export const count: number = 42;');
    const built = await app.request(url.replace('/validate', '/build'), { method: 'POST', headers });
    assert.equal(built.status, 200);
    const output = await built.json() as { build: { success: boolean; outputs: Array<{ path: string }> } };
    assert.equal(output.build.success, true);
    assert.equal(output.build.outputs[0]?.path, 'index.js');
    assert.equal(existsSync(join(root, 'index.js')), false);
    const evidenceUrl = url.replace('/validate', '/evidence');
    assert.equal((await app.request(evidenceUrl)).status, 401);
    assert.equal((await app.request(evidenceUrl.replace(project.id, other.id), { headers })).status, 404);
    const history = async () => await (await app.request(evidenceUrl, { headers })).json() as {
      entries: Array<{ kind: string; success: boolean; complete: boolean; current: boolean; sourceFingerprint: string }>;
    };
    const initial = await history();
    assert.deepEqual(initial.entries.map(e => [e.kind, e.success, e.complete, e.current]),
      [['build', true, true, true], ['check', false, true, false]]);
    assert.match(initial.entries[0]!.sourceFingerprint, /^[a-f0-9]{64}$/u);
    writeFileSync(join(root, 'index.ts'), 'export const count: number = 43;');
    assert.equal((await history()).entries[0]?.current, false);
    writeFileSync(join(root, 'index.ts'), 'export const count: number = 42;');
    assert.equal((await history()).entries[0]?.current, true);
    writeFileSync(join(root, 'added.ts'), 'export const added = true;');
    assert.equal((await history()).entries[0]?.current, false);
    assert.equal(JSON.stringify(initial).includes('export const'), false);
  } finally {
    app.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true });
  }
});
test('the agent validation tool requires a scoped grant and an eligible specialist', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-validation-tool-'));
  const store = new Store(':memory:');
  try {
    writeFileSync(join(root, 'index.ts'), 'export const value: number = "invalid";');
    const identity = await captureWorkspaceDirectoryIdentity(root);
    assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const project = store.createProject('Tool validation');
      const task = store.createTask(project.id, 'Check TypeScript');
      store.transitionTask(project.id, task.id, task.revision, 'running');
      const registry = new ToolRegistry(store);
      registerWorkspaceValidationTool(registry, identity, { capability, addon: addon! });
      registerWorkspaceBuildTool(registry, identity, { capability, addon: addon! });
      const signal = new AbortController().signal;
      const grant = { projectId: project.id, scopes: ['workspace.read'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
      await assert.rejects(registry.invoke(project.id, task.id, 'workspace.validateSources', {}, 'no-grant', undefined, signal), /TOOL_NOT_AUTHORIZED/);
      await assert.rejects(registry.invoke(project.id, task.id, 'workspace.validateSources', { path: '../' }, 'bad-input', grant, signal), /INVALID_TOOL_INPUT/);
      const result = await registry.invoke(project.id, task.id, 'workspace.validateSources', {}, 'valid', grant, signal) as { diagnostics: Array<{ code: number }> };
      assert.ok(result.diagnostics.some(item => item.code === 2322));
      assert.equal(specialistAllowsTool('testing', 'workspace_validateSources'), true);
      assert.equal(specialistAllowsTool('conversation', 'workspace_validateSources'), false);
      assert.equal(specialistAllowsTool('coding', 'workspace_buildSources'), true);
      assert.equal(specialistAllowsTool('conversation', 'workspace_buildSources'), false);
      const build = await registry.invoke(project.id, task.id, 'workspace.buildSources', {}, 'build', grant, signal) as { build: { success: boolean } };
      assert.equal(build.build.success, false);
    } finally { capability.close?.(); }
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
test('in-memory build emits hashes for valid sources and refuses invalid sources without writing files', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-build-'));
  try {
    writeFileSync(join(root, 'index.ts'), 'export const value: number = 42;');
    const identity = await captureWorkspaceDirectoryIdentity(root);
    assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const signal = new AbortController().signal;
      const success = await validateWorkspaceSources(identity, capability, addon!, signal, true);
      assert.equal(success.build?.success, true, JSON.stringify(success));
      assert.equal(success.build.outputs.length, 1);
      assert.equal(success.build.outputs[0]?.path, 'index.js');
      assert.match(success.build.outputs[0]!.sha256, /^[a-f0-9]{64}$/u);
      assert.equal(existsSync(join(root, 'index.js')), false);
      writeFileSync(join(root, 'index.ts'), 'export const value: number = "wrong";');
      const failure = await validateWorkspaceSources(identity, capability, addon!, signal, true);
      assert.equal(failure.build?.success, false);
      assert.deepEqual(failure.build?.outputs, []);
      assert.ok(failure.diagnostics.some(item => item.code === 2322));
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('independent build and container evidence rejects changed sources before completing a task', {
  skip: !addon || process.env.ECHA_TEST_DOCKER !== '1'
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-evidence-'));
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  const store = new Store(':memory:');
  const registry = new ModelRegistry([]);
  const harness = new Harness(store, registry, root, undefined, undefined, addon!);
  const token = randomBytes(32).toString('hex');
  const app = createApi(store, token, registry, undefined, harness);
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    writeFileSync(join(root, 'index.ts'), 'export const value: number = 42;');
    writeFileSync(join(root, 'sum.test.js'), 'import test from "node:test"; import assert from "node:assert/strict"; test("sum", () => assert.equal(2+3,5));');
    const project = store.createProject('Evidence');
    const task = store.createTask(project.id, 'Verify implementation');
    const running = store.transitionTask(project.id, task.id, task.revision, 'running');
    const identity = await captureWorkspaceDirectoryIdentity(root);
    assert.ok(identity);
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    // The API's supervisor periodically quarantines running tasks without a
    // lease. This fixture is ready for review and has no active execution.
    store.transitionTask(project.id, task.id, running.revision, 'verifying');
    const headers = { authorization: 'Bearer ' + token };
    const base = '/v1/projects/' + project.id + '/tasks/' + task.id + '/workspace/';
    for (const action of ['build', 'test']) assert.equal((await app.request(base + action, { method: 'POST', headers })).status, 200);
    const entries = store.workspaceEvidence(project.id, task.id);
    const ids = entries.map(e => e.id);
    assert.equal(entries.length, 2);
    assert.ok(entries.every(e => e.success && e.complete));
    writeFileSync(join(root, 'index.ts'), 'export const value: number = 43;');
    const stale = await harness.verify(project.id, task.id, 'Build and tests', [], undefined, undefined, undefined, ids);
    assert.equal(stale.state, 'blocked');
    writeFileSync(join(root, 'index.ts'), 'export const value: number = 42;');
    const completed = await harness.verify(project.id, task.id, 'Build and tests', [], undefined, undefined, undefined, ids);
    assert.equal(completed.state, 'completed');
  } finally {
    app.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true });
  }
});
