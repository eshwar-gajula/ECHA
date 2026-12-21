import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const { verifyRelease, validSbomSize, checkManifestPin } = await import('../scripts/verify-release.mjs');
const { fixtureWindowsX64Pe } = await import('../scripts/fixtures/release-pe.mjs');
const { releasePeFiles } = await import('../scripts/release-pe-audit.mjs');

test('SBOM size bounds distinguish the Node inventory and other inventories', () => {
  assert.equal(validSbomSize('sbom/node.cdx.json', 65536), true);
  assert.equal(validSbomSize('SBOM/NODE.CDX.JSON', 65537), false);
  assert.equal(validSbomSize('sbom/web.cdx.json', 32 * 1024 * 1024), true);
  assert.equal(validSbomSize('sbom/web.cdx.json', 32 * 1024 * 1024 + 1), false);
  assert.equal(validSbomSize('sbom/web.cdx.json', NaN), false);
  assert.equal(validSbomSize('dist/main.js', 64 * 1024 * 1024), true);
});

test('manifest pin binds exact bytes and rejects malformed or substituted digests', () => {
  const bytes = Buffer.from('{"release":1}\n');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  assert.deepEqual(checkManifestPin(bytes), { sha256, state: 'unverified' });
  assert.deepEqual(checkManifestPin(bytes, sha256), { sha256, state: 'pinned' });
  for (const invalid of ['', sha256.toUpperCase(), sha256 + '\n', null, 42])
    assert.throws(() => checkManifestPin(bytes, invalid), /RELEASE_MANIFEST_PIN_INVALID/u);
  assert.throws(() => checkManifestPin(Buffer.from('{"release":1}'), sha256), /RELEASE_MANIFEST_PIN_MISMATCH/u);
});

test('release verification detects tampering and never approves unverified product gates', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-release-verify-'));
  try {
    const paths = ['runtime/node.exe', 'dist/main.js', 'web/dist/index.html', 'web/dist/theme-init.js',
      'web/dist/assets/main.js', 'web/dist/assets/main.css', 'manage.ps1', 'echa-desktop.exe',
      'package.json', 'ReleaseFiles.cs', 'check-database.cjs', 'scripts/database-recovery.mjs', 'dist/database-recovery.js', 'dist/schema-version.js', 'dist/cli.js', 'dist/cli-client.js',
      'native/workspace-fs/target/release/echa_workspace_fs.node', 'native/windows-uia/target/release/echa-windows-uia.exe',
      'native/terminal-pty/bin/echa-terminal-pty.exe',
      ...['server', 'web', 'windows-uia', 'workspace-fs', 'desktop-shell', 'terminal-pty', 'node'].map(name => 'sbom/' + name + '.cdx.json')];
    const files = [];
    for (const path of paths) {
      const pe = releasePeFiles.find(([name]: [string, boolean]) => name === path);
      const bytes = pe ? fixtureWindowsX64Pe(pe[1]) : Buffer.from(path.startsWith('sbom/') ? JSON.stringify({
        bomFormat: 'CycloneDX', metadata: { component: { name: 'fixture' } }, components: [{ name: 'dependency' }]
      }) : path === 'web/dist/index.html' ? '<script src="/theme-init.js"></script><script type="module" src="/assets/main.js"></script><link rel="stylesheet" href="/assets/main.css">' :
        path === 'dist/schema-version.js' ? 'export const DATABASE_SCHEMA_VERSION = 1;\n' : path);
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), bytes);
      files.push({ path, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
    await writeFile(join(root, 'release-manifest.json'), JSON.stringify({
      format: 3, product: 'ECHA', version: '1.0.0', platform: 'win32-x64', databaseSchema: 1, files
    }));
    const report = await verifyRelease(root);
    assert.equal(report.verified.files, paths.length);
    assert.equal(report.releaseReady, false);
    const manifestBytes = await readFile(join(root, 'release-manifest.json'));
    const manifestSha256 = createHash('sha256').update(manifestBytes).digest('hex');
    const pinned = await verifyRelease(root, { manifestSha256 });
    assert.equal(pinned.manifestIdentity, 'pinned');
    assert.equal(pinned.manifestSha256, manifestSha256);
    assert.equal(report.manifestIdentity, 'unverified');
    await assert.rejects(verifyRelease(root, { manifestSha256: '0'.repeat(64) }), /RELEASE_MANIFEST_PIN_MISMATCH/u);
    await writeFile(join(root, 'release-manifest.json'), JSON.stringify({
      format: 3, product: 'ECHA', version: '1.0.0', platform: 'win32-x64', databaseSchema: 1,
      files: files.map(file => file.path === 'sbom/node.cdx.json' ? { ...file, size: 65537 } : file)
    }));
    await assert.rejects(verifyRelease(root), /RELEASE_SBOM_SIZE_INVALID/u);
    // A self-consistent inventory can still omit the launcher's own dependencies.
    for (const required of ['package.json', 'ReleaseFiles.cs', 'check-database.cjs', 'scripts/database-recovery.mjs',
      'dist/database-recovery.js', 'dist/schema-version.js']) {
      const path = join(root, required);
      const bytes = await readFile(path);
      await unlink(path);
      await writeFile(join(root, 'release-manifest.json'), JSON.stringify({
        format: 3, product: 'ECHA', version: '1.0.0', platform: 'win32-x64', databaseSchema: 1,
        files: files.filter(file => file.path !== required)
      }));
      await assert.rejects(verifyRelease(root), /RELEASE_INVENTORY_INCOMPLETE/);
      await writeFile(path, bytes);
    }
    const format4 = { format: 4, product: 'ECHA', version: '1.0.0', platform: 'win32-x64', databaseSchema: 1, files };
    await writeFile(join(root, 'release-manifest.json'), JSON.stringify(format4));
    assert.equal((await verifyRelease(root)).verified.files, files.length);
    const format5 = { ...format4, format: 5, nodeVersion: 'v24.1.0', source: { state: 'clean', commit: 'a'.repeat(40), tree: 'b'.repeat(40) } };
    const nodeBomPath = 'sbom/node.cdx.json';
    const nodeBom = { bomFormat: 'CycloneDX', metadata: { component: { type: 'application', name: 'node',
      version: '24.1.0', 'bom-ref': 'pkg:generic/node@24.1.0',
      hashes: [{ alg: 'SHA-256', content: files.find(file => file.path === 'runtime/node.exe')!.sha256 }] } } };
    const writeNodeBom = async (bom: typeof nodeBom) => {
      const bytes = Buffer.from(JSON.stringify(bom));
      await writeFile(join(root, nodeBomPath), bytes);
      return files.map(file => file.path === nodeBomPath
        ? { path: nodeBomPath, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') } : file);
    };
    format5.files = await writeNodeBom(nodeBom);
    await writeFile(join(root, 'release-manifest.json'), JSON.stringify(format5));
    assert.deepEqual((await verifyRelease(root)).source, format5.source);
    const desktopPath = join(root, 'echa-desktop.exe');
    const validDesktop = await readFile(desktopPath);
    const invalidDesktop = Buffer.from(validDesktop); invalidDesktop.writeUInt16LE(0x14c, 132);
    await writeFile(desktopPath, invalidDesktop);
    await writeFile(join(root, 'release-manifest.json'), JSON.stringify({ ...format5, files: format5.files.map(file =>
      file.path === 'echa-desktop.exe' ? { ...file, sha256: createHash('sha256').update(invalidDesktop).digest('hex') } : file) }));
    await assert.rejects(verifyRelease(root), /RELEASE_PE_INVALID/u);
    await writeFile(desktopPath, validDesktop);
    await writeFile(join(root, 'release-manifest.json'), JSON.stringify(format5));
    await writeFile(join(root, 'release-manifest.json'), JSON.stringify({ ...format5, databaseSchema: 2 }));
    await assert.rejects(verifyRelease(root), /RELEASE_DATABASE_SCHEMA_MISMATCH/u);
    await writeFile(join(root, 'release-manifest.json'), JSON.stringify({ ...format5, nodeVersion: 'invalid' }));
    await assert.rejects(verifyRelease(root), /RELEASE_RUNTIME_VERSION_INVALID/);
    await writeFile(join(root, 'release-manifest.json'), JSON.stringify({ ...format5, nodeVersion: 'v23.0.0' }));
    await assert.rejects(verifyRelease(root), /RELEASE_RUNTIME_VERSION_INVALID/);
    await writeFile(join(root, 'release-manifest.json'), JSON.stringify({ ...format5, nodeVersion: 'v24.2.0' }));
    await assert.rejects(verifyRelease(root), /RELEASE_RUNTIME_SBOM_MISMATCH/);
    const badFiles = await writeNodeBom({ ...nodeBom, metadata: { component: { ...nodeBom.metadata.component,
      hashes: [{ alg: 'SHA-256', content: '0'.repeat(64) }] } } });
    await writeFile(join(root, 'release-manifest.json'), JSON.stringify({ ...format5, files: badFiles }));
    await assert.rejects(verifyRelease(root), /RELEASE_RUNTIME_SBOM_MISMATCH/);
    await writeNodeBom(nodeBom);
    for (const source of [undefined, { state: 'changed' }, { state: 'clean', commit: 'bad', tree: 'b'.repeat(40) },
      { state: 'unavailable', path: 'private' }]) {
      await writeFile(join(root, 'release-manifest.json'), JSON.stringify({ ...format5, source }));
      await assert.rejects(verifyRelease(root), /RELEASE_SOURCE_INVALID/);
    }
    for (const state of ['dirty', 'unavailable']) {
      const source = state === 'dirty' ? { ...format5.source, state } : { state };
      await writeFile(join(root, 'release-manifest.json'), JSON.stringify({ ...format5, source }));
      assert.deepEqual((await verifyRelease(root)).source, source);
    }
    await writeFile(join(root, nodeBomPath), JSON.stringify({ bomFormat: 'CycloneDX',
      metadata: { component: { name: 'fixture' } }, components: [{ name: 'dependency' }] }));
    for (const required of ['dist/cli.js', 'dist/cli-client.js']) {
      await unlink(join(root, required));
      await writeFile(join(root, 'release-manifest.json'), JSON.stringify({
        ...format4, files: files.filter(file => file.path !== required)
      }));
      await assert.rejects(verifyRelease(root), /RELEASE_INVENTORY_INCOMPLETE/);
      await writeFile(join(root, required), Buffer.from(required));
    }
    const format2Files = files.filter(file => !['native/terminal-pty/bin/echa-terminal-pty.exe', 'sbom/terminal-pty.cdx.json',
      'dist/database-recovery.js', 'dist/schema-version.js'].includes(file.path));
    await unlink(join(root, 'dist/database-recovery.js'));
    await unlink(join(root, 'dist/schema-version.js'));
    await unlink(join(root, 'native/terminal-pty/bin/echa-terminal-pty.exe'));
    await unlink(join(root, 'sbom/terminal-pty.cdx.json'));
    const format2 = { format: 2, product: 'ECHA', version: '1.0.0', platform: 'win32-x64', databaseSchema: 1, files: format2Files };
    await writeFile(join(root, 'release-manifest.json'), JSON.stringify({ ...format2, format: 3 }));
    await assert.rejects(verifyRelease(root), /RELEASE_INVENTORY_INCOMPLETE/);
    await writeFile(join(root, 'release-manifest.json'), JSON.stringify(format2));
    assert.equal((await verifyRelease(root)).verified.files, format2Files.length);
    const legacyFiles = format2Files.filter(file => !['echa-desktop.exe', 'scripts/database-recovery.mjs'].includes(file.path) && !file.path.startsWith('sbom/'));
    await unlink(join(root, 'echa-desktop.exe'));
    await unlink(join(root, 'sbom/desktop-shell.cdx.json'));
    await unlink(join(root, 'scripts/database-recovery.mjs'));
    for (const name of ['server', 'web', 'windows-uia', 'workspace-fs', 'node']) await unlink(join(root, 'sbom', name + '.cdx.json'));
    const manifest = { format: 2, product: 'ECHA', version: '1.0.0', platform: 'win32-x64', databaseSchema: 1, files: legacyFiles };
    await writeFile(join(root, 'release-manifest.json'), JSON.stringify(manifest));
    await assert.rejects(verifyRelease(root), /RELEASE_INVENTORY_INCOMPLETE/);
    await writeFile(join(root, 'release-manifest.json'), JSON.stringify({ ...manifest, format: 1 }));
    assert.equal((await verifyRelease(root)).verified.files, legacyFiles.length);
    await writeFile(join(root, 'release-manifest.json'), JSON.stringify({ ...manifest, format: 6 }));
    await assert.rejects(verifyRelease(root), /RELEASE_MANIFEST_INVALID/);
    await writeFile(join(root, 'release-manifest.json'), JSON.stringify({ ...manifest, format: 1 }));
    await writeFile(join(root, 'dist/main.js'), 'tampered');
    await assert.rejects(verifyRelease(root), /RELEASE_FILE_MISMATCH/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
