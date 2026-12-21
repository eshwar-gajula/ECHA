import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { workspaceGitContext } from '../src/workspace-git-context.js';

test('repository context refuses parent discovery and redirected git metadata', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-git-context-boundary-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true, stdio: 'pipe' });
  const unavailable = { available: false, branch: null, commit: null };
  const signal = new AbortController().signal;
  try {
    git('init', '-b', 'main');
    writeFileSync(join(root, 'file.txt'), 'fixture');
    git('add', '--', 'file.txt');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'core.hooksPath=' + join(root, 'no-hooks'), 'commit', '-m', 'Initial');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const context = await workspaceGitContext(identity, signal);
    assert.equal(context.available, true); assert.equal(context.branch, 'main'); assert.ok(context.commit);
    const nested = join(root, 'nested'); mkdirSync(nested);
    const child = await captureWorkspaceDirectoryIdentity(nested); assert.ok(child);
    assert.deepEqual(await workspaceGitContext(child, signal), unavailable);
    writeFileSync(join(nested, '.git'), 'gitdir: ' + join(root, '.git') + '\n');
    assert.deepEqual(await workspaceGitContext(child, signal), unavailable);
    git('config', 'include.path', join(root, 'untrusted-config'));
    assert.deepEqual(await workspaceGitContext(identity, signal), unavailable);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
