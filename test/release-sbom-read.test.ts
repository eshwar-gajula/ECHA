import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdtemp, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readReleaseSbom } from '../scripts/release-sbom-read.mjs';

const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

test('SBOM parsing binds bounded reads to the inventoried file and digest', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'echa-sbom-read-'));
  try {
    const path = join(directory, 'bom.json');
    const bytes = Buffer.from(JSON.stringify({ bomFormat: 'CycloneDX', text: 'x'.repeat(140_000) }));
    await writeFile(path, bytes);
    const entry = { path, stat: await lstat(path) };
    const file = { path: 'sbom/server.cdx.json', size: bytes.length, sha256: digest(bytes) };
    assert.equal((await readReleaseSbom(entry, file)).bomFormat, 'CycloneDX');
    await assert.rejects(readReleaseSbom(entry, { ...file, sha256: '0'.repeat(64) }), /RELEASE_SBOM_INVALID/u);
    await assert.rejects(readReleaseSbom(entry, { ...file, path: 'sbom/node.cdx.json' }), /RELEASE_SBOM_INVALID/u);
    await assert.rejects(readReleaseSbom(entry, { ...file, path: 'sbom/../server.cdx.json' }), /RELEASE_SBOM_INVALID/u);
    await rename(path, join(directory, 'original.json'));
    await writeFile(path, bytes);
    await assert.rejects(readReleaseSbom(entry, file), /RELEASE_SBOM_INVALID/u);
    const replacement = { path, stat: await lstat(path) };
    await truncate(path, 32 * 1024 * 1024 + 1);
    await assert.rejects(readReleaseSbom(replacement, file), /RELEASE_SBOM_INVALID/u);
    await assert.rejects(readReleaseSbom({ path, stat: await lstat(path) }, { ...file, size: 32 * 1024 * 1024 + 1 }), /RELEASE_SBOM_INVALID/u);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('SBOM reader rejects invalid JSON and symbolic links when supported', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'echa-sbom-link-'));
  try {
    const path = join(directory, 'bom.json'), link = join(directory, 'link.json');
    const bytes = Buffer.from('invalid');
    await writeFile(path, bytes);
    const file = { path: 'sbom/web.cdx.json', size: bytes.length, sha256: digest(bytes) };
    await assert.rejects(readReleaseSbom({ path, stat: await lstat(path) }, file), /RELEASE_SBOM_INVALID/u);
    try { await symlink(path, link, 'file'); }
    catch (error) {
      if (error instanceof Error && 'code' in error && ['EPERM', 'EACCES', 'ENOTSUP'].includes(String(error.code))) {
        t.skip('File symlinks unavailable on this host'); return;
      }
      throw error;
    }
    await assert.rejects(readReleaseSbom({ path: link, stat: await lstat(link) }, file), /RELEASE_SBOM_INVALID/u);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
