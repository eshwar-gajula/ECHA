import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { prepareWorkspaceLocalFetch, executeWorkspaceLocalFetch, WorkspaceLocalFetchApprovals } from '../src/workspace-git-local-fetch.js';
import { createWorkspaceGitApi } from '../src/workspace-git-api.js';
import { Store } from '../src/storage.js';

test('approved local fetch updates only its tracking ref and preserves dirty files and index', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-local-fetch-test-'));
  const workspace = join(root, 'workspace'), source = join(root, 'source');
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, windowsHide: true, stdio: 'pipe' }).toString().trim();
  const commit = (cwd: string, message: string) => git(cwd, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-m', message);
  try {
    await mkdir(workspace); await mkdir(source);
    git(workspace, 'init', '-b', 'main'); commit(workspace, 'Workspace');
    git(source, 'init', '-b', 'main'); commit(source, 'Source');
    await writeFile(join(workspace, 'unrelated.txt'), 'preserve');
    const identity = await captureWorkspaceDirectoryIdentity(workspace); assert.ok(identity);
    const signal = new AbortController().signal;
    await assert.rejects(prepareWorkspaceLocalFetch(identity, undefined, signal), /GIT_LOCAL_SOURCE_UNCONFIGURED/u);
    await assert.rejects(prepareWorkspaceLocalFetch(identity, '\\\\server\\share', signal));
    await assert.rejects(prepareWorkspaceLocalFetch(identity, '\\\\?\\C:\\source', signal));
    await assert.rejects(prepareWorkspaceLocalFetch(identity, workspace, signal), /GIT_LOCAL_SOURCE_UNSAFE/u);
    const beforeHead = git(workspace, 'rev-parse', 'HEAD');
    const { preview, binding } = await prepareWorkspaceLocalFetch(identity, source, signal);
    assert.equal(preview.sourceHead, git(source, 'rev-parse', 'HEAD')); assert.equal(preview.previous, null);
    assert.doesNotMatch(JSON.stringify(preview), /echa-local-fetch-test|source\\/u);
    // A revoked approval must prevent even the object transfer, which writes
    // into .git/objects before any tracking ref is updated.
    assert.throws(() => git(workspace, 'cat-file', '-e', preview.sourceHead));
    await assert.rejects(executeWorkspaceLocalFetch(binding, source, signal, () => {
      throw new Error('PROJECT_PERMISSION_DENIED');
    }), /PROJECT_PERMISSION_DENIED/u);
    assert.throws(() => git(workspace, 'cat-file', '-e', preview.sourceHead));
    assert.throws(() => git(workspace, 'rev-parse', '--verify', 'refs/remotes/echa-local/main'));
    const result = await executeWorkspaceLocalFetch(binding, source, signal);
    assert.equal(result.status, 'updated');
    assert.equal(git(workspace, 'rev-parse', 'refs/remotes/echa-local/main'), preview.sourceHead);
    assert.equal(git(workspace, 'rev-parse', 'HEAD'), beforeHead);
    assert.equal(await readFile(join(workspace, 'unrelated.txt'), 'utf8'), 'preserve');
    assert.equal(git(workspace, 'diff', '--cached', '--name-only'), '');
    const denied = await prepareWorkspaceLocalFetch(identity, source, signal);
    let authorizationChecks = 0;
    await assert.rejects(executeWorkspaceLocalFetch(denied.binding, source, signal, () => {
      if (++authorizationChecks === 2) throw new Error('PROJECT_PERMISSION_DENIED');
    }), /PROJECT_PERMISSION_DENIED/u);
    assert.equal(authorizationChecks, 2);
    assert.equal(git(workspace, 'rev-parse', 'refs/remotes/echa-local/main'), preview.sourceHead);
    const stale = await prepareWorkspaceLocalFetch(identity, source, signal);
    commit(source, 'Moved source');
    await assert.rejects(executeWorkspaceLocalFetch(stale.binding, source, signal), /GIT_FETCH_APPROVAL_STALE/u);
    git(source, 'config', 'include.path', 'external');
    await assert.rejects(prepareWorkspaceLocalFetch(identity, source, signal), /GIT_FETCH_CONFIG_UNSAFE/u);
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }); }
});

test('local fetch approval is single-use, scoped and expires', () => {
  let now = 1;
  const approvals = new WorkspaceLocalFetchApprovals(() => now);
  const binding = { workspace: { path: '/a', device: '1', inode: '1' }, source: { path: '/b', device: '1', inode: '2' },
    branch: 'main', workspaceHead: 'a'.repeat(40), sourceHead: 'b'.repeat(40), previous: null,
    targetRef: 'refs/remotes/echa-local/main', fingerprint: 'a'.repeat(64) };
  const id = approvals.issue('project', 'task', binding);
  assert.throws(() => approvals.consume(id, 'other', 'task'), /GIT_FETCH_APPROVAL_INVALID/u);
  assert.equal(approvals.consume(id, 'project', 'task'), binding);
  assert.throws(() => approvals.consume(id, 'project', 'task'), /GIT_FETCH_APPROVAL_INVALID/u);
  const expired = approvals.issue('project', 'task', binding); now += 300_000;
  assert.throws(() => approvals.consume(expired, 'project', 'task'), /GIT_FETCH_APPROVAL_INVALID/u);
});

test('local fetch routes enforce task scope, input validation and project permissions', async () => {
  const store = new Store(':memory:'); let opens = 0;
  try {
    const project = store.createProject('Project'), other = store.createProject('Other'), task = store.createTask(project.id, 'Task');
    const app = createWorkspaceGitApi(store, async () => { opens++; throw new Error('unavailable'); });
    const route = `/v1/projects/${project.id}/tasks/${task.id}/workspace`;
    assert.equal((await app.request(route.replace(project.id, other.id) + '/git-local-fetch-preview')).status, 404);
    assert.equal((await app.request(route + '/git-local-fetch-preview?source=other')).status, 400);
    assert.equal((await app.request(route + '/git-local-fetch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"approvalId":"invalid","url":"https://example.invalid"}' })).status, 400);
    assert.equal(opens, 0);
    assert.equal((await app.request(route + '/git-local-fetch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ approvalId: '00000000-0000-0000-0000-000000000000' }) })).status, 403);
  } finally { store.close(); }
});
