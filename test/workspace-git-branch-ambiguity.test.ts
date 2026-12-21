import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { inspectWorkspaceGit } from '../src/workspace-git-status.js';
import { prepareWorkspaceGitCommit } from '../src/workspace-git-prepare.js';
import { executeWorkspaceGitCommit } from '../src/workspace-git-commit.js';
import { Store } from '../src/storage.js';

const addon = loadNativeWorkspaceAddon();
test('same-named branch and tag do not change the branch identity of an approved checkpoint', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-branch-tag-'));
  const store = new Store(':memory:');
  const git = (...args: string[]) => execFileSync('git', [
    '-c', 'core.hooksPath=' + join(root, 'no-hooks'), '-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.invalid', ...args
  ], { cwd: root, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try {
    git('init', '-b', 'main');
    writeFileSync(join(root, 'app.ts'), 'old\n');
    git('add', '--', 'app.ts'); git('commit', '-m', 'Initial');
    const original = git('rev-parse', 'HEAD');
    git('tag', 'main', original);
    writeFileSync(join(root, 'app.ts'), 'new\n');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const signal = new AbortController().signal;
    assert.equal((await inspectWorkspaceGit(identity, signal)).branch, 'main');
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const project = store.createProject('Branch fixture'), task = store.createTask(project.id, 'Reviewed edit');
      store.transitionTask(project.id, task.id, task.revision, 'running');
      const patch = store.createPatchProposal(project.id, task.id, 'app.ts', 'old\n', 'new\n', new Date(Date.now() + 60_000).toISOString());
      store.setPatchProposalState(project.id, patch.id, 'pending', 'applying');
      store.setPatchProposalApplied(project.id, patch.id, 'fixture');
      const preview = await prepareWorkspaceGitCommit(store, project.id, task.id, identity, capability, addon!, [patch.id], signal);
      const result = await executeWorkspaceGitCommit(store, {
        projectId: project.id, taskId: task.id, identity, patchIds: [patch.id], fingerprint: preview.fingerprint,
        message: 'Reviewed edit', expiresAt: Date.now() + 300_000
      }, identity, capability, addon!, signal);
      assert.equal(result.status, 'committed');
      assert.notEqual(git('rev-parse', 'refs/heads/main'), original);
      assert.equal(git('rev-parse', 'refs/tags/main'), original);
      assert.equal(readFileSync(join(root, 'app.ts'), 'utf8'), 'new\n');
      assert.equal(git('diff', '--cached', '--name-only'), '');
    } finally { capability.close?.(); }
  } finally { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
