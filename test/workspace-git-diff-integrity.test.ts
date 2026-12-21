import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { readWorkspaceGitDiff } from '../src/workspace-git-diff.js';

const addon = loadNativeWorkspaceAddon();

test('Git review rejects tracked nonregular entries when the working path is a regular file', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-git-tree-review-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true, stdio: 'pipe' }).toString('utf8').trim();
  try {
    git('init', '-b', 'main');
    writeFileSync(join(root, 'regular.ts'), 'old\n');
    git('add', '--', 'regular.ts');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'core.hooksPath=' + join(root, 'no-hooks'), 'commit', '-m', 'Initial');
    const head = git('rev-parse', 'HEAD');
    const blob = git('rev-parse', 'HEAD:regular.ts');
    // Construct tree entries in the index without requiring Windows symlink privileges.
    git('update-index', '--add', '--cacheinfo', '120000,' + blob + ',link.ts');
    git('update-index', '--add', '--cacheinfo', '160000,' + head + ',module.ts');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'core.hooksPath=' + join(root, 'no-hooks'), 'commit', '-m', 'Nonregular entries');
    for (const name of ['regular.ts', 'link.ts', 'module.ts', 'new.ts']) writeFileSync(join(root, name), 'new\n');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const signal = new AbortController().signal;
      assert.equal((await readWorkspaceGitDiff(identity, capability, addon!, 'regular.ts', signal)).tracked, true);
      assert.equal((await readWorkspaceGitDiff(identity, capability, addon!, 'new.ts', signal)).tracked, false);
      for (const path of ['link.ts', 'module.ts']) {
        await assert.rejects(readWorkspaceGitDiff(identity, capability, addon!, path, signal), /WORKSPACE_GIT_UNAVAILABLE/u);
      }
      // Simulate a concurrent editor between the first read and final verification.
      let reads = 0;
      const changing = Object.create(capability) as typeof capability;
      changing.readFile = async (...args) => {
        if (++reads === 2) writeFileSync(join(root, 'regular.ts'), 'concurrent edit\\n');
        return capability.readFile(...args);
      };
      await assert.rejects(readWorkspaceGitDiff(identity, changing, addon!, 'regular.ts', signal), /WORKSPACE_GIT_UNAVAILABLE/u);
      assert.equal(reads, 2);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('Git review shows verified deletions and refuses recreated or private files', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-git-deletion-review-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true, stdio: 'pipe' });
  try {
    git('init', '-b', 'main');
    for (const name of ['deleted.ts', 'staged.ts', 'recreated.ts', 'content.ts']) writeFileSync(join(root, name),
      name === 'content.ts' ? ['-----BEGIN ', 'PRIVATE KEY-----\n', 'fixture\n'].join('') : 'export const value = 1;\n');
    git('add', '--', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'core.hooksPath=' + join(root, 'no-hooks'), 'commit', '-m', 'Initial');
    unlinkSync(join(root, 'deleted.ts'));
    git('rm', '--', 'staged.ts', 'recreated.ts', 'content.ts');
    writeFileSync(join(root, 'recreated.ts'), 'replacement\n');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const signal = new AbortController().signal;
      for (const name of ['deleted.ts', 'staged.ts']) {
        const diff = await readWorkspaceGitDiff(identity, capability, addon!, name, signal);
        assert.equal(diff.tracked, true);
        assert.equal(diff.original, 'export const value = 1;\n');
        assert.equal(diff.modified, '');
        assert.equal(diff.modifiedSha256, null);
        assert.match(diff.originalSha256!, /^[a-f0-9]{64}$/u);
      }
      const recreated = await readWorkspaceGitDiff(identity, capability, addon!, 'recreated.ts', signal);
      assert.equal(recreated.modified, 'replacement\n');
      assert.notEqual(recreated.modifiedSha256, null);
      await assert.rejects(readWorkspaceGitDiff(identity, capability, addon!, 'content.ts', signal), /WORKSPACE_PRIVATE_CONTENT_BLOCKED/u);
      await assert.rejects(readWorkspaceGitDiff(identity, capability, addon!, 'missing.ts', signal));
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
