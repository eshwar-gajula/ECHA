import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const { digestReleaseFile } = await import('../scripts/release-file-digest.mjs');

test('release hashing handles empty and multi-chunk files and rejects stale inventory', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'echa-release-digest-'));
  try {
    const path = join(directory, 'payload');
    for (const bytes of [Buffer.alloc(0), Buffer.alloc(180_000, 42)]) {
      await writeFile(path, bytes);
      const observed = await lstat(path);
      assert.equal(await digestReleaseFile(path, observed), createHash('sha256').update(bytes).digest('hex'));
      await writeFile(path, Buffer.concat([bytes, Buffer.from([1])]));
      await assert.rejects(digestReleaseFile(path, observed), /RELEASE_FILE_CHANGED/u);
    }
    const observed = await lstat(path);
    await rename(path, join(directory, 'original'));
    await writeFile(path, Buffer.alloc(observed.size));
    await assert.rejects(digestReleaseFile(path, observed), /RELEASE_FILE_CHANGED/u);
    await assert.rejects(digestReleaseFile(directory, await lstat(directory)), /RELEASE_FILE_CHANGED/u);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
