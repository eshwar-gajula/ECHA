import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { Store } from '../src/storage.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { captureWorkspaceInstructions, workspaceInstructionFingerprint } from '../src/workspace-instructions.js';

const addon = loadNativeWorkspaceAddon();
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const claim = (text: string, path = 'app.ts') => ({ kind: 'workspace.readText' as const, path, sha256: hash(text) });

test('approved native apply advances exact read evidence; drift and stale claims fail verification', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-rebase-'));
  const oldRoot = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = root;
  const store = new Store(':memory:'), registry = new ModelRegistry([]), token = randomBytes(32).toString('hex');
  const harness = new Harness(store, registry, root, undefined, undefined, addon!);
  const api = createApi(store, token, registry, undefined, harness);
  try {
    writeFileSync(join(root, 'app.ts'), 'export const value = 1;');
    const before = 'export const value = 1;', after = 'export const value = 2;';
    const identity = (await captureWorkspaceDirectoryIdentity(root))!;
    const project = store.createProject('Patch claims'), task = store.createTask(project.id, 'Update value');
    const running = store.transitionTask(project.id, task.id, task.revision, 'running');
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    store.setTaskWorkspaceCompletionEvidence(project.id, task.id, 'Read app.ts', [claim(before)]);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    let fingerprint: string;
    try { fingerprint = workspaceInstructionFingerprint(await captureWorkspaceInstructions(identity, capability, addon!, 'app.ts', new AbortController().signal)); }
    finally { capability.close?.(); }
    const proposal = store.createPatchProposal(project.id, task.id, 'app.ts', before, after, new Date(Date.now() + 60_000).toISOString(), fingerprint);
    store.transitionTask(project.id, task.id, running.revision, 'verifying');
    const action = (op: string) => api.request(`/v1/projects/${project.id}/patch-proposals/${proposal.id}/${op}`, {
      method: 'POST', headers: { authorization: `Bearer ${token}` }
    });
    assert.equal((await action('approve')).status, 201);
    assert.equal((await action('apply')).status, 200);
    assert.equal(readFileSync(join(root, 'app.ts'), 'utf8'), after);
    assert.deepEqual(store.getTask(project.id, task.id)?.workspaceClaims, [claim(after)]);
    assert.equal((await harness.verify(project.id, task.id, 'Old claim', [claim(before)])).state, 'blocked');
    writeFileSync(join(root, 'app.ts'), 'export const value = 3;');
    assert.equal((await harness.verify(project.id, task.id, 'Drifted file', [claim(after)])).state, 'blocked');
    writeFileSync(join(root, 'app.ts'), after);
    assert.equal((await harness.verify(project.id, task.id, 'Reviewed applied change', [claim(after)])).state, 'completed');
  } finally {
    await api.dispose(); store.close();
    if (oldRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = oldRoot;
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('effective claims follow only applied same-task exact-hash history and revert on rollback', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-rebase-history-')), store = new Store(':memory:');
  try {
    const identity = (await captureWorkspaceDirectoryIdentity(root))!;
    const project = store.createProject('History'), otherProject = store.createProject('Other');
    const task = store.createTask(project.id, 'Primary'), otherTask = store.createTask(project.id, 'Other task');
    const foreignTask = store.createTask(otherProject.id, 'Foreign');
    for (const [p, t] of [[project.id, task.id], [project.id, otherTask.id], [otherProject.id, foreignTask.id]]) {
      store.transitionTask(p!, t!, 0, 'running');
      store.setTaskWorkspaceIdentity(p!, t!, identity);
    }
    store.setTaskWorkspaceCompletionEvidence(project.id, task.id, 'Read source', [claim('A')]);
    const apply = (p: string, t: string, path: string, before: string, after: string) => {
      const proposal = store.createPatchProposal(p, t, path, before, after, new Date(Date.now() + 60_000).toISOString());
      store.setPatchProposalState(p, proposal.id, 'pending', 'approved');
      store.setPatchProposalState(p, proposal.id, 'approved', 'applying');
      store.setPatchProposalApplied(p, proposal.id, 'test-backup');
      return proposal.id;
    };
    apply(project.id, otherTask.id, 'app.ts', 'A', 'foreign task');
    apply(otherProject.id, foreignTask.id, 'app.ts', 'A', 'foreign project');
    apply(project.id, task.id, 'other.ts', 'A', 'other path');
    apply(project.id, task.id, 'app.ts', 'unrelated original', 'unrelated change');
    assert.deepEqual(store.getTaskWorkspaceCompletionClaims(project.id, task.id), [claim('A')]);
    const first = apply(project.id, task.id, 'app.ts', 'A', 'B');
    const second = apply(project.id, task.id, 'app.ts', 'B', 'C');
    assert.deepEqual(store.getTaskWorkspaceCompletionClaims(project.id, task.id), [claim('C')]);
    store.setPatchProposalState(project.id, second, 'applied', 'rolling-back');
    store.setPatchProposalState(project.id, second, 'rolling-back', 'rolled-back');
    assert.deepEqual(store.getTaskWorkspaceCompletionClaims(project.id, task.id), [claim('B')]);
    store.setPatchProposalState(project.id, first, 'applied', 'rolling-back');
    store.setPatchProposalState(project.id, first, 'rolling-back', 'rolled-back');
    assert.deepEqual(store.getTaskWorkspaceCompletionClaims(project.id, task.id), [claim('A')]);
    assert.match(String(store.db.prepare('SELECT completion_claims_json AS claims FROM task_workspace_bindings WHERE task_id=?').get(task.id)?.claims), new RegExp(hash('A')));
  } finally { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('corrupted applied patch content cannot advance verification claims', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-rebase-corrupt-')), store = new Store(':memory:');
  try {
    const identity = (await captureWorkspaceDirectoryIdentity(root))!;
    const project = store.createProject('Corrupt'), task = store.createTask(project.id, 'Change source');
    store.transitionTask(project.id, task.id, 0, 'running');
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    store.setTaskWorkspaceCompletionEvidence(project.id, task.id, 'Read source', [claim('A')]);
    const proposal = store.createPatchProposal(project.id, task.id, 'app.ts', 'A', 'B', new Date(Date.now() + 60_000).toISOString());
    store.setPatchProposalState(project.id, proposal.id, 'pending', 'approved');
    store.setPatchProposalState(project.id, proposal.id, 'approved', 'applying');
    store.setPatchProposalApplied(project.id, proposal.id, 'test-backup');
    store.db.prepare('UPDATE patch_proposals SET new_content=? WHERE id=?').run('tampered', proposal.id);
    assert.throws(() => store.getTaskWorkspaceCompletionClaims(project.id, task.id), /WORKSPACE_VERIFICATION_CLAIMS_CORRUPT/u);
  } finally { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
