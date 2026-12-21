import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { Store } from '../src/storage.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { workspaceValidateResponseSchema, workspaceBuildResponseSchema } from '../src/workspace-execution-contracts.js';
import { workspaceEvidenceSchema } from '../src/workspace-inspection-contracts.js';

const addon = loadNativeWorkspaceAddon();

test('authenticated workspace validation and build publish bounded results and durable evidence', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-execution-api-'));
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  const store = new Store(':memory:');
  const token = randomBytes(32).toString('hex');
  const headers = { authorization: `Bearer ${token}` };
  const registry = new ModelRegistry([]);
  const app = createApi(store, token, registry, undefined, new Harness(store, registry, root, undefined, undefined, addon!));
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    writeFileSync(join(root, 'index.ts'), 'export const value: number = "wrong";\n');
    const project = store.createProject('Execution contract');
    const other = store.createProject('Other project');
    const task = store.createTask(project.id, 'Validate and build');
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const identity = await captureWorkspaceDirectoryIdentity(root);
    assert.ok(identity);
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    const base = `/v1/projects/${project.id}/tasks/${task.id}/workspace`;
    for (const operation of ['validate', 'lint', 'build', 'test']) {
      const url = `${base}/${operation}`;
      assert.equal((await app.request(url, { method: 'POST' })).status, 401);
      assert.equal((await app.request(url.replace(project.id, other.id), { method: 'POST', headers })).status, 404);
      for (const suffix of ['?unknown=1', '?environment=native', '?path=../bad.test.ts', '?path=a.test.ts&path=a.test.ts',
        '?environment=container&environment=container', '?path=', '?path=a.ts']) {
        const response = await app.request(url + suffix, { method: 'POST', headers });
        assert.equal(response.status, 400, `${operation} rejects ${suffix} before accessing any runner`);
      }
      const request = new Request(`http://localhost${url}`, { method: 'POST', headers,
        body: new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('{}')); controller.close(); } }),
        duplex: 'half' } as RequestInit & { duplex: 'half' });
      assert.equal(request.headers.has('content-length'), false);
      const rejected = await app.request(request);
      assert.equal(rejected.status, 400, `${operation} rejects a streaming body without content length`);
      assert.deepEqual(await rejected.json(), { error: 'INVALID_WORKSPACE_REQUEST' });
      assert.equal((await app.request(url, { method: 'POST', headers, body: 'not empty' })).status, 400);
    }
    const validate = await app.request(`${base}/validate`, { method: 'POST', headers });
    assert.equal(validate.status, 200);
    assert.equal(validate.headers.get('cache-control'), 'private, no-store');
    const checked = await validate.json() as { diagnostics: Array<{ code: number; path: string }> };
    assert.ok(Value.Check(workspaceValidateResponseSchema, checked));
    assert.ok(checked.diagnostics.some(diagnostic => diagnostic.code === 2322 && diagnostic.path === 'index.ts'));
    assert.equal(JSON.stringify(checked).includes(root), false);
    writeFileSync(join(root, 'index.ts'), 'export const value: number = 42;\n');
    const build = await app.request(`${base}/build`, { method: 'POST', headers });
    assert.equal(build.status, 200);
    const built = await build.json() as { build: { success: boolean; outputs: Array<{ path: string }> } };
    assert.ok(Value.Check(workspaceBuildResponseSchema, built));
    assert.equal(built.build.success, true);
    assert.equal(built.build.outputs[0]?.path, 'index.js');
    assert.equal(existsSync(join(root, 'index.js')), false, 'Build output stays in memory.');
    const evidenceResponse = await app.request(`${base}/evidence`, { headers });
    assert.equal(evidenceResponse.status, 200);
    const evidence = await evidenceResponse.json() as { entries: Array<{ kind: string; success: boolean; current: boolean }> };
    assert.ok(Value.Check(workspaceEvidenceSchema, evidence));
    assert.deepEqual(evidence.entries.map(entry => [entry.kind, entry.success, entry.current]), [['build', true, true], ['check', false, false]]);
  } finally {
    app.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true });
  }
});

test('isolated test API reports unsupported TSX as an actionable workspace conflict', {
  skip: !addon || process.env.ECHA_TEST_DOCKER !== '1', timeout: 90_000
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-tsx-api-'));
  const store = new Store(':memory:');
  const token = randomBytes(32).toString('hex');
  const registry = new ModelRegistry([]);
  const app = createApi(store, token, registry, undefined, new Harness(store, registry, root, undefined, undefined, addon!));
  try {
    writeFileSync(join(root, 'view.tsx'), 'export const View = () => <div/>;');
    writeFileSync(join(root, 'view.test.ts'), 'import test from "node:test"; test("view", () => {});');
    const project = store.createProject('TSX conflict');
    const task = store.createTask(project.id, 'Check TSX');
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    const response = await app.request(`/v1/projects/${project.id}/tasks/${task.id}/workspace/test`, {
      method: 'POST', headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: 'TEST_TSX_FACTORY_REQUIRED' });
    assert.equal(store.workspaceEvidence(project.id, task.id).length, 0);
  } finally { app.dispose(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('bounded lint reports syntax rules, records distinct evidence and never executes workspace code', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-lint-api-'));
  const previous = process.env.ECHA_WORKSPACE_ROOT, store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const registry = new ModelRegistry([]), headers = { authorization: `Bearer ${token}` };
  const app = createApi(store, token, registry, undefined, new Harness(store, registry, root, undefined, undefined, addon!));
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    writeFileSync(join(root, 'index.ts'), 'debugger; var value: any = 1; if (value == 1) {} if (value != 2) {}\n');
    const project = store.createProject('Lint'), task = store.createTask(project.id, 'Lint source');
    store.transitionTask(project.id, task.id, 0, 'running');
    store.setTaskWorkspaceIdentity(project.id, task.id, (await captureWorkspaceDirectoryIdentity(root))!);
    const base = `/v1/projects/${project.id}/tasks/${task.id}/workspace`;
    const lint = await app.request(base + '/lint', { method: 'POST', headers });
    assert.equal(lint.status, 200);
    assert.equal(lint.headers.get('cache-control'), 'private, no-store');
    const result = await lint.json() as { diagnostics: Array<{ code: number; path: string; line: number; severity: string }>; sourceFingerprint: string };
    assert.ok(Value.Check(workspaceValidateResponseSchema, result));
    assert.deepEqual(result.diagnostics.map(d => d.code), [90001, 90003, 90002, 90004, 90004]);
    assert.ok(result.diagnostics.every(d => d.path === 'index.ts' && d.line === 1));
    assert.equal(store.workspaceEvidence(project.id, task.id)[0]?.kind, 'lint');
    assert.equal(store.workspaceEvidence(project.id, task.id)[0]?.success, false);
    writeFileSync(join(root, 'index.ts'), 'export const value: number = 1;\n');
    const clean = await app.request(base + '/lint', { method: 'POST', headers });
    assert.equal(clean.status, 200);
    const cleanResult = await clean.json() as { diagnostics: unknown[]; sourceFingerprint: string };
    assert.deepEqual(cleanResult.diagnostics, []);
    assert.notEqual(cleanResult.sourceFingerprint, result.sourceFingerprint);
    assert.equal(store.workspaceEvidence(project.id, task.id)[0]?.success, true);
    const evidence = await app.request(base + '/evidence', { headers });
    assert.ok(Value.Check(workspaceEvidenceSchema, await evidence.json()));
  } finally {
    await app.dispose(); registry.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
