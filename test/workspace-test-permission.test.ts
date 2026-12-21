import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { setProjectPermissions } from '../src/project-permissions.js';
import { Store } from '../src/storage.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

const addon = loadNativeWorkspaceAddon();

test('test dispatch rejects a permission revoked and restored while preparing the workspace', {
  skip: !addon || process.env.ECHA_TEST_DOCKER !== '1', timeout: 90_000
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-test-permission-'));
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  const store = new Store(':memory:');
  const registry = new ModelRegistry([]);
  const token = randomBytes(32).toString('hex');
  const harness = new Harness(store, registry, root, undefined, undefined, addon!);
  const app = createApi(store, token, registry, undefined, harness);
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    writeFileSync(join(root, 'sample.test.js'), 'import test from "node:test"; test("sample", () => {});');
    const project = store.createProject('Revocable test dispatch');
    const task = store.createTask(project.id, 'Run test');
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const identity = await captureWorkspaceDirectoryIdentity(root);
    assert.ok(identity);
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);

    // Opening the workspace is asynchronous and occurs after the initial API
    // permission check. Simulate an administrator revoking and restoring it.
    const open = harness.openNativeWorkspaceAccess.bind(harness);
    harness.openNativeWorkspaceAccess = async workspace => {
      const access = await open(workspace);
      assert.equal(setProjectPermissions(store.db, project.id, {
        workspaceWrites: 'approval-required', terminal: 'disabled', revision: 0
      })?.revision, 1);
      assert.equal(setProjectPermissions(store.db, project.id, {
        workspaceWrites: 'approval-required', terminal: 'enabled', revision: 1
      })?.revision, 2);
      return access;
    };
    const response = await app.request(`/v1/projects/${project.id}/tasks/${task.id}/workspace/test`, {
      method: 'POST', headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'PROJECT_PERMISSION_DENIED' });
    assert.equal(store.workspaceEvidence(project.id, task.id).length, 0);
  } finally {
    await app.dispose(); registry.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
