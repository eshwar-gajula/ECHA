import assert from 'node:assert/strict';
import { lstat, mkdtemp, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { MAX_RELEASE_MANIFEST_BYTES, readReleaseManifest } from '../scripts/release-manifest-read.mjs';

test('manifest reads are bounded and bound to the observed file identity', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'echa-manifest-read-'));
  try {
    const path = join(directory, 'manifest.json');
    const bytes = Buffer.from('{"format":5}\n');
    await writeFile(path, bytes);
    const initial = await lstat(path);
    assert.deepEqual(await readReleaseManifest(path, initial), bytes);
    await rename(path, join(directory, 'old.json'));
    await writeFile(path, bytes);
    await assert.rejects(readReleaseManifest(path, initial), /RELEASE_MANIFEST_INVALID/u);
    await truncate(path, MAX_RELEASE_MANIFEST_BYTES + 1);
    await assert.rejects(readReleaseManifest(path), /RELEASE_MANIFEST_INVALID/u);
    await truncate(path, 0);
    await assert.rejects(readReleaseManifest(path), /RELEASE_MANIFEST_INVALID/u);
    await assert.rejects(readReleaseManifest(directory), /RELEASE_MANIFEST_INVALID/u);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('manifest read rejects a symbolic link when supported', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'echa-manifest-link-'));
  try {
    const target = join(directory, 'target.json'), link = join(directory, 'link.json');
    await writeFile(target, '{}');
    try { await symlink(target, link, 'file'); }
    catch (error) {
      if (error instanceof Error && 'code' in error && ['EPERM', 'EACCES', 'ENOTSUP'].includes(String(error.code))) {
        t.skip('File symlinks unavailable on this host'); return;
      }
      throw error;
    }
    await assert.rejects(readReleaseManifest(link), /RELEASE_MANIFEST_INVALID/u);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
