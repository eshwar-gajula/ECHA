import assert from 'node:assert/strict';
import test from 'node:test';
import { executionEnvironments, selectExecutionEnvironment } from '../src/execution-environments.js';
import { isolatedContainerAvailable } from '../src/workspace-isolated-tests.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';
import { Value } from 'typebox/value';
import { workspaceEnvironmentsSchema } from '../src/workspace-inspection-contracts.js';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

test('environment selection enforces operation, availability and explicit user preference', () => {
  const environments = executionEnvironments({ workspace: true, native: true, browser: true, container: true, remote: true });
  assert.equal(selectExecutionEnvironment(environments, 'node-tests'), 'container');
  assert.equal(selectExecutionEnvironment(environments, 'workspace-read', 'restricted-filesystem'), 'restricted-filesystem');
  assert.equal(selectExecutionEnvironment(environments, 'text-summary', 'remote-worker'), 'remote-worker');
  assert.throws(() => selectExecutionEnvironment(environments, 'node-tests', 'remote-worker'), /EXECUTION_ENVIRONMENT_MISMATCH/u);
  assert.throws(() => selectExecutionEnvironment(environments, 'workspace-read', 'virtual-machine'), /EXECUTION_ENVIRONMENT_MISMATCH/u);
  const unavailable = executionEnvironments({ workspace: true, native: false, browser: false, container: false, remote: false });
  assert.throws(() => selectExecutionEnvironment(unavailable, 'node-tests'), /EXECUTION_ENVIRONMENT_MISMATCH/u);
  assert.throws(() => selectExecutionEnvironment(unavailable, 'workspace-read', 'restricted-filesystem'), /EXECUTION_ENVIRONMENT_MISMATCH/u);
});

test('container availability respects cancellation before starting a probe', async () => {
  const controller = new AbortController(); controller.abort(new Error('cancelled'));
  await assert.rejects(isolatedContainerAvailable(controller.signal), /cancelled/u);
});

test('remote environment reports only recently connected capabilities within the project privacy boundary', () => {
  const store = new Store(':memory:');
  let now = Date.now();
  try {
    const project = store.createProject('Numeric'), other = store.createProject('Other');
    const workers = new RemoteWorkers(store, () => now);
    const numeric = workers.register(project.id, 'Numbers', 120, 100, 'numeric-stats');
    const summary = workers.register(project.id, 'Text', 120, 100, 'text-summary');
    const foreign = workers.register(other.id, 'Other', 120, 100, 'text-summary');
    assert.deepEqual(workers.onlineCapabilities(project.id), [], 'registration alone does not imply online');
    workers.claim(numeric.token);
    const capabilities = workers.onlineCapabilities(project.id);
    assert.deepEqual(capabilities, ['numeric-stats']);
    const environments = executionEnvironments({ workspace: true, native: true, browser: false, container: false,
      remote: capabilities.length > 0, remoteCapabilities: capabilities });
    assert.equal(selectExecutionEnvironment(environments, 'numeric-stats', 'remote-worker'), 'remote-worker');
    assert.throws(() => selectExecutionEnvironment(environments, 'text-summary', 'remote-worker'), /EXECUTION_ENVIRONMENT_MISMATCH/u);
    assert.ok(Value.Check(workspaceEnvironmentsSchema, { environments }));
    workers.claim(summary.token); workers.claim(foreign.token);
    assert.deepEqual(workers.onlineCapabilities(project.id), ['numeric-stats', 'text-summary']);
    workers.revoke(project.id, numeric.id);
    assert.deepEqual(workers.onlineCapabilities(project.id), ['text-summary']);
    now += 61_000;
    assert.deepEqual(workers.onlineCapabilities(project.id), [], 'stale polling is unavailable');
    workers.claim(summary.token);
    const policy = store.getProjectPrivacyPolicy(project.id)!;
    store.setProjectPrivacyPolicy(project.id, policy.revision, 'local-only');
    assert.deepEqual(workers.onlineCapabilities(project.id), []);
    assert.equal(selectExecutionEnvironment(executionEnvironments({ workspace: true, native: true, browser: false,
      container: false, remote: true, remoteCapabilities: [] }), 'workspace-read'), 'local-workspace');
  } finally { store.close(); }
});

test('task environment endpoint reports numeric-only workers with its published contract', { skip: !loadNativeWorkspaceAddon() }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-env-capabilities-')), previous = process.env.ECHA_WORKSPACE_ROOT;
  const store = new Store(':memory:'), registry = new ModelRegistry([]), token = randomBytes(32).toString('hex');
  const harness = new Harness(store, registry, root, undefined, undefined, loadNativeWorkspaceAddon());
  const api = createApi(store, token, registry, undefined, harness);
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    const project = store.createProject('Numeric'), task = store.createTask(project.id, 'Inspect');
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const identity = (await captureWorkspaceDirectoryIdentity(root))!;
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Numeric', 120, 100, 'numeric-stats');
    workers.claim(worker.token);
    const url = `/v1/projects/${project.id}/tasks/${task.id}/workspace/environments`;
    assert.equal((await api.request(url)).status, 401);
    const response = await api.request(url, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
    const body = await response.json() as { environments: ReturnType<typeof executionEnvironments> };
    assert.ok(Value.Check(workspaceEnvironmentsSchema, body));
    assert.deepEqual(body.environments.find(item => item.id === 'remote-worker')?.operations, ['numeric-stats']);
  } finally {
    await api.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
