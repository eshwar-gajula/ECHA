import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { inspectWorkspaceGitDivergence } from '../src/workspace-git-divergence.js';
import { gitDivergenceResponse } from '../src/workspace-git-contracts.js';
import { createWorkspaceGitApi } from '../src/workspace-git-api.js';
import { Store } from '../src/storage.js';

test('local upstream preview measures divergence without contacting a remote or touching dirty files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-git-divergence-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true, stdio: 'pipe' }).toString().trim();
  try {
    git('init', '-b', 'main');
    const commit = (message: string) => git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-m', message);
    commit('Base');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const signal = new AbortController().signal;
    assert.equal((await inspectWorkspaceGitDivergence(identity, signal)).state, 'no-upstream');
    git('remote', 'add', 'origin', 'https://example.invalid/never-contact');
    git('config', 'branch.main.remote', 'origin'); git('config', 'branch.main.merge', 'refs/heads/main');
    assert.equal((await inspectWorkspaceGitDivergence(identity, signal)).state, 'tracking-missing');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    commit('Local');
    git('checkout', '--detach', 'HEAD~1'); commit('Remote-only');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD'); git('checkout', 'main');
    await writeFile(join(root, 'unrelated.txt'), 'preserve');
    const result = await inspectWorkspaceGitDivergence(identity, signal);
    assert.ok(Value.Check(gitDivergenceResponse, result));
    assert.equal(result.state, 'ready'); assert.equal(result.upstream, 'origin/main');
    assert.equal(result.ahead, 1); assert.equal(result.behind, 1);
    assert.doesNotMatch(JSON.stringify(result), /example\.invalid|never-contact/u);
    assert.equal(await readFile(join(root, 'unrelated.txt'), 'utf8'), 'preserve');
    git('checkout', '--detach', 'HEAD');
    assert.equal((await inspectWorkspaceGitDivergence(identity, signal)).state, 'detached');
    const aborted = new AbortController(); aborted.abort();
    await assert.rejects(inspectWorkspaceGitDivergence(identity, aborted.signal));
    git('config', 'include.path', 'external-config');
    await assert.rejects(inspectWorkspaceGitDivergence(identity, signal), /WORKSPACE_GIT_UNAVAILABLE/u);
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }); }
});

test('divergence API rejects cross-project tasks and query inputs', async () => {
  const store = new Store(':memory:'); let opens = 0;
  try {
    const project = store.createProject('Project'), other = store.createProject('Other'), task = store.createTask(project.id, 'Task');
    const app = createWorkspaceGitApi(store, async () => { opens++; throw new Error('unavailable'); });
    const route = `/v1/projects/${project.id}/tasks/${task.id}/workspace/git-divergence`;
    assert.equal((await app.request(route.replace(project.id, other.id))).status, 404);
    assert.equal((await app.request(route + '?remote=other')).status, 400);
    assert.equal(opens, 0); assert.equal((await app.request(route)).status, 503);
  } finally { store.close(); }
});
