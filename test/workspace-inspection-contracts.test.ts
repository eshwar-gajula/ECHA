import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
import { workspaceCheckpointsSchema, workspaceContextSchema, workspaceEnvironmentsSchema, workspaceEvidenceSchema,
  workspaceGitDiffSchema, workspaceInspectionOpenApiPaths, workspacePreviewSchema } from '../src/workspace-inspection-contracts.js';

test('workspace inspection contracts describe each additional route and constrain hashes and capabilities', () => {
  assert.ok(workspaceInspectionOpenApiPaths['/v1/projects/{projectId}/tasks/{taskId}/workspace/independent-review']);
  assert.equal(Object.keys(workspaceInspectionOpenApiPaths).length, 8);
  assert.equal(Value.Check(workspaceGitDiffSchema, { path: 'a.ts', original: '', modified: 'test', originalSha256: null,
    modifiedSha256: 'a'.repeat(64), tracked: false }), true);
  assert.equal(Value.Check(workspaceGitDiffSchema, { path: 'a.ts', original: '', modified: 'test', originalSha256: null,
    modifiedSha256: 'bad', tracked: false }), false);
  assert.equal(Value.Check(workspacePreviewSchema, { url: '/sandbox-apps/unsafe', expiresAt: 'soon' }), false);
  const checkpoint = { id: 'proposal', path: 'a.ts', operation: 'create', originalSha256: 'a'.repeat(64),
    updatedSha256: 'b'.repeat(64), createdAt: '2026-12-21T00:00:00Z' };
  assert.equal(Value.Check(workspaceCheckpointsSchema, { checkpoints: [checkpoint] }), true);
  assert.equal(Value.Check(workspaceCheckpointsSchema, { checkpoints: [{ ...checkpoint, operation: 'delete' }] }), false);
});

const native = loadNativeWorkspaceAddon();
test('workspace inspection contracts match authenticated task-bound live responses', { skip: !native }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-inspection-contract-'));
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  const store = new Store(':memory:');
  const models = new ModelRegistry([]);
  const token = randomBytes(32).toString('hex');
  const harness = new Harness(store, models, root, undefined, undefined, native!);
  const app = createApi(store, token, models, undefined, harness);
  const headers = { authorization: `Bearer ${token}` };
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    writeFileSync(join(root, 'index.html'), '<html><body>Safe preview</body></html>');
    const git = (...args: string[]) => execFileSync('git', ['-c', `core.hooksPath=${join(root, 'no-hooks')}`,
      '-c', 'user.name=ECHA Test', '-c', 'user.email=echa-test@example.invalid', ...args], { cwd: root, stdio: 'ignore' });
    git('init'); git('add', '--', 'index.html'); git('commit', '-m', 'Fixture');
    writeFileSync(join(root, 'index.html'), '<html><body>Updated preview</body></html>');
    const project = store.createProject('Inspection');
    const other = store.createProject('Other');
    const task = store.createTask(project.id, 'Inspect workspace');
    // A running task needs an active lease. The API's periodic recovery correctly
    // blocks unleased running tasks while native inspection is in progress.
    const claim = store.claimTaskRunLease(project.id, task.id);
    assert.ok(claim);
    const identity = await captureWorkspaceDirectoryIdentity(root);
    assert.ok(identity); store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    const base = `/v1/projects/${project.id}/tasks/${task.id}/workspace`;
    assert.equal((await app.request(base + '/context')).status, 401);
    assert.equal((await app.request(`/v1/projects/${other.id}/tasks/${task.id}/workspace/context`, { headers })).status, 404);
    for (const [suffix, schema] of [['/context', workspaceContextSchema], ['/checkpoints', workspaceCheckpointsSchema],
      ['/evidence', workspaceEvidenceSchema]] as const) {
      const response = await app.request(base + suffix, { headers });
      assert.equal(response.status, 200);
      assert.equal(Value.Check(schema, await response.json()), true, suffix);
    }
    const preview = await app.request(base + '/preview?path=index.html', { method: 'POST', headers });
    assert.equal(preview.status, 201);
    assert.equal(Value.Check(workspacePreviewSchema, await preview.json()), true);
    const environments = await app.request(base + '/environments', { headers });
    assert.equal(environments.status, 200);
    assert.equal(Value.Check(workspaceEnvironmentsSchema, await environments.json()), true);
    const diff = await app.request(base + '/git-diff?path=index.html', { headers });
    assert.equal(diff.status, 200);
    const diffBody = await diff.json();
    assert.equal(Value.Check(workspaceGitDiffSchema, diffBody), true);
    assert.equal(diffBody.tracked, true);
    assert.notEqual(diffBody.originalSha256, diffBody.modifiedSha256);
    assert.equal(store.getTask(project.id, task.id)?.state, 'running');
    const checkpoint = store.createPatchProposal(project.id, task.id, 'index.html',
      '<html><body>Safe preview</body></html>', '<html><body>Updated preview</body></html>', new Date(Date.now() + 300_000).toISOString());
    store.setPatchProposalState(project.id, checkpoint.id, 'pending', 'applying');
    store.setPatchProposalApplied(project.id, checkpoint.id, 'fixture-backup');
    const checkpoints = await app.request(base + '/checkpoints', { headers });
    const checkpointBody = await checkpoints.json();
    assert.equal(Value.Check(workspaceCheckpointsSchema, checkpointBody), true);
    assert.equal(checkpointBody.checkpoints[0].id, checkpoint.id);
    const restore = await app.request(base + `/checkpoints/${checkpoint.id}/restore`, { method: 'POST', headers });
    assert.equal(restore.status, 201);
    const restored = await restore.json();
    assert.match(restored.originalSha256, /^[a-f0-9]{64}$/u);
    assert.equal(restored.updatedSha256, checkpoint.originalSha256);
    assert.equal((await app.request(base + '/preview?path=index.html&path=index.html', { method: 'POST', headers })).status, 400);
    assert.equal((await app.request(base + '/checkpoints/missing/restore', { method: 'POST', headers })).status, 404);
  } finally {
    app.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true });
  }
});
