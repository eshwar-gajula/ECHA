import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const { observeReleaseSource, summarizeReleaseSource, validReleaseSource } = await import('../scripts/release-source.mjs');

test('release source records real Git objects, detects dirt and never records paths', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-source-test-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try {
    assert.deepEqual(observeReleaseSource(root), { state: 'unavailable' });
    git('init', '-q');
    git('config', 'user.name', 'ECHA test'); git('config', 'user.email', 'test@example.invalid');
    await writeFile(join(root, 'source.txt'), 'one'); git('add', 'source.txt'); git('commit', '-qm', 'initial');
    const clean = observeReleaseSource(root);
    assert.deepEqual(clean, { state: 'clean', commit: git('rev-parse', 'HEAD'), tree: git('rev-parse', 'HEAD^{tree}') });
    assert.equal(validReleaseSource(clean), true);
    await mkdir(join(root, 'new')); await writeFile(join(root, 'new', 'untracked'), 'two');
    const dirty = observeReleaseSource(root);
    assert.equal(dirty.state, 'dirty');
    assert.equal(summarizeReleaseSource(clean, dirty).state, 'dirty');
    git('add', '.'); git('commit', '-qm', 'second');
    assert.deepEqual(summarizeReleaseSource(clean, observeReleaseSource(root)), { state: 'changed' });
    git('update-index', '--assume-unchanged', 'source.txt');
    assert.equal(observeReleaseSource(root).state, 'dirty');
    assert.deepEqual(observeReleaseSource(join(root, 'new')), { state: 'unavailable' });
    assert.equal(validReleaseSource({ state: 'clean', commit: clean.commit, tree: clean.tree, path: root }), false);
    assert.equal(validReleaseSource({ state: 'clean', commit: clean.commit, tree: 'invalid' }), false);
    assert.equal(validReleaseSource({ state: 'unavailable' }), true);
    assert.deepEqual(summarizeReleaseSource(clean, { state: 'unavailable' }), { state: 'unavailable' });
  } finally { await rm(root, { recursive: true, force: true }); }
});
