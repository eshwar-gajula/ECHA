import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { inventoryRelease } from '../scripts/release-inventory.mjs';

test('release inventory streams regular files with deterministic paths and hashes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-release-inventory-'));
  try {
    await mkdir(join(root, 'nested'));
    const large = Buffer.alloc(200_003, 73);
    await writeFile(join(root, 'nested', 'large.bin'), large);
    await writeFile(join(root, 'empty'), '');
    const digest = (value: Buffer) => createHash('sha256').update(value).digest('hex');
    assert.deepEqual(await inventoryRelease(root), [
      { path: 'empty', size: 0, sha256: digest(Buffer.alloc(0)) },
      { path: 'nested/large.bin', size: large.length, sha256: digest(large) }
    ]);
    await assert.rejects(inventoryRelease(join(root, 'empty')), /RELEASE_LINK_REJECTED/u);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('release inventory rejects linked files and directories', async t => {
  const root = await mkdtemp(join(tmpdir(), 'echa-release-inventory-link-'));
  try {
    const target = join(root, 'target'), link = join(root, 'link');
    await mkdir(target);
    try { await symlink(target, link, 'junction'); }
    catch (error) {
      if (error instanceof Error && 'code' in error && ['EPERM', 'EACCES', 'ENOTSUP'].includes(String(error.code))) {
        t.skip('Directory links unavailable on this host'); return;
      }
      throw error;
    }
    await assert.rejects(inventoryRelease(root), /RELEASE_LINK_REJECTED/u);
    await assert.rejects(inventoryRelease(link), /RELEASE_LINK_REJECTED/u);
  } finally { await rm(root, { recursive: true, force: true }); }
});
