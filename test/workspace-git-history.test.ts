import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { isGitHistoryDate, readWorkspaceGitHistory } from '../src/workspace-git-history.js';
import { gitHistoryResponse } from '../src/workspace-git-contracts.js';
import { createWorkspaceGitApi } from '../src/workspace-git-api.js';
import { Store } from '../src/storage.js';

test('Git history accepts both UTC and numeric ISO offsets', () => {
  assert.equal(isGitHistoryDate('2026-12-21T00:00:00Z'), true);
  assert.equal(isGitHistoryDate('2026-12-21T00:00:00+05:30'), true);
  assert.equal(isGitHistoryDate('2026-12-21T00:00:00-08:00'), true);
  assert.equal(isGitHistoryDate('2026-12-21T00:00:00'), false);
  assert.equal(isGitHistoryDate('2026-12-21T00:00:00Z\n'), false);
});

test('real Git history pages stay bound to HEAD and preserve the working tree', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-git-history-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, windowsHide: true, stdio: 'pipe',
    env: { ...process.env, GIT_AUTHOR_DATE: '2026-12-21T00:00:00Z', GIT_COMMITTER_DATE: '2026-12-21T00:00:00Z' } }).toString().trim();
  try {
    git('init', '-b', 'main');
    for (let i = 0; i < 23; i++) git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-m', `Change ${i}`);
    writeFileSync(join(directory, 'user.txt'), 'unrelated work');
    const identity = await captureWorkspaceDirectoryIdentity(directory); assert.ok(identity);
    const signal = new AbortController().signal;
    const first = await readWorkspaceGitHistory(identity, signal);
    assert.ok(Value.Check(gitHistoryResponse, first));
    assert.equal(first.commits.length, 20); assert.equal(first.nextOffset, 20);
    assert.equal(first.commits[0]?.subject, 'Change 22'); assert.equal(first.commits[0]?.hash, first.head);
    const second = await readWorkspaceGitHistory(identity, signal, 20, first.head);
    assert.equal(second.commits.length, 3); assert.equal(second.nextOffset, null);
    assert.equal(new Set([...first.commits, ...second.commits].map(commit => commit.hash)).size, 23);
    await assert.rejects(readWorkspaceGitHistory(identity, signal, 20), /GIT_HISTORY_INVALID/u);
    await assert.rejects(readWorkspaceGitHistory(identity, signal, 1, first.head), /GIT_HISTORY_INVALID/u);
    const abort = new AbortController(); abort.abort();
    await assert.rejects(readWorkspaceGitHistory(identity, abort.signal));
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-m', 'New head');
    await assert.rejects(readWorkspaceGitHistory(identity, signal, 20, first.head), /GIT_HISTORY_CHANGED/u);
    assert.match(git('status', '--porcelain'), /user\.txt/u);
    writeFileSync(join(directory, '.git', 'shallow'), first.head + '\n');
    await assert.rejects(readWorkspaceGitHistory(identity, signal), /WORKSPACE_GIT_UNAVAILABLE/u);
    unlinkSync(join(directory, '.git', 'shallow'));
    git('config', 'include.path', 'unsafe');
    await assert.rejects(readWorkspaceGitHistory(identity, signal), /WORKSPACE_GIT_UNAVAILABLE/u);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('history API checks task scope and rejects malformed query parameters', async () => {
  const store = new Store(':memory:'); let opens = 0;
  try {
    const project = store.createProject('Project'), other = store.createProject('Other');
    const task = store.createTask(project.id, 'Task');
    const app = createWorkspaceGitApi(store, async () => { opens++; throw new Error('unavailable'); });
    const route = `/v1/projects/${project.id}/tasks/${task.id}/workspace/git-history`;
    assert.equal((await app.request(route.replace(project.id, other.id))).status, 404);
    for (const query of ['?offset=-1', '?offset=01', '?offset=20&offset=40', '?head=bad', '?path=other']) {
      assert.equal((await app.request(route + query)).status, 400);
    }
    assert.equal(opens, 0);
    assert.equal((await app.request(route)).status, 503);
  } finally { store.close(); }
});
