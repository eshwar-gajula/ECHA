import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { readWorkspaceGitDiff } from '../src/workspace-git-diff.js';

const addon = loadNativeWorkspaceAddon();
test('Git diff refuses redirected metadata and object alternates', { skip: !addon }, async () => {
  const parent = mkdtempSync(join(tmpdir(), 'echa-git-diff-meta-'));
  const root = join(parent, 'workspace');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: parent, windowsHide: true, stdio: 'pipe' });
  try {
    git('init', '-b', 'main', root);
    writeFileSync(join(root, 'app.ts'), 'old\n');
    git('-C', root, 'add', '--', 'app.ts');
    git('-C', root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'core.hooksPath=' + join(parent, 'no-hooks'), 'commit', '-m', 'Initial');
    writeFileSync(join(root, 'app.ts'), 'new\n');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const signal = new AbortController().signal;
      assert.equal((await readWorkspaceGitDiff(identity, capability, addon!, 'app.ts', signal)).original, 'old\n');
      const alternates = join(root, '.git', 'objects', 'info', 'alternates');
      writeFileSync(alternates, join(parent, 'external-objects'));
      await assert.rejects(readWorkspaceGitDiff(identity, capability, addon!, 'app.ts', signal), /WORKSPACE_GIT_UNAVAILABLE/u);
      unlinkSync(alternates);
      git('-C', root, 'config', 'include.path', join(parent, 'external-config'));
      await assert.rejects(readWorkspaceGitDiff(identity, capability, addon!, 'app.ts', signal), /WORKSPACE_GIT_UNAVAILABLE/u);
      git('-C', root, 'config', '--unset', 'include.path');
      // A gitfile may point to an entirely different repository.
      const original = readFileSync(join(root, '.git', 'HEAD'));
      const other = join(parent, 'other');
      git('init', '-b', 'main', other);
      // A separate workspace with a gitfile is rejected before invoking Git.
      const redirected = join(parent, 'redirected');
      git('init', '--separate-git-dir', join(parent, 'external-git'), redirected);
      writeFileSync(join(redirected, 'app.ts'), 'new\n');
      const redirectedIdentity = await captureWorkspaceDirectoryIdentity(redirected); assert.ok(redirectedIdentity);
      const redirectedCapability = addon!.openWorkspaceRoot(redirectedIdentity.path, redirectedIdentity.device, redirectedIdentity.inode);
      try { await assert.rejects(readWorkspaceGitDiff(redirectedIdentity, redirectedCapability, addon!, 'app.ts', signal), /WORKSPACE_GIT_UNAVAILABLE/u); }
      finally { redirectedCapability.close?.(); }
      assert.deepEqual(readFileSync(join(root, '.git', 'HEAD')), original);
    } finally { capability.close?.(); }
  } finally { rmSync(parent, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
