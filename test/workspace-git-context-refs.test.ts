import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { workspaceGitContext } from '../src/workspace-git-context.js';

test('Git context distinguishes an unborn branch from detached HEAD', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-git-context-refs-'));
  const git = (...args: string[]) => execFileSync('git', [
    '-c', 'core.hooksPath=' + join(root, 'no-hooks'), '-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.invalid', ...args
  ], { cwd: root, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try {
    git('init', '-b', 'feature/example');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const signal = new AbortController().signal;
    assert.deepEqual(await workspaceGitContext(identity, signal), { available: true, branch: 'feature/example', commit: null });
    writeFileSync(join(root, 'index.ts'), 'export const value = 1;');
    git('add', '--', 'index.ts'); git('commit', '-m', 'Fixture');
    const commit = git('rev-parse', 'HEAD');
    assert.deepEqual(await workspaceGitContext(identity, signal), { available: true, branch: 'feature/example', commit });
    git('checkout', '--detach', 'HEAD');
    assert.deepEqual(await workspaceGitContext(identity, signal), { available: true, branch: null, commit });
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
