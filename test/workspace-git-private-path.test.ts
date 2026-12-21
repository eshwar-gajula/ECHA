import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { inspectWorkspaceGit } from '../src/workspace-git-status.js';

test('Git status withholds credential-shaped filenames without changing dirty work', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-git-private-path-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true, stdio: 'pipe' }).toString().trim();
  try {
    git('init', '-b', 'main');
    writeFileSync(join(root, 'app.ts'), 'original');
    git('add', '--', 'app.ts');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'Initial');
    const head = git('rev-parse', 'HEAD');
    const secretName = 'ghp_' + 'a'.repeat(32) + '.txt';
    writeFileSync(join(root, secretName), 'private user file');
    writeFileSync(join(root, 'app.ts'), 'unrelated dirty work');
    const identity = await captureWorkspaceDirectoryIdentity(root);
    const status = await inspectWorkspaceGit(identity, new AbortController().signal);
    assert.deepEqual(status.entries.map(entry => entry.path), ['app.ts']);
    assert.equal(status.hiddenEntries, 1);
    assert.ok(!JSON.stringify(status).includes(secretName));
    assert.equal(readFileSync(join(root, 'app.ts'), 'utf8'), 'unrelated dirty work');
    assert.equal(readFileSync(join(root, secretName), 'utf8'), 'private user file');
    assert.equal(git('rev-parse', 'HEAD'), head);
    assert.equal(git('diff', '--cached', '--name-only'), '');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
