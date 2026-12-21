import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Value } from 'typebox/value';
import { patchReviewResponse, patchApplyResponse, patchRollbackResponse, workspaceWriteApprovalInput, workspaceWriteApprovalResponse, workspaceWriteRevocationResponse } from '../src/workspace-patch-contracts.js';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import type { NativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceInstructions, workspaceInstructionFingerprint } from '../src/workspace-instructions.js';

const nativeAvailable = Boolean(loadNativeWorkspaceAddon());

test('verification requires explicit disposition of every proposal and rejects unsafe rejection states', { skip: !nativeAvailable }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-patch-disposition-'));
  writeFileSync(join(root, 'README.md'), 'old content');
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  const token = randomBytes(32).toString('hex'), store = new Store(':memory:'), registry = new ModelRegistry([]);
  const harness = new Harness(store, registry, root, undefined, undefined, loadNativeWorkspaceAddon());
  const app = createApi(store, token, registry, undefined, harness);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    const project = store.createProject('Disposition'), other = store.createProject('Other');
    const task = store.createTask(project.id, 'Review proposed change');
    const running = store.transitionTask(project.id, task.id, 0, 'running');
    const identity = (await captureWorkspaceDirectoryIdentity(root))!;
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    const fingerprint = await guidanceFingerprint(harness, identity);
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const proposal = store.createPatchProposal(project.id, task.id, 'README.md', 'old content', 'new content', expiresAt, fingerprint);
    const duplicate = store.createPatchProposal(project.id, task.id, 'README.md', 'old content', 'new content', expiresAt, fingerprint);
    const claim = { kind: 'workspace.readText' as const, path: 'README.md', sha256: sha256('old content') };
    store.setTaskWorkspaceCompletionEvidence(project.id, task.id, 'Read source', [claim]);
    store.transitionTask(project.id, task.id, running.revision, 'verifying');
    const base = `/v1/projects/${project.id}`, action = (op: string) => app.request(`${base}/patch-proposals/${proposal.id}/${op}`, { method: 'POST', headers });
    const verify = () => app.request(`${base}/tasks/${task.id}/verify`, { method: 'POST', headers,
      body: JSON.stringify({ evidence: 'Reviewed the source and disposition.', claims: [claim] }) });
    assert.equal((await verify()).status, 409);
    assert.equal((await app.request(`/v1/projects/${other.id}/patch-proposals/${proposal.id}/reject`, { method: 'POST', headers })).status, 404);
    assert.equal((await app.request(`${base}/patch-proposals/${proposal.id}/reject`, { method: 'POST' })).status, 401);
    const approved = await action('approve');
    assert.equal(approved.status, 201);
    const approval = await approved.json() as { approvalId: string };
    const duplicateApproval = await app.request(`${base}/patch-proposals/${duplicate.id}/approve`, { method: 'POST', headers });
    assert.equal(duplicateApproval.status, 201);
    const duplicateGrant = await duplicateApproval.json() as { approvalId: string };
    const duplicateReview = await app.request(`${base}/patch-proposals/${duplicate.id}`, { headers });
    assert.equal(duplicateReview.status, 200);
    const review = await duplicateReview.json() as { state: string; grantExpiresAt: string | null };
    assert.equal(review.state, 'approved');
    assert.ok(review.grantExpiresAt && Date.parse(review.grantExpiresAt) > Date.now());
    store.setPatchProposalState(project.id, proposal.id, 'approved', 'applying');
    assert.equal((await action('reject')).status, 409, 'an uncertain write cannot be discarded');
    store.setPatchProposalState(project.id, proposal.id, 'applying', 'approved');
    const rejected = await action('reject');
    assert.equal(rejected.status, 200);
    assert.deepEqual(await rejected.json(), { id: proposal.id, state: 'rejected' });
    assert.equal((await action('reject')).status, 200);
    assert.equal(store.db.prepare('SELECT revoked_at FROM approvals WHERE id=?').get(approval.approvalId)?.revoked_at != null, true);
    assert.equal(store.db.prepare('SELECT revoked_at FROM approvals WHERE id=?').get(duplicateGrant.approvalId)?.revoked_at, null,
      'rejecting one identical proposal does not revoke another proposal’s grant');
    assert.equal(store.hasPatchProposalApproval(project.id, duplicate.id), true);
    assert.equal((await action('apply')).status, 409);
    assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), 'old content');
    assert.equal((await app.request(`${base}/patch-proposals/${duplicate.id}/reject`, { method: 'POST', headers })).status, 200);
    const completed = await verify();
    assert.equal(completed.status, 200);
    assert.equal((await completed.json() as { state: string }).state, 'completed');
    assert.equal(store.events(project.id).filter(event => event.type === 'patch.rejected').length, 2);
  } finally {
    app.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true });
  }
});

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

test('reconciliation is scoped, read-only and refuses live, legacy or unknown outcomes', { skip: !nativeAvailable }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-patch-reconcile-'));
  writeFileSync(join(root, 'README.md'), 'old content');
  const previous = process.env.ECHA_WORKSPACE_ROOT, token = randomBytes(32).toString('hex');
  const store = new Store(':memory:'), registry = new ModelRegistry([]);
  const harness = new Harness(store, registry, root, undefined, undefined, loadNativeWorkspaceAddon());
  const app = createApi(store, token, registry, undefined, harness);
  const headers = { authorization: `Bearer ${token}` };
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    const project = store.createProject('Recovery'), other = store.createProject('Other');
    const task = store.createTask(project.id, 'Recover patch');
    store.transitionTask(project.id, task.id, 0, 'running');
    const identity = (await captureWorkspaceDirectoryIdentity(root))!;
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    const proposal = store.createPatchProposal(project.id, task.id, 'README.md', 'old content', 'new content',
      new Date(Date.now() + 60_000).toISOString(), await guidanceFingerprint(harness, identity));
    const path = `/v1/projects/${project.id}/patch-proposals/${proposal.id}/reconcile`;
    const reconcile = () => app.request(path, { method: 'POST', headers });
    assert.equal((await app.request(path, { method: 'POST' })).status, 401);
    assert.equal((await app.request(path.replace(project.id, other.id), { method: 'POST', headers })).status, 404);
    assert.equal((await app.request(`${path}?force=true`, { method: 'POST', headers })).status, 400);
    assert.equal((await app.request(path, { method: 'POST', headers, body: '{}' })).status, 400);
    assert.equal((await app.request(`/v1/projects/${project.id}/patch-proposals/${proposal.id}/approve`, { method: 'POST', headers })).status, 201);
    const operation = store.claimPatchOperation(project.id, proposal.id, 'approved', 'applying');
    assert.equal((await reconcile()).status, 409, 'a live native operation cannot be recovered');
    assert.ok(store.listProjectInbox(project.id)?.items.some(item => item.kind === 'patch-review' && item.proposalId === proposal.id && item.state === 'applying'));
    assert.equal((await app.request(path.replace('/reconcile', '/apply'), { method: 'POST', headers })).status, 409, 'no replay of an in-progress write');
    store.settlePatchOperation(project.id, proposal.id, operation);
    writeFileSync(join(root, 'README.md'), 'external edit');
    const conflict = await reconcile();
    assert.equal(conflict.status, 409);
    assert.deepEqual(await conflict.json(), { error: 'PATCH_OUTCOME_UNRESOLVED' });
    assert.equal(store.getPatchProposal(project.id, proposal.id)?.state, 'applying');
    assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), 'external edit');
    writeFileSync(join(root, 'README.md'), 'old content');
    store.db.prepare('UPDATE patch_proposals SET expires_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z', proposal.id);
    const recovered = await reconcile();
    assert.equal(recovered.status, 200);
    assert.deepEqual(await recovered.json(), { id: proposal.id, state: 'approved' });
    assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), 'old content', 'recovery never writes');
    store.setPatchProposalState(project.id, proposal.id, 'approved', 'applying');
    assert.equal((await reconcile()).status, 409, 'legacy in-progress state without ownership cannot be assumed stopped');
  } finally {
    app.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true });
  }
});

test('a different live process owns a patch until it exits, then its durable claim can be reconciled', { skip: !nativeAvailable, timeout: 20_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-patch-process-'));
  writeFileSync(join(root, 'README.md'), 'old content');
  const previous = process.env.ECHA_WORKSPACE_ROOT, token = randomBytes(32).toString('hex');
  const database = join(root, 'state.sqlite');
  const store = new Store(database), registry = new ModelRegistry([]);
  const harness = new Harness(store, registry, root, undefined, undefined, loadNativeWorkspaceAddon());
  const app = createApi(store, token, registry, undefined, harness);
  let child: ReturnType<typeof spawn> | undefined;
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    const project = store.createProject('Process recovery'), task = store.createTask(project.id, 'Recover interrupted native write');
    store.transitionTask(project.id, task.id, 0, 'running');
    const identity = (await captureWorkspaceDirectoryIdentity(root))!;
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    const proposal = store.createPatchProposal(project.id, task.id, 'README.md', 'old content', 'new content',
      new Date(Date.now() + 60_000).toISOString(), await guidanceFingerprint(harness, identity));
    const base = `/v1/projects/${project.id}/patch-proposals/${proposal.id}`;
    const headers = { authorization: `Bearer ${token}` };
    assert.equal((await app.request(`${base}/approve`, { method: 'POST', headers })).status, 201);
    const program = `import { Store } from './src/storage.ts';
      const [database, project, proposal] = process.argv.slice(1);
      const store = new Store(database, undefined, { recoverTerminalSessions: false });
      store.claimPatchOperation(project, proposal, 'approved', 'applying');
      process.send('claimed');
      process.on('message', () => process.exit(0));`;
    child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', program, database, project.id, proposal.id],
      { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true });
    const [message] = await once(child, 'message');
    assert.equal(message, 'claimed');
    const reconcile = () => app.request(`${base}/reconcile`, { method: 'POST', headers });
    assert.equal((await reconcile()).status, 409, 'another live process must not be bypassed');
    const exited = once(child, 'exit');
    child.send('exit');
    await exited;
    const response = await reconcile();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { id: proposal.id, state: 'approved' });
    assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), 'old content');
  } finally {
    if (child && child.exitCode === null) child.kill();
    app.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true });
  }
});

async function guidanceFingerprint(harness: Harness, identity: NonNullable<Awaited<ReturnType<typeof captureWorkspaceDirectoryIdentity>>>) {
  const { capability, addon } = await harness.openNativeWorkspaceAccess(identity);
  try { return workspaceInstructionFingerprint(await captureWorkspaceInstructions(identity, capability, addon, 'README.md', new AbortController().signal)); }
  finally { capability.close?.(); }
}

test('nested guidance changes invalidate proposal approval and an already approved apply', { skip: !nativeAvailable }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-guidance-binding-'));
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src', 'app.ts'), 'export const value = 1;');
  writeFileSync(join(root, 'AGENTS.md'), 'Root guidance');
  writeFileSync(join(root, 'src', 'AGENTS.md'), 'Source guidance');
  const previousRoot = process.env.ECHA_WORKSPACE_ROOT;
  const token = randomBytes(32).toString('hex'), store = new Store(':memory:'), registry = new ModelRegistry([]);
  const harness = new Harness(store, registry, root, undefined, undefined, loadNativeWorkspaceAddon());
  const app = createApi(store, token, registry, undefined, harness);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    const project = store.createProject('Guidance binding'), task = store.createTask(project.id, 'Update source');
    // The API's periodic recovery correctly blocks running tasks without a lease.
    const lease = store.claimTaskRunLease(project.id, task.id);
    assert.ok(lease);
    const identity = (await captureWorkspaceDirectoryIdentity(root))!;
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    const base = `/v1/projects/${project.id}`;
    const propose = async () => {
      const response = await app.request(`${base}/tasks/${task.id}/workspace/patch-proposals`, { method: 'POST', headers,
        body: JSON.stringify({ path: 'src/app.ts', originalSha256: sha256('export const value = 1;'), content: 'export const value = 2;' }) });
      assert.equal(response.status, 201);
      return (await response.json() as { id: string }).id;
    };
    const action = (id: string, operation: string) => app.request(`${base}/patch-proposals/${id}/${operation}`, { method: 'POST', headers });
    const first = await propose();
    writeFileSync(join(root, 'src', 'AGENTS.md'), 'Changed source guidance');
    assert.equal((await action(first, 'approve')).status, 409);
    const second = await propose();
    assert.equal((await action(second, 'approve')).status, 201);
    writeFileSync(join(root, 'AGENTS.md'), 'Changed root guidance');
    assert.equal((await action(second, 'apply')).status, 409);
    assert.equal(readFileSync(join(root, 'src', 'app.ts'), 'utf8'), 'export const value = 1;');
    const third = await propose();
    assert.equal((await action(third, 'approve')).status, 201);
    assert.equal((await action(third, 'apply')).status, 200);
    assert.equal(readFileSync(join(root, 'src', 'app.ts'), 'utf8'), 'export const value = 2;');
    const legacy = store.createPatchProposal(project.id, task.id, 'src/app.ts', 'export const value = 2;', 'export const value = 3;', new Date(Date.now() + 60_000).toISOString());
    assert.equal((await action(legacy.id, 'approve')).status, 409, 'unbound legacy proposals require a new review');
  } finally {
    app.dispose(); store.close();
    if (previousRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previousRoot;
    rmSync(root, { recursive: true, force: true });
  }
});

test('legacy direct write approval is bound to the current guidance at agent dispatch', { skip: !nativeAvailable }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-guidance-tool-'));
  writeFileSync(join(root, 'AGENTS.md'), 'Initial guidance');
  writeFileSync(join(root, 'README.md'), 'old content');
  const store = new Store(':memory:'), registry = new ModelRegistry([]);
  try {
    const project = store.createProject('Guided tool'), task = store.createTask(project.id, 'Update readme');
    store.transitionTask(project.id, task.id, 0, 'running');
    const identity = (await captureWorkspaceDirectoryIdentity(root))!;
    const harness = new Harness(store, registry, root, undefined, undefined, loadNativeWorkspaceAddon());
    const { capability, addon } = await harness.openNativeWorkspaceAccess(identity);
    try {
      const { ToolRegistry, registerWorkspacePatchTool } = await import('../src/tools.js');
      const tools = new ToolRegistry(store);
      const fingerprint = workspaceInstructionFingerprint(await captureWorkspaceInstructions(identity, capability, addon, 'README.md', new AbortController().signal));
      const approval = store.grantApproval(project.id, task.id, 'workspace.write', new Date(Date.now() + 60_000).toISOString(),
        'README.md', sha256('old content'), sha256('new content'), fingerprint);
      const check = (id: string, approvalId: string, details: { path: string; originalSha256: string; updatedSha256: string; instructionFingerprint?: string }) =>
        !!details.instructionFingerprint && store.hasApprovalId(id, approvalId, 'workspace.write', details.path, details.originalSha256, details.updatedSha256, details.instructionFingerprint);
      registerWorkspacePatchTool(tools, root, async (details, id) => check(id, details.approvalId, details), identity, { capability, addon }, check);
      writeFileSync(join(root, 'AGENTS.md'), 'Updated guidance');
      await assert.rejects(tools.invoke(project.id, task.id, 'workspace.applyPatch', { path: 'README.md', expectedSha256: sha256('old content'),
        content: 'new content', approvalId: approval }, 'guided-write', { projectId: project.id, scopes: ['workspace.write'],
        expiresAt: new Date(Date.now() + 60_000).toISOString() }, new AbortController().signal), /APPROVAL_REQUIRED/u);
      assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), 'old content');
    } finally { capability.close?.(); }
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('local agent receives applicable guidance before it can save a patch proposal', { skip: !nativeAvailable }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-guidance-agent-'));
  writeFileSync(join(root, 'AGENTS.md'), 'Use explicit return types.');
  writeFileSync(join(root, 'app.ts'), 'export const value = 1;');
  const store = new Store(':memory:');
  let turns = 0;
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
      const body = JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }> };
      if (turns === 1) assert.ok(body.messages.some(message => message.role === 'tool' && message.content.includes('Use explicit return types.')));
      const name = turns++ < 2 ? 'workspace_proposePatch' : 'task_recordCompletion';
      const args = name === 'workspace_proposePatch' ? { path: 'app.ts', expectedSha256: sha256('export const value = 1;'), content: 'export const value = 2;' } : { evidence: 'Saved a proposal for review.' };
      return Response.json({ choices: [{ message: { tool_calls: [{ id: `call-${turns}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });
    }) as typeof fetch);
  try {
    const project = store.createProject('Guided agent');
    const task = store.createTask(project.id, 'Propose updating app.ts');
    const harness = new Harness(store, registry, root, undefined, undefined, loadNativeWorkspaceAddon());
    await harness.runNext(project.id, { privacy: 'local-only', workspaceRoot: root }, () => {});
    assert.equal(turns, 3);
    const proposal = store.db.prepare('SELECT id FROM patch_proposals WHERE task_id=?').get(task.id) as { id: string } | undefined;
    assert.ok(proposal);
    assert.match(store.getPatchInstructionFingerprint(project.id, proposal.id) ?? '', /^[a-f0-9]{64}$/u);
    assert.equal(readFileSync(join(root, 'app.ts'), 'utf8'), 'export const value = 1;');
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('workspace approvals and patch lifecycle are bound to the persisted task root', { skip: !nativeAvailable }, async () => {
  const parent = mkdtempSync(join(tmpdir(), 'echa-task-workspace-'));
  const selected = join(parent, 'selected');
  mkdirSync(selected);
  writeFileSync(join(parent, 'README.md'), 'old content');
  writeFileSync(join(selected, 'README.md'), 'old content');

  const previousRoot = process.env.ECHA_WORKSPACE_ROOT;
  const token = randomBytes(32).toString('hex');
  const store = new Store(':memory:');
  const registry = new ModelRegistry([]);
  const harness = new Harness(store, registry, parent, undefined, undefined, loadNativeWorkspaceAddon());
  const app = createApi(store, token, registry, undefined, harness);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

  try {
    process.env.ECHA_WORKSPACE_ROOT = parent;
    const project = store.createProject('Task workspace binding');
    const task = store.createTask(project.id, 'Edit the selected project file');
    store.transitionTask(project.id, task.id, 0, 'running');
    const identity = await captureWorkspaceDirectoryIdentity(selected);
    assert.ok(identity);
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);

    const proposal = store.createPatchProposal(project.id, task.id, 'README.md', 'old content', 'new content',
      new Date(Date.now() + 60_000).toISOString(), await guidanceFingerprint(harness, identity));
    const base = `/v1/projects/${project.id}`;
    const review = await app.request(`${base}/patch-proposals/${proposal.id}`, { headers });
    assert.ok(Value.Check(patchReviewResponse, await review.json()));
    assert.equal(Value.Check(workspaceWriteApprovalInput, { path: 'README.md', originalSha256: 'bad', updatedSha256: proposal.updatedSha256 }), false);
    assert.equal(Value.Check(workspaceWriteRevocationResponse, { revoked: true }), false);
    const approved = await app.request(`${base}/patch-proposals/${proposal.id}/approve`, { method: 'POST', headers });
    assert.equal(approved.status, 201);
    assert.ok(Value.Check(workspaceWriteApprovalResponse, await approved.json()));

    const applied = await app.request(`${base}/patch-proposals/${proposal.id}/apply`, { method: 'POST', headers });
    assert.equal(applied.status, 200);
    assert.ok(Value.Check(patchApplyResponse, await applied.json()));
    assert.equal(readFileSync(join(selected, 'README.md'), 'utf8'), 'new content');
    assert.equal(readFileSync(join(parent, 'README.md'), 'utf8'), 'old content', 'same relative path outside the selected root must never be changed');

    const rollback = await app.request(`${base}/patch-proposals/${proposal.id}/rollback`, { method: 'POST', headers });
    assert.equal(rollback.status, 200);
    assert.ok(Value.Check(patchRollbackResponse, await rollback.json()));
    assert.equal(readFileSync(join(selected, 'README.md'), 'utf8'), 'old content');
    assert.equal(readFileSync(join(parent, 'README.md'), 'utf8'), 'old content');
    assert.equal(store.getPatchProposal(project.id, proposal.id)?.state, 'rolled-back');

    const recoveryProposal = store.createPatchProposal(project.id, task.id, 'README.md', 'old content', 'recovered content',
      new Date(Date.now() + 60_000).toISOString(), await guidanceFingerprint(harness, identity));
    const recoveryApproval = await app.request(`${base}/patch-proposals/${recoveryProposal.id}/approve`, { method: 'POST', headers });
    assert.equal(recoveryApproval.status, 201);
    const applyToken = store.claimPatchOperation(project.id, recoveryProposal.id, 'approved', 'applying');
    const nativeRoot = await harness.openNativeWorkspaceRoot(identity);
    try { await nativeRoot.replaceFile('README.md', recoveryProposal.originalSha256, Buffer.from('recovered content', 'utf8')); }
    finally { nativeRoot.close?.(); }
    store.settlePatchOperation(project.id, recoveryProposal.id, applyToken);
    const recoveredApply = await app.request(`${base}/patch-proposals/${recoveryProposal.id}/reconcile`, { method: 'POST', headers });
    assert.equal(recoveredApply.status, 200, 'restart recovery must reconcile a completed native replace before retrying');
    assert.equal(store.getPatchProposal(project.id, recoveryProposal.id)?.state, 'applied');

    const rollbackToken = store.claimPatchOperation(project.id, recoveryProposal.id, 'applied', 'rolling-back');
    const rollbackRoot = await harness.openNativeWorkspaceRoot(identity);
    try { await rollbackRoot.replaceFile('README.md', recoveryProposal.updatedSha256, Buffer.from('old content', 'utf8')); }
    finally { rollbackRoot.close?.(); }
    store.settlePatchOperation(project.id, recoveryProposal.id, rollbackToken);
    const recoveredRollback = await app.request(`${base}/patch-proposals/${recoveryProposal.id}/reconcile`, { method: 'POST', headers });
    assert.equal(recoveredRollback.status, 200, 'restart recovery must reconcile an already restored file');
    assert.equal(store.getPatchProposal(project.id, recoveryProposal.id)?.state, 'rolled-back');

    writeFileSync(join(parent, 'README.md'), 'global-only content');
    const grant = await app.request(`${base}/tasks/${task.id}/approvals/workspace-write`, {
      method: 'POST', headers,
      body: JSON.stringify({ path: 'README.md', originalSha256: sha256('old content'), updatedSha256: sha256('new content') }),
    });
    assert.equal(grant.status, 201, 'approval preconditions must be read from the task root, not the configured parent');
  } finally {
    app.dispose();
    store.close();
    if (previousRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT;
    else process.env.ECHA_WORKSPACE_ROOT = previousRoot;
    rmSync(parent, { recursive: true, force: true });
  }
});

test('patch API reconciles a native replace that committed before an injected response failure', { skip: !nativeAvailable }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-patch-uncertain-write-'));
  writeFileSync(join(root, 'README.md'), 'old content');
  const previousRoot = process.env.ECHA_WORKSPACE_ROOT;
  const token = randomBytes(32).toString('hex');
  const store = new Store(':memory:');
  const registry = new ModelRegistry([]);
  const baseAddon = loadNativeWorkspaceAddon()!;
  const afterWriteFailureAddon: NativeWorkspaceAddon = {
    CancellationToken: baseAddon.CancellationToken,
    openWorkspaceRoot(absoluteRoot, expectedDevice, expectedInode) {
      const capability = baseAddon.openWorkspaceRoot(absoluteRoot, expectedDevice, expectedInode);
      return {
        ...capability,
        replaceFile: async (path, expectedSha256, replacement, cancellation) => {
          await capability.replaceFile(path, expectedSha256, replacement, cancellation);
          throw new Error('injected response failure after native commit');
        },
      };
    },
  };
  const harness = new Harness(store, registry, root, undefined, undefined, afterWriteFailureAddon);
  const app = createApi(store, token, registry, undefined, harness);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    const project = store.createProject('Uncertain write recovery');
    const task = store.createTask(project.id, 'Apply an approved patch');
    store.transitionTask(project.id, task.id, 0, 'running');
    const identity = await captureWorkspaceDirectoryIdentity(root);
    assert.ok(identity);
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    const proposal = store.createPatchProposal(project.id, task.id, 'README.md', 'old content', 'new content',
      new Date(Date.now() + 60_000).toISOString(), await guidanceFingerprint(harness, identity));
    const base = `/v1/projects/${project.id}`;
    const approval = await app.request(`${base}/patch-proposals/${proposal.id}/approve`, { method: 'POST', headers });
    assert.equal(approval.status, 201);
    const applied = await app.request(`${base}/patch-proposals/${proposal.id}/apply`, { method: 'POST', headers });
    assert.equal(applied.status, 200, 'the API should reconcile actual file state after an uncertain post-write error');
    assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), 'new content');
    assert.equal(store.getPatchProposal(project.id, proposal.id)?.state, 'applied');
  } finally {
    app.dispose();
    store.close();
    if (previousRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT;
    else process.env.ECHA_WORKSPACE_ROOT = previousRoot;
    rmSync(root, { recursive: true, force: true });
  }
});

test('rollback reconciles a committed native restore after a lost response, even after proposal expiry', { skip: !nativeAvailable }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-rollback-recovery-'));
  writeFileSync(join(root, 'README.md'), 'old content');
  const baseAddon = loadNativeWorkspaceAddon()!;
  let loseResponse = false;
  const addon: NativeWorkspaceAddon = { CancellationToken: baseAddon.CancellationToken,
    openWorkspaceRoot(path, device, inode) {
      const capability = baseAddon.openWorkspaceRoot(path, device, inode);
      return { ...capability, replaceFile: async (...args) => {
        const result = await capability.replaceFile(...args);
        if (loseResponse) throw new Error('lost response');
        return result;
      } };
    } };
  const previous = process.env.ECHA_WORKSPACE_ROOT, token = randomBytes(32).toString('hex');
  const store = new Store(':memory:'), registry = new ModelRegistry([]);
  const harness = new Harness(store, registry, root, undefined, undefined, addon);
  const app = createApi(store, token, registry, undefined, harness);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    const project = store.createProject('Rollback'), task = store.createTask(project.id, 'Change file');
    store.transitionTask(project.id, task.id, 0, 'running');
    const identity = (await captureWorkspaceDirectoryIdentity(root))!;
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    const proposal = store.createPatchProposal(project.id, task.id, 'README.md', 'old content', 'new content',
      new Date(Date.now() + 60_000).toISOString(), await guidanceFingerprint(harness, identity));
    const action = (op: string) => app.request(`/v1/projects/${project.id}/patch-proposals/${proposal.id}/${op}`, { method: 'POST', headers });
    assert.equal((await action('approve')).status, 201);
    assert.equal((await action('apply')).status, 200);
    store.db.prepare('UPDATE patch_proposals SET expires_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z', proposal.id);
    loseResponse = true;
    assert.equal((await action('rollback')).status, 200);
    assert.equal(store.getPatchProposal(project.id, proposal.id)?.state, 'rolled-back');
    assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), 'old content');
  } finally {
    app.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true });
  }
});
