import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { link, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { inspectWorkspaceGitWorktrees, parseWorkspaceGitWorktrees } from '../src/workspace-git-worktrees.js';
import { inspectWorkspaceGit } from '../src/workspace-git-status.js';
import { gitWorktreesResponse } from '../src/workspace-git-contracts.js';
import { createWorkspaceGitApi } from '../src/workspace-git-api.js';
import { Store } from '../src/storage.js';

test('worktree porcelain withholds paths and reasons and rejects malformed input', () => {
  const head = 'a'.repeat(40);
  const result = parseWorkspaceGitWorktrees(`worktree /private/one\0HEAD ${head}\0branch refs/heads/main\0\0worktree /private/two\0HEAD ${head}\0detached\0locked sensitive reason\0prunable private reason\0\0`, '/private/one');
  assert.ok(Value.Check(gitWorktreesResponse, result));
  assert.equal(result.worktrees[0]?.current, true);
  assert.equal(result.worktrees[1]?.locked, true);
  assert.equal(result.worktrees[1]?.prunable, true);
  assert.doesNotMatch(JSON.stringify(result), /private|sensitive/u);
  assert.throws(() => parseWorkspaceGitWorktrees('worktree /x\0HEAD invalid\0\0', '/x'));
  assert.throws(() => parseWorkspaceGitWorktrees('garbage', '/x'));
});

test('real registered worktrees are read without modifying dirty files or disclosing paths', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-worktree-inventory-'));
  const workspace = join(root, 'main'), linked = join(root, 'private-linked');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: workspace, windowsHide: true, stdio: 'pipe' }).toString().trim();
  try {
    await mkdir(workspace);
    git('init', '-b', 'main');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-m', 'Initial');
    git('worktree', 'add', '--detach', linked, 'HEAD');
    git('worktree', 'lock', '--reason', 'private reason', linked);
    await writeFile(join(workspace, 'unrelated.txt'), 'keep main');
    await writeFile(join(linked, 'unrelated.txt'), 'keep linked');
    const identity = await captureWorkspaceDirectoryIdentity(workspace); assert.ok(identity);
    const signal = new AbortController().signal;
    const result = await inspectWorkspaceGitWorktrees(identity, signal);
    assert.ok(Value.Check(gitWorktreesResponse, result));
    assert.equal(result.worktrees.length, 2);
    assert.equal(result.worktrees.filter(item => item.current).length, 1);
    assert.equal(result.worktrees.filter(item => item.locked && item.detached).length, 1);
    assert.doesNotMatch(JSON.stringify(result), /private-linked|private reason/u);
    assert.equal(await readFile(join(workspace, 'unrelated.txt'), 'utf8'), 'keep main');
    assert.equal(await readFile(join(linked, 'unrelated.txt'), 'utf8'), 'keep linked');
    const abort = new AbortController(); abort.abort();
    await assert.rejects(inspectWorkspaceGitWorktrees(identity, abort.signal));
    // A hard-linked administration file can redirect metadata outside the repository.
    const adminFile = join(workspace, '.git', 'worktrees', 'private-linked', 'locked');
    await link(adminFile, join(root, 'linked-admin-file'));
    await assert.rejects(inspectWorkspaceGitWorktrees(identity, signal), /WORKSPACE_GIT_UNAVAILABLE/u);
    await assert.rejects(inspectWorkspaceGit(identity, signal), /WORKSPACE_GIT_UNAVAILABLE/u);
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }); }
});

test('worktree inventory endpoint enforces task scope and rejects query inputs', async () => {
  const store = new Store(':memory:'); let opens = 0;
  try {
    const project = store.createProject('Project'), other = store.createProject('Other');
    const task = store.createTask(project.id, 'Task');
    const app = createWorkspaceGitApi(store, async () => { opens++; throw new Error('unavailable'); });
    const route = `/v1/projects/${project.id}/tasks/${task.id}/workspace/git-worktrees`;
    assert.equal((await app.request(route.replace(project.id, other.id))).status, 404);
    assert.equal((await app.request(route + '?path=elsewhere')).status, 400);
    assert.equal(opens, 0);
    assert.equal((await app.request(route)).status, 503);
  } finally { store.close(); }
});
