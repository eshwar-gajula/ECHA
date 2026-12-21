import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { gitPrepareInput, gitApproveInput, gitCommitInput, gitPrepareResponse, gitApproveResponse, gitRevokeResponse, gitCommitResponse } from '../src/workspace-git-contracts.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { Store } from '../src/storage.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { prepareWorkspaceGitCommit } from '../src/workspace-git-prepare.js';
import { inspectWorkspaceGit } from '../src/workspace-git-status.js';
import { executeWorkspaceGitCommit, validCommitMessage, WorkspaceGitCommitApprovals } from '../src/workspace-git-commit.js';
import { createWorkspaceGitApi } from '../src/workspace-git-api.js';
import { setProjectPermissions } from '../src/project-permissions.js';

const addon = loadNativeWorkspaceAddon();

test('Git publication cannot fall back to an ancestor repository when workspace metadata changes', { skip: !addon }, async () => {
  const parent = mkdtempSync(join(tmpdir(), 'echa-git-ancestor-'));
  const workspace = join(parent, 'nested');
  const store = new Store(':memory:');
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, windowsHide: true, stdio: 'pipe' }).toString().trim();
  try {
    git(parent, 'init', '-b', 'main');
    writeFileSync(join(parent, 'app.ts'), 'old\n');
    git(parent, 'add', '--', 'app.ts');
    git(parent, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'Initial');
    const initial = git(parent, 'rev-parse', 'HEAD');
    git(parent, 'clone', '--no-hardlinks', '--', parent, workspace);
    writeFileSync(join(workspace, 'app.ts'), 'new\n');
    const identity = await captureWorkspaceDirectoryIdentity(workspace); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    const headPath = join(workspace, '.git', 'HEAD');
    const backupHead = join(workspace, '.git', 'HEAD.saved');
    try {
      const project = store.createProject('Project'), task = store.createTask(project.id, 'Task');
      store.transitionTask(project.id, task.id, task.revision, 'running');
      const patch = store.createPatchProposal(project.id, task.id, 'app.ts', 'old\n', 'new\n', new Date(Date.now() + 60_000).toISOString());
      store.setPatchProposalState(project.id, patch.id, 'pending', 'applying');
      store.setPatchProposalApplied(project.id, patch.id, 'fixture');
      const signal = new AbortController().signal;
      const prepared = await prepareWorkspaceGitCommit(store, project.id, task.id, identity, capability, addon!, [patch.id], signal);
      try {
        const result = await executeWorkspaceGitCommit(store, { projectId: project.id, taskId: task.id, identity, patchIds: [patch.id],
          fingerprint: prepared.fingerprint, message: 'Reviewed change', expiresAt: Date.now() + 300_000 }, identity, capability, addon!, signal,
        { beforeRefUpdate: async () => { renameSync(headPath, backupHead); } });
        assert.equal(result.status, 'uncertain');
      } finally { if (existsSync(backupHead)) renameSync(backupHead, headPath); }
      assert.equal(git(parent, 'rev-parse', 'HEAD'), initial);
      assert.equal(git(workspace, 'rev-parse', 'HEAD'), initial);
      assert.equal(git(workspace, 'diff', '--cached', '--name-only'), '');
      assert.equal(readFileSync(join(workspace, 'app.ts'), 'utf8'), 'new\n');
    } finally { capability.close?.(); }
  } finally { store.close(); rmSync(parent, { recursive: true, force: true }); }
});

test('reviewed new files enter an isolated Git checkpoint without staging unrelated work', { skip: !addon }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-git-create-'));
  const store = new Store(':memory:');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, windowsHide: true, stdio: 'pipe' }).toString().trim();
  try {
    git('init', '-b', 'main');
    writeFileSync(join(directory, 'existing.ts'), 'original\n');
    git('add', '--', 'existing.ts');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'Initial');
    writeFileSync(join(directory, 'existing.ts'), 'user change\n');
    writeFileSync(join(directory, 'created.ts'), 'new content\n');
    const identity = await captureWorkspaceDirectoryIdentity(directory); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const project = store.createProject('Project'), task = store.createTask(project.id, 'Task');
      store.transitionTask(project.id, task.id, task.revision, 'running');
      const patch = store.createPatchProposal(project.id, task.id, 'created.ts', '', 'new content\n', new Date(Date.now() + 60_000).toISOString(), undefined, 'create');
      store.setPatchProposalState(project.id, patch.id, 'pending', 'applying');
      store.setPatchProposalApplied(project.id, patch.id, 'fixture');
      const signal = new AbortController().signal;
      const prepared = await prepareWorkspaceGitCommit(store, project.id, task.id, identity, capability, addon!, [patch.id], signal);
      const result = await executeWorkspaceGitCommit(store, { projectId: project.id, taskId: task.id, identity, patchIds: [patch.id],
        fingerprint: prepared.fingerprint, message: 'Add reviewed file', expiresAt: Date.now() + 300_000 }, identity, capability, addon!, signal);
      assert.equal(result.status, 'committed');
      assert.equal(git('show', 'HEAD:created.ts'), 'new content');
      assert.equal(git('show', 'HEAD:existing.ts'), 'original');
      assert.equal(git('diff', '--cached', '--name-only'), '');
      assert.equal(readFileSync(join(directory, 'existing.ts'), 'utf8'), 'user change\n');
    } finally { capability.close?.(); }
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('Git commit approvals are bounded, scoped, expiring and one-use', () => {
  let now = 100;
  const approvals = new WorkspaceGitCommitApprovals(() => now);
  const input = { projectId: 'p', taskId: 't', identity: { path: '/workspace', device: '1', inode: '2' },
    patchIds: ['patch'], fingerprint: 'a'.repeat(64), message: 'Reviewed change' };
  assert.equal(validCommitMessage('bad\nmessage'), false);
  assert.equal(validCommitMessage(['password', '=', 'synthetic-fixture'].join('')), false);
  const id = approvals.issue(input);
  assert.throws(() => approvals.consume(id, 'other', 't'), /INVALID/u);
  assert.equal(approvals.consume(id, 'p', 't').message, input.message);
  assert.throws(() => approvals.consume(id, 'p', 't'), /INVALID/u);
  const revoked = approvals.issue(input);
  assert.equal(approvals.revoke(revoked, 'other', 't'), false);
  assert.equal(approvals.revoke(revoked, 'p', 't'), true);
  assert.throws(() => approvals.consume(revoked, 'p', 't'), /INVALID/u);
  const expired = approvals.issue(input);
  now += 300_000;
  assert.throws(() => approvals.consume(expired, 'p', 't'), /INVALID/u);
});

test('approved Git checkpoint preserves unrelated work, suppresses hooks, and reports post-ref failure as uncertain',
  { skip: !addon }, async () => {
    const directory = mkdtempSync(join(tmpdir(), 'echa-git-commit-test-'));
    const store = new Store(':memory:');
    const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, windowsHide: true, stdio: 'pipe' }).toString().trim();
    try {
      git('init', '-b', 'main');
      writeFileSync(join(directory, 'app.ts'), 'old\n');
      writeFileSync(join(directory, 'other.ts'), 'unchanged\n');
      git('add', '--', 'app.ts', 'other.ts');
      git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'Initial');
      const originalHead = git('rev-parse', 'HEAD');
      writeFileSync(join(directory, 'app.ts'), 'new\n');
      writeFileSync(join(directory, 'other.ts'), 'user change\n');
      // A hook path configured by the repository must never execute.
      writeFileSync(join(directory, '.git', 'hooks', 'reference-transaction'), '#!/bin/sh\necho ran > hook-ran\nexit 1\n', { mode: 0o755 });
      const identity = await captureWorkspaceDirectoryIdentity(directory); assert.ok(identity);
      const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
      try {
        const project = store.createProject('Project'), task = store.createTask(project.id, 'Task');
        store.transitionTask(project.id, task.id, task.revision, 'running');
        const patch = store.createPatchProposal(project.id, task.id, 'app.ts', 'old\n', 'new\n', new Date(Date.now() + 60_000).toISOString());
        store.setPatchProposalState(project.id, patch.id, 'pending', 'applying');
        store.setPatchProposalApplied(project.id, patch.id, 'fixture');
        const signal = new AbortController().signal;
        const prepared = await prepareWorkspaceGitCommit(store, project.id, task.id, identity, capability, addon!, [patch.id], signal);
        assert.equal(prepared.branch, 'main');
        const approval = { projectId: project.id, taskId: task.id, identity, patchIds: [patch.id], fingerprint: prepared.fingerprint,
          message: 'Reviewed checkpoint', expiresAt: Date.now() + 300_000 };
        // Equal commit IDs do not imply equal approval targets.
        const withoutHooks = ['-c', 'core.hooksPath=' + join(directory, '.git', 'no-hooks')];
        git(...withoutHooks, 'switch', '-c', 'unreviewed');
        const otherBranch = await prepareWorkspaceGitCommit(store, project.id, task.id, identity, capability, addon!, [patch.id], signal);
        assert.equal(otherBranch.head, prepared.head);
        assert.notEqual(otherBranch.fingerprint, prepared.fingerprint);
        await assert.rejects(executeWorkspaceGitCommit(store, approval, identity, capability, addon!, signal), /GIT_APPROVAL_STALE/u);
        assert.equal(git('rev-parse', 'refs/heads/unreviewed'), originalHead);
        git(...withoutHooks, 'switch', '--detach', originalHead);
        await assert.rejects(prepareWorkspaceGitCommit(store, project.id, task.id, identity, capability, addon!, [patch.id], signal), /CLEAN_INDEX/u);
        git(...withoutHooks, 'switch', 'main');
        // Git's --ignore-submodules=all hides staged gitlinks. A local ignore
        // setting must never let a user-staged gitlink enter the approved commit.
        git('config', 'diff.ignoreSubmodules', 'all');
        git('update-index', '--add', '--cacheinfo', `160000,${originalHead},vendor-submodule`);
        await assert.rejects(executeWorkspaceGitCommit(store, approval, identity, capability, addon!, signal), /CLEAN_INDEX/u);
        assert.equal(git('rev-parse', 'HEAD'), originalHead);
        assert.match(git('ls-files', '--stage', '--', 'vendor-submodule'), /^160000 /u);
        git('update-index', '--force-remove', '--', 'vendor-submodule');
        setProjectPermissions(store.db, project.id, { workspaceWrites: 'disabled', terminal: 'enabled', revision: 0 });
        await assert.rejects(executeWorkspaceGitCommit(store, approval, identity, capability, addon!, signal), /PROJECT_PERMISSION_DENIED/u);
        assert.equal(git('rev-parse', 'HEAD'), originalHead);
        setProjectPermissions(store.db, project.id, { workspaceWrites: 'approval-required', terminal: 'enabled', revision: 1 });
        const lockPath = join(directory, '.git', 'index.lock');
        writeFileSync(lockPath, 'another process owns this lock');
        await assert.rejects(executeWorkspaceGitCommit(store, approval, identity, capability, addon!, signal), /GIT_INDEX_LOCKED/u);
        assert.equal(readFileSync(lockPath, 'utf8'), 'another process owns this lock');
        unlinkSync(lockPath);
        await assert.rejects(executeWorkspaceGitCommit(store, { ...approval, fingerprint: '0'.repeat(64) }, identity, capability, addon!, signal), /GIT_APPROVAL_STALE/u);
        assert.equal(git('rev-parse', 'HEAD'), originalHead);
        const result = await executeWorkspaceGitCommit(store, approval, identity, capability, addon!, signal,
          { afterRefUpdate: async () => { throw new Error('simulated interruption'); } });
        assert.equal(result.status, 'uncertain');
        assert.ok(result.commit);
        const observed = await inspectWorkspaceGit(identity, signal);
        assert.equal(observed.head, result.commit, 'read-only status can identify the candidate after ref publication');
        assert.ok(observed.stagedEntries > 0, 'the old index still requires inspection');
        assert.notEqual(git('rev-parse', 'HEAD'), originalHead);
        assert.equal(existsSync(join(directory, 'hook-ran')), false);
        assert.equal(existsSync(join(directory, '.git', 'index.lock')), false);
        assert.equal(git('show', 'HEAD:app.ts'), 'new');
        assert.equal(git('show', 'HEAD:other.ts'), 'unchanged');
        assert.equal(readFileSync(join(directory, 'other.ts'), 'utf8'), 'user change\n');
        assert.equal(git('diff', '--cached', '--name-only'), 'app.ts', 'uncertain publication leaves original index intact');
      } finally { capability.close?.(); }
    } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
  });

test('Git approval API commits only reviewed patches, revokes approvals, and rejects replay', { skip: !addon }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-git-commit-api-'));
  const store = new Store(':memory:');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, windowsHide: true, stdio: 'pipe' }).toString().trim();
  try {
    git('init', '-b', 'main');
    writeFileSync(join(directory, 'app.ts'), 'old\n');
    writeFileSync(join(directory, 'other.ts'), 'initial\n');
    git('add', '--', 'app.ts', 'other.ts');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'Initial');
    const initial = git('rev-parse', 'HEAD');
    writeFileSync(join(directory, 'app.ts'), 'new\n');
    writeFileSync(join(directory, 'other.ts'), 'user edit\n');
    const identity = await captureWorkspaceDirectoryIdentity(directory); assert.ok(identity);
    const project = store.createProject('Project'), otherProject = store.createProject('Other');
    const task = store.createTask(project.id, 'Task');
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const patch = store.createPatchProposal(project.id, task.id, 'app.ts', 'old\n', 'new\n', new Date(Date.now() + 60_000).toISOString());
    store.setPatchProposalState(project.id, patch.id, 'pending', 'applying');
    store.setPatchProposalApplied(project.id, patch.id, 'fixture');
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    let prepared: Awaited<ReturnType<typeof prepareWorkspaceGitCommit>>;
    try { prepared = await prepareWorkspaceGitCommit(store, project.id, task.id, identity, capability, addon!, [patch.id], new AbortController().signal); }
    finally { capability.close?.(); }
    const app = createWorkspaceGitApi(store, async () => ({ identity, addon: addon!, capability: addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode) }));
    const base = `/v1/projects/${project.id}/tasks/${task.id}/workspace`;
    const post = (path: string, body: unknown) => app.request(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const request = { patchIds: [patch.id], fingerprint: prepared.fingerprint, message: 'Reviewed checkpoint' };
    assert.ok(Value.Check(gitPrepareInput, { patchIds: [patch.id] }));
    assert.ok(Value.Check(gitApproveInput, request));
    assert.ok(Value.Check(gitPrepareResponse, prepared));
    assert.equal(Value.Check(gitApproveInput, { ...request, patchIds: [patch.id, patch.id] }), false);
    assert.equal(Value.Check(gitCommitInput, { approvalId: 'invalid' }), false);
    assert.equal((await post('/git-commit-approvals', { ...request, fingerprint: '0'.repeat(64) })).status, 409);
    assert.equal((await post('/git-commit-approvals', { ...request, extra: true })).status, 400);
    const issue = async () => {
      const response = await post('/git-commit-approvals', request); assert.equal(response.status, 201);
      const result = await response.json() as { approvalId: string };
      assert.ok(Value.Check(gitApproveResponse, result));
      return result.approvalId;
    };
    const revoked = await issue();
    const revoke = await app.request(base + '/git-commit-approvals/' + revoked, { method: 'DELETE' });
    const revokedResult = await revoke.json();
    assert.ok(Value.Check(gitRevokeResponse, revokedResult));
    assert.deepEqual(revokedResult, { revoked: true });
    assert.equal((await post('/git-commit', { approvalId: revoked })).status, 403);
    const approvalId = await issue();
    const wrong = await app.request(`/v1/projects/${otherProject.id}/tasks/${task.id}/workspace/git-commit`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ approvalId })
    });
    assert.equal(wrong.status, 404);
    const response = await post('/git-commit', { approvalId }); assert.equal(response.status, 200);
    const result = await response.json() as { status: string; commit: string };
    assert.ok(Value.Check(gitCommitResponse, result));
    assert.equal(result.status, 'committed');
    assert.equal(result.commit, git('rev-parse', 'HEAD'));
    assert.notEqual(result.commit, initial);
    assert.equal(git('show', 'HEAD:app.ts'), 'new');
    assert.equal(git('show', 'HEAD:other.ts'), 'initial');
    assert.equal(git('diff', '--cached', '--name-only'), '');
    assert.equal(git('diff', '--name-only'), 'other.ts');
    assert.equal(readFileSync(join(directory, 'other.ts'), 'utf8'), 'user edit\n');
    assert.equal((await post('/git-commit', { approvalId })).status, 403);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});
