import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { gitStatusResponse } from '../src/workspace-git-contracts.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectWorkspaceGit, parseWorkspaceGitStatus } from '../src/workspace-git-status.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { createWorkspaceGitApi } from '../src/workspace-git-api.js';
import { Store } from '../src/storage.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { prepareWorkspaceGitCommit } from '../src/workspace-git-prepare.js';

test('porcelain status hides private paths and detects all conflict codes', () => {
  const parsed = parseWorkspaceGitStatus(' M src/app.ts\0UU src/conflict.ts\0?? .env\0AA private/key.ts\0?? ../outside.ts\0');
  assert.deepEqual(parsed.entries.map(entry => [entry.path, entry.conflict]), [['src/app.ts', false], ['src/conflict.ts', true]]);
  assert.equal(parsed.conflicts, 2);
  assert.equal(parsed.hiddenEntries, 3);
  assert.throws(() => parseWorkspaceGitStatus('XX invalid\0'), /STATUS_INVALID/u);
});

test('real Git status preserves dirty files and rejects unsafe local filters', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-git-status-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, windowsHide: true, stdio: 'pipe' });
  try {
    git('init', '-b', 'main');
    writeFileSync(join(directory, 'app.ts'), 'export const value = 1;\n');
    git('add', '--', 'app.ts');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'Initial');
    writeFileSync(join(directory, 'app.ts'), 'export const value = 2;\n');
    writeFileSync(join(directory, 'unrelated.txt'), 'user work');
    writeFileSync(join(directory, '.env'), 'private');
    const identity = await captureWorkspaceDirectoryIdentity(directory);
    assert.ok(identity);
    const status = await inspectWorkspaceGit(identity, new AbortController().signal);
    assert.ok(Value.Check(gitStatusResponse, status));
    assert.equal(Value.Check(gitStatusResponse, { ...status, head: 'bad' }), false);
    assert.equal(status.branch, 'main');
    assert.match(status.head!, /^[a-f0-9]{40,64}$/u);
    assert.deepEqual(status.branches, ['main']);
    assert.equal(status.worktreeCount, 1);
    assert.ok(status.entries.some(entry => entry.path === 'app.ts' && entry.working === 'M'));
    assert.ok(status.entries.some(entry => entry.path === 'unrelated.txt'));
    assert.equal(status.hiddenEntries, 1);
    assert.equal(git('diff', '--name-only').toString().trim(), 'app.ts', 'inspection never stages or modifies files');
    git('config', 'filter.test.clean', 'echo unsafe');
    await assert.rejects(inspectWorkspaceGit(identity, new AbortController().signal), /GIT_UNSAFE_CONFIG/u);
    const aborted = new AbortController(); aborted.abort();
    await assert.rejects(inspectWorkspaceGit(identity, aborted.signal));
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('real Git status retains staged gitlinks despite submodule ignore configuration', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-git-gitlink-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, windowsHide: true, stdio: 'pipe' }).toString().trim();
  try {
    git('init', '-b', 'main');
    writeFileSync(join(directory, 'app.ts'), 'initial\n');
    git('add', '--', 'app.ts');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'Initial');
    const head = git('rev-parse', 'HEAD');
    git('config', 'diff.ignoreSubmodules', 'all');
    git('update-index', '--add', '--cacheinfo', `160000,${head},vendor-submodule`);
    const identity = await captureWorkspaceDirectoryIdentity(directory); assert.ok(identity);
    const status = await inspectWorkspaceGit(identity, new AbortController().signal);
    assert.ok(Value.Check(gitStatusResponse, status));
    assert.equal(Value.Check(gitStatusResponse, { ...status, head: 'bad' }), false);
    assert.equal(status.stagedEntries, 1);
    assert.ok(status.entries.some(entry => entry.path === 'vendor-submodule' && entry.index === 'A'));
    assert.match(git('ls-files', '--stage', '--', 'vendor-submodule'), /^160000 /u);
    assert.equal(git('rev-parse', 'HEAD'), head);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('Git API scopes requests to an existing project task before opening a workspace', async () => {
  const store = new Store(':memory:');
  let opens = 0;
  const app = createWorkspaceGitApi(store, async () => { opens++; throw new Error('unavailable'); });
  try {
    const project = store.createProject('Project'); const other = store.createProject('Other');
    const task = store.createTask(project.id, 'Task');
    const route = `/v1/projects/${project.id}/tasks/${task.id}/workspace/git-status`;
    assert.equal((await app.request(`/v1/projects/${other.id}/tasks/${task.id}/workspace/git-status`)).status, 404);
    assert.equal((await app.request(route + '?path=elsewhere')).status, 400);
    assert.equal(opens, 0);
    assert.equal((await app.request(route)).status, 503);
    assert.equal(opens, 1);
  } finally { store.close(); }
});

const addon = loadNativeWorkspaceAddon();
test('commit preparation accepts only exact agent patches and preserves unrelated dirty and staged work', { skip: !addon }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-git-prepare-'));
  const store = new Store(':memory:');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, windowsHide: true, stdio: 'pipe' });
  try {
    git('init', '-b', 'main');
    writeFileSync(join(directory, 'app.ts'), 'old\n');
    git('add', '--', 'app.ts');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'Initial');
    writeFileSync(join(directory, 'app.ts'), 'new\n');
    writeFileSync(join(directory, 'unrelated.ts'), 'user edit\n');
    const identity = await captureWorkspaceDirectoryIdentity(directory); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const project = store.createProject('Project'), task = store.createTask(project.id, 'Task');
      store.transitionTask(project.id, task.id, task.revision, 'running');
      const patch = store.createPatchProposal(project.id, task.id, 'app.ts', 'old\n', 'new\n', new Date(Date.now() + 60_000).toISOString());
      store.setPatchProposalState(project.id, patch.id, 'pending', 'applying');
      store.setPatchProposalApplied(project.id, patch.id, 'fixture');
      const signal = new AbortController().signal;
      const result = await prepareWorkspaceGitCommit(store, project.id, task.id, identity, capability, addon!, [patch.id], signal);
      assert.equal(result.files.length, 1);
      assert.equal(result.files[0]?.path, 'app.ts');
      assert.equal(result.indexUnmodified, true);
      assert.equal(git('diff', '--cached', '--name-only').toString().trim(), '');
      assert.equal(git('status', '--porcelain').toString().includes('unrelated.ts'), true);
      writeFileSync(join(directory, 'app.ts'), 'another user edit\n');
      await assert.rejects(prepareWorkspaceGitCommit(store, project.id, task.id, identity, capability, addon!, [patch.id], signal), /GIT_PATCH_CHANGED/u);
      writeFileSync(join(directory, 'app.ts'), 'new\n');
      git('add', '--', 'unrelated.ts');
      await assert.rejects(prepareWorkspaceGitCommit(store, project.id, task.id, identity, capability, addon!, [patch.id], signal), /CLEAN_INDEX/u);
      assert.equal(git('diff', '--cached', '--name-only').toString().trim(), 'unrelated.ts');
    } finally { capability.close?.(); }
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});
