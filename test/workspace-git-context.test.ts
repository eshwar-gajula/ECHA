import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { workspaceDisplayName, workspaceGitContext } from '../src/workspace-git-context.js';

test('workspace Git context is restricted to the exact root and reports real branch and commit', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-git-context-'));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=' + join(root, 'no-hooks'),
    '-c', 'user.name=ECHA Test', '-c', 'user.email=echa-test@example.invalid', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try {
    const identity = await captureWorkspaceDirectoryIdentity(root);
    assert.ok(identity);
    const signal = new AbortController().signal;
    assert.deepEqual(await workspaceGitContext(identity, signal), { available: false, branch: null, commit: null });
    git('init');
    writeFileSync(join(root, 'index.ts'), 'export const value = 1;');
    git('add', '--', 'index.ts'); git('commit', '-m', 'Fixture');
    const context = await workspaceGitContext(identity, signal);
    assert.equal(context.available, true);
    assert.equal(context.branch, git('rev-parse', '--abbrev-ref', 'HEAD'));
    assert.equal(context.commit, git('rev-parse', 'HEAD'));
    assert.equal(workspaceDisplayName(identity).includes(root), false);
    const child = join(root, 'child'); mkdirSync(child);
    const childIdentity = await captureWorkspaceDirectoryIdentity(child);
    assert.ok(childIdentity);
    assert.equal((await workspaceGitContext(childIdentity, signal)).available, false);
    const aborted = new AbortController(); aborted.abort();
    await assert.rejects(workspaceGitContext(identity, aborted.signal));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
