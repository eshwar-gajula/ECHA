import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Value } from 'typebox/value';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { readWorkspaceGitCommitFiles } from '../src/workspace-git-commit-files.js';
import { gitCommitFilesResponse } from '../src/workspace-git-contracts.js';
import { createWorkspaceGitApi } from '../src/workspace-git-api.js';
import { Store } from '../src/storage.js';

test('real Git commit inspection binds reachable commits to HEAD and withholds private paths', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-git-commit-files-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, windowsHide: true, stdio: 'pipe' }).toString().trim();
  try {
    git('init', '-b', 'main');
    git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
    writeFileSync(join(directory, 'app.ts'), 'export const value = 1;\n');
    writeFileSync(join(directory, '.env'), 'fixture-only');
    git('add', '.'); git('commit', '-m', 'Initial');
    const first = git('rev-parse', 'HEAD');
    writeFileSync(join(directory, 'app.ts'), 'export const value = 2;\n');
    writeFileSync(join(directory, 'new.ts'), 'export const other = true;\n');
    git('add', '.'); git('commit', '-m', 'Update');
    const head = git('rev-parse', 'HEAD');
    writeFileSync(join(directory, 'local.txt'), 'unrelated work');
    const identity = await captureWorkspaceDirectoryIdentity(directory); assert.ok(identity);
    const signal = new AbortController().signal;
    const initial = await readWorkspaceGitCommitFiles(identity, signal, first, head);
    assert.ok(Value.Check(gitCommitFilesResponse, initial));
    assert.equal(initial.firstParent, null); assert.equal(initial.withheld, 1);
    assert.deepEqual(initial.files, [{ path: 'app.ts', status: 'A' }]);
    const update = await readWorkspaceGitCommitFiles(identity, signal, head, head);
    assert.equal(update.firstParent, first);
    assert.deepEqual(update.files, [{ path: 'app.ts', status: 'M' }, { path: 'new.ts', status: 'A' }]);
    await assert.rejects(readWorkspaceGitCommitFiles(identity, signal, '0'.repeat(40), head), /GIT_COMMIT_NOT_IN_HISTORY/u);
    await assert.rejects(readWorkspaceGitCommitFiles(identity, signal, first, first), /GIT_HISTORY_CHANGED/u);
    await assert.rejects(readWorkspaceGitCommitFiles(identity, signal, '--all', head), /GIT_COMMIT_FILES_INVALID/u);
    const cancelled = new AbortController(); cancelled.abort();
    await assert.rejects(readWorkspaceGitCommitFiles(identity, cancelled.signal, first, head));
    assert.match(git('status', '--porcelain'), /local\.txt/u);
    git('config', 'include.path', 'unsafe');
    await assert.rejects(readWorkspaceGitCommitFiles(identity, signal, first, head), /WORKSPACE_GIT_UNAVAILABLE/u);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('commit file route rejects malformed requests and checks project task scope before opening', async () => {
  const store = new Store(':memory:'); let opens = 0;
  try {
    const project = store.createProject('Project'), other = store.createProject('Other');
    const task = store.createTask(project.id, 'Task');
    const app = createWorkspaceGitApi(store, async () => { opens++; throw new Error('unavailable'); });
    const path = `/v1/projects/${project.id}/tasks/${task.id}/workspace/git-commit-files`;
    const hash = 'a'.repeat(40), valid = `?commit=${hash}&head=${hash}`;
    assert.equal((await app.request(path.replace(project.id, other.id) + valid)).status, 404);
    for (const query of ['', '?commit=bad', valid + '&head=' + hash, valid + '&path=secret']) {
      assert.equal((await app.request(path + query)).status, 400);
    }
    assert.equal(opens, 0);
    assert.equal((await app.request(path + valid)).status, 503);
    assert.equal(opens, 1);
  } finally { store.close(); }
});
