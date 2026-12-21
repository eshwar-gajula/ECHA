import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const { checkReleaseSnapshot } = await import('../scripts/release-snapshot-check.mjs');

test('release snapshot rechecks prior files and directory entries', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-release-snapshot-'));
  const folder = join(root, 'assets');
  const path = join(folder, 'entry.js');
  try {
    await mkdir(folder); await writeFile(path, 'original');
    const observe = async (directory: string) => ({ path: directory, stat: await lstat(directory), names: (await readdir(directory)).sort() });
    const files = [{ path, stat: await lstat(path) }];
    const directories = [await observe(root), await observe(folder)];
    await checkReleaseSnapshot(files, directories);
    await writeFile(path, 'changed content');
    await assert.rejects(checkReleaseSnapshot(files, directories), /RELEASE_SNAPSHOT_CHANGED/u);
    const refreshed = [{ path, stat: await lstat(path) }];
    const refreshedDirs = [await observe(root), await observe(folder)];
    await writeFile(join(folder, 'unexpected.js'), 'extra');
    await assert.rejects(checkReleaseSnapshot(refreshed, refreshedDirs), /RELEASE_SNAPSHOT_CHANGED/u);
    await rm(path);
    await assert.rejects(checkReleaseSnapshot(refreshed, refreshedDirs), /RELEASE_SNAPSHOT_CHANGED/u);
  } finally { await rm(root, { recursive: true, force: true }); }
});
