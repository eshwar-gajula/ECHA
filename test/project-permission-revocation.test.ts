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
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { captureWorkspaceInstructions, workspaceInstructionFingerprint } from '../src/workspace-instructions.js';
import { getProjectPermissions, setProjectPermissions } from '../src/project-permissions.js';
import { Store } from '../src/storage.js';
import { WorkspaceGitCommitApprovals } from '../src/workspace-git-commit.js';
import { WorkspaceLocalFetchApprovals } from '../src/workspace-git-local-fetch.js';

test('disabling and re-enabling permissions cannot resurrect earlier project grants', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const api = createApi(store, token);
  try {
    const project = store.createProject('Restricted'), other = store.createProject('Other');
    const task = store.createTask(project.id, 'Change source'), foreign = store.createTask(other.id, 'Other work');
    store.transitionTask(project.id, task.id, 0, 'running');
    store.transitionTask(other.id, foreign.id, 0, 'running');
    const expiry = new Date(Date.now() + 60_000).toISOString();
    const patch = store.createPatchProposal(project.id, task.id, 'app.ts', 'old', 'new', expiry, 'guidance');
    const grant = store.approvePatchProposal(project.id, patch.id, 'app.ts', 'guidance');
    const terminal = store.createTerminalApproval(project.id, 'git-log', '/workspace', expiry);
    const otherTerminal = store.createTerminalApproval(other.id, 'git-log', '/other', expiry);
    const otherPatch = store.createPatchProposal(other.id, foreign.id, 'other.ts', 'a', 'b', expiry);
    store.approvePatchProposal(other.id, otherPatch.id, 'other.ts', 'guidance');
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const update = (revision: number, disabled: boolean) => api.request(`/v1/projects/${project.id}/permissions`, {
      method: 'PUT', headers, body: JSON.stringify({ revision, workspaceWrites: disabled ? 'disabled' : 'approval-required', terminal: disabled ? 'disabled' : 'enabled' })
    });
    assert.equal((await update(0, true)).status, 200);
    assert.equal(store.getPatchProposal(project.id, patch.id)?.state, 'pending');
    assert.ok(store.db.prepare('SELECT revoked_at FROM approvals WHERE id=?').get(grant)?.revoked_at);
    assert.equal((await update(1, false)).status, 200);
    assert.equal(store.hasPatchProposalApproval(project.id, patch.id), false);
    assert.equal(store.consumeTerminalApproval(project.id, terminal, 'git-log', '/workspace'), false);
    assert.equal(store.consumeTerminalApproval(other.id, otherTerminal, 'git-log', '/other'), true);
    assert.equal(store.getPatchProposal(other.id, otherPatch.id)?.state, 'approved');
    const fresh = store.approvePatchProposal(project.id, patch.id, 'app.ts', 'guidance');
    assert.notEqual(fresh, grant);
    assert.equal(store.hasPatchProposalApproval(project.id, patch.id), true);
    assert.equal(store.events(project.id).filter(e => e.type === 'workspace.approvals-invalidated').length, 1);
  } finally { await api.dispose(); store.close(); }
});

test('in-memory Git approvals bind the permission revision across disable and re-enable', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Git');
    const identity = { path: '/workspace', device: '1', inode: '2' };
    const binding = { workspace: identity, source: identity, branch: 'main', workspaceHead: 'a'.repeat(40),
      sourceHead: 'b'.repeat(40), previous: null, targetRef: 'refs/remotes/echa-local/main', fingerprint: 'a'.repeat(64) };
    const commit = new WorkspaceGitCommitApprovals(), fetch = new WorkspaceLocalFetchApprovals();
    const revision = getProjectPermissions(store.db, project.id)!.revision;
    const commitId = commit.issue({ projectId: project.id, taskId: 'task', identity, patchIds: ['patch'], fingerprint: 'a'.repeat(64), message: 'Change', permissionRevision: revision });
    const fetchId = fetch.issue(project.id, 'task', binding, revision);
    setProjectPermissions(store.db, project.id, { workspaceWrites: 'disabled', terminal: 'enabled', revision });
    setProjectPermissions(store.db, project.id, { workspaceWrites: 'approval-required', terminal: 'enabled', revision: revision + 1 });
    const current = getProjectPermissions(store.db, project.id)!.revision;
    assert.throws(() => commit.consume(commitId, project.id, 'task', current), /GIT_APPROVAL_INVALID/u);
    assert.throws(() => fetch.consume(fetchId, project.id, 'task', current), /GIT_FETCH_APPROVAL_INVALID/u);
    const fresh = fetch.issue(project.id, 'task', binding, current);
    assert.deepEqual(fetch.consume(fresh, project.id, 'task', current), binding);
  } finally { store.close(); }
});

test('a policy change during asynchronous review cannot issue a stale patch grant', { skip: !loadNativeWorkspaceAddon() }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-policy-review-'));
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  const store = new Store(':memory:'), registry = new ModelRegistry([]), token = randomBytes(32).toString('hex');
  const harness = new Harness(store, registry, root, undefined, undefined, loadNativeWorkspaceAddon());
  const api = createApi(store, token, registry, undefined, harness);
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    writeFileSync(join(root, 'app.ts'), 'old');
    const project = store.createProject('Review'), task = store.createTask(project.id, 'Change app');
    store.transitionTask(project.id, task.id, 0, 'running');
    const identity = (await captureWorkspaceDirectoryIdentity(root))!;
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    const scoped = await harness.openNativeWorkspaceAccess(identity);
    let fingerprint: string;
    try { fingerprint = workspaceInstructionFingerprint(await captureWorkspaceInstructions(identity, scoped.capability, scoped.addon, 'app.ts', new AbortController().signal)); }
    finally { scoped.capability.close?.(); }
    const proposal = store.createPatchProposal(project.id, task.id, 'app.ts', 'old', 'new', new Date(Date.now() + 60_000).toISOString(), fingerprint);
    const open = harness.openNativeWorkspaceAccess.bind(harness);
    harness.openNativeWorkspaceAccess = async value => {
      const result = await open(value);
      setProjectPermissions(store.db, project.id, { workspaceWrites: 'disabled', terminal: 'enabled', revision: 0 });
      setProjectPermissions(store.db, project.id, { workspaceWrites: 'approval-required', terminal: 'enabled', revision: 1 });
      return result;
    };
    const response = await api.request(`/v1/projects/${project.id}/patch-proposals/${proposal.id}/approve`, {
      method: 'POST', headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: 'APPROVAL_POLICY_CHANGED' });
    assert.equal(store.getPatchProposal(project.id, proposal.id)?.state, 'pending');
    assert.equal(store.hasPatchProposalApproval(project.id, proposal.id), false);
  } finally {
    await api.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
