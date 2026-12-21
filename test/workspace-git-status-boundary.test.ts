import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { inspectWorkspaceGit } from '../src/workspace-git-status.js';

test('Git status refuses redirected repositories and unsafe local configuration', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-git-status-boundary-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true, stdio: 'pipe' });
  const signal = new AbortController().signal;
  try {
    git('init', '-b', 'main');
    writeFileSync(join(root, 'file.txt'), 'fixture');
    git('add', '--', 'file.txt');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'core.hooksPath=' + join(root, 'no-hooks'), 'commit', '-m', 'Initial');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    assert.equal((await inspectWorkspaceGit(identity, signal)).branch, 'main');
    const childPath = join(root, 'child'); mkdirSync(childPath);
    writeFileSync(join(childPath, '.git'), 'gitdir: ' + join(root, '.git') + '\n');
    const child = await captureWorkspaceDirectoryIdentity(childPath); assert.ok(child);
    await assert.rejects(inspectWorkspaceGit(child, signal), /WORKSPACE_GIT_UNAVAILABLE/u);
    git('config', 'include.path', join(root, 'external-config'));
    await assert.rejects(inspectWorkspaceGit(identity, signal), /WORKSPACE_GIT_UNSAFE_CONFIG/u);
    git('config', '--unset', 'include.path');
    git('config', 'filter.fixture.clean', 'echo unsafe');
    await assert.rejects(inspectWorkspaceGit(identity, signal), /WORKSPACE_GIT_UNSAFE_CONFIG/u);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
