import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, writeFile, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { fixtureWindowsX64Pe } from './fixtures/release-pe.mjs';
import { releasePeFiles } from './release-pe-audit.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const powershell = process.env.ECHA_TEST_POWERSHELL ?? 'pwsh';
const temporary = await mkdtemp(join(tmpdir(), 'echa-installer-test-'));
const install = join(temporary, 'install');
const data = join(temporary, 'data');
const required = ['runtime/node.exe', 'dist/main.js', 'web/dist/index.html', 'echa-desktop.exe',
  'native/workspace-fs/target/release/echa_workspace_fs.node',
  'native/windows-uia/target/release/echa-windows-uia.exe', 'package.json', 'ReleaseFiles.cs', 'check-database.cjs',
  'native/terminal-pty/bin/echa-terminal-pty.exe', 'sbom/terminal-pty.cdx.json',
  'scripts/database-recovery.mjs', 'dist/database-recovery.js', 'dist/schema-version.js', 'sbom/server.cdx.json', 'sbom/web.cdx.json',
  'sbom/windows-uia.cdx.json', 'sbom/workspace-fs.cdx.json', 'sbom/desktop-shell.cdx.json', 'sbom/node.cdx.json',
  'dist/cli.js', 'dist/cli-client.js'];

function manage(directory, action, extra = []) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'psmodulepath'));
  return spawnSync(powershell, ['-NoProfile', '-File', join(directory, 'manage.ps1'), '-Action', action,
    '-InstallRoot', install, '-DataRoot', data, ...extra], { encoding: 'utf8', windowsHide: true, timeout: 120000, env });
}

// Hold the same per-data-directory mutex as Start without launching a server.
// The helper receives only the isolated fixture path and never a credential.
async function holdDataLock() {
  const command = `$ErrorActionPreference='Stop'; $root=[IO.Path]::GetFullPath($env:ECHA_TEST_LOCK_ROOT).TrimEnd('\\').ToUpperInvariant(); ` +
    `$sha=[Security.Cryptography.SHA256]::Create(); try { $hash=[BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($root))).Replace('-','') } finally { $sha.Dispose() }; ` +
    `$mutex=[Threading.Mutex]::new($false,('Local\\ECHA-'+$hash)); try { $null=$mutex.WaitOne(); [Console]::Out.WriteLine('LOCKED'); [Console]::Out.Flush(); $null=[Console]::ReadLine() } finally { $mutex.ReleaseMutex(); $mutex.Dispose() }`;
  const child = spawn(powershell, ['-NoProfile', '-Command', command], {
    env: { ...process.env, ECHA_TEST_LOCK_ROOT: data }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
  });
  let output = '', errors = '';
  child.stderr.on('data', chunk => { errors += String(chunk); });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error('Timed out acquiring test lock.')); }, 15000);
    child.stdout.on('data', chunk => { output += String(chunk); if (output.includes('LOCKED')) { clearTimeout(timer); resolve(); } });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); if (!output.includes('LOCKED')) reject(new Error(`Lock helper failed (${code}): ${errors}`)); });
  });
  return async () => {
    const exited = new Promise((resolve, reject) => { child.once('exit', code => code === 0 ? resolve() : reject(new Error('Lock helper failed.'))); });
    child.stdin.end('\n'); await exited;
  };
}
async function fixture(version, format = 4) {
  const directory = join(temporary, 'package-' + version);
  await mkdir(directory);
  for (const name of ['manage.ps1', 'ReleaseFiles.cs', 'check-database.cjs'])
    await writeFile(join(directory, name), await readFile(join(root, 'packaging', name)));
  const files = [];
  for (const path of required.filter(path =>
    (format >= 2 || !['echa-desktop.exe', 'sbom/desktop-shell.cdx.json'].includes(path)) &&
    (format >= 3 || !['native/terminal-pty/bin/echa-terminal-pty.exe', 'sbom/terminal-pty.cdx.json'].includes(path)) &&
    (format >= 4 || !['dist/cli.js', 'dist/cli-client.js'].includes(path)))) {
    if (path === 'runtime/node.exe') {
      await mkdir(dirname(join(directory, path)), { recursive: true });
      await copyFile(process.execPath, join(directory, path));
    }
    const source = path.startsWith('dist/') || path.startsWith('scripts/') ? join(root, path) : null;
    const bytes = ['ReleaseFiles.cs', 'check-database.cjs', 'runtime/node.exe'].includes(path)
      ? await readFile(join(directory, path)) : path === 'package.json' ? Buffer.from('{"type":"module"}') :
        source && path !== 'dist/main.js' ? await readFile(source) : Buffer.from(version + ':' + path);
    await mkdir(dirname(join(directory, path)), { recursive: true });
    await writeFile(join(directory, path), bytes);
    files.push({ path, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  // The installer itself is included in the inventory.
  const script = await readFile(join(directory, 'manage.ps1'));
  files.push({ path: 'manage.ps1', size: script.length, sha256: createHash('sha256').update(script).digest('hex') });
  await writeFile(join(directory, 'release-manifest.json'), JSON.stringify({
    format, product: 'ECHA', platform: 'win32-x64', version, databaseSchema: 55, files
  }));
  return directory;
}

try {
  const first = await fixture('0.1.0', 1);
  const second = await fixture('0.2.0');
  // Exercise the production staging functions with an actual partial copy failure.
  // The fixture uses a separate directory and never touches an installed version.
  const stageFixture = join(temporary, 'stage-recovery');
  await mkdir(stageFixture);
  const stageSource = join(stageFixture, 'source'), stageVersions = join(stageFixture, 'versions');
  await mkdir(stageSource); await mkdir(stageVersions);
  await writeFile(join(stageSource, 'first.txt'), 'first');
  await writeFile(join(stageFixture, 'sentinel.txt'), 'preserve');
  const recoveryCommand = `
    $ErrorActionPreference='Stop'; Set-StrictMode -Version Latest;
    $source=Join-Path $env:ECHA_STAGE_TEST 'source'; $versions=Join-Path $env:ECHA_STAGE_TEST 'versions';
    Add-Type -Path (Join-Path $env:ECHA_STAGE_PACKAGE 'ReleaseFiles.cs');
    $tokens=$null; $errors=$null;
    $ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $env:ECHA_STAGE_PACKAGE 'manage.ps1'),[ref]$tokens,[ref]$errors);
    if ($errors.Count) { throw 'TEST_PARSE_FAILED' };
    foreach ($name in @('Assert-PlainPath','Remove-InstallerStage','Install-ReleaseStage')) {
      $fn=$ast.Find({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name},$true);
      if (-not $fn) { throw 'TEST_FUNCTION_MISSING' }; . ([scriptblock]::Create($fn.Extent.Text));
    };
    $failed=$false; try { Install-ReleaseStage $source $versions (Join-Path $versions 'unused') @('first.txt','missing.txt') '' } catch { $failed=$true };
    if (-not $failed -or @(Get-ChildItem -LiteralPath $versions -Force).Count -ne 0) { throw 'TEST_STAGE_NOT_CLEANED' };
    $stage=Join-Path $versions ('a'*32+'.staging'); [IO.Directory]::CreateDirectory($stage) | Out-Null;
    [IO.File]::WriteAllText((Join-Path $stage 'unexpected.txt'),'preserve');
    $refused=$false; try { Remove-InstallerStage $stage $versions @('first.txt') } catch { $refused=$true };
    if (-not $refused -or -not (Test-Path -LiteralPath (Join-Path $stage 'unexpected.txt'))) { throw 'TEST_UNSAFE_CLEANUP' };
  `;
  const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'psmodulepath'));
  const recovery = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', recoveryCommand], {
    env: { ...cleanEnv, ECHA_STAGE_TEST: stageFixture, ECHA_STAGE_PACKAGE: first }, encoding: 'utf8', windowsHide: true, timeout: 30000
  });
  assert.equal(recovery.status, 0, recovery.stderr);
  assert.equal(await readFile(join(stageFixture, 'sentinel.txt'), 'utf8'), 'preserve');
  const firstInstall = manage(first, 'Install');
  assert.equal(firstInstall.status, 0, firstInstall.stderr);
  const firstStateBytes = await readFile(join(install, 'current.json'));
  const repeatedInstall = manage(first, 'Install');
  assert.equal(repeatedInstall.status, 0, repeatedInstall.stderr);
  assert.deepEqual(await readFile(join(install, 'current.json')), firstStateBytes, 'A repeated install preserves exact state bytes.');
  for (const [directory, action] of [[second, 'Install'], [second, 'Status'], [second, 'Rollback'], [second, 'Status']]) {
    const result = manage(directory, action);
    assert.equal(result.status, 0, result.stderr);
  }
  const current = JSON.parse(await readFile(join(install, 'current.json'), 'utf8'));
  assert.match(current.current, /^0\.1\.0-/);
  assert.match(current.previous, /^0\.2\.0-/);
  const healthyStatus = manage(first, 'Status');
  assert.equal(healthyStatus.status, 0, healthyStatus.stderr);
  assert.match(healthyStatus.stdout, /Rollback target: Verified:/);
  const nextPackage = await fixture('0.0.9');
  const versionsBeforeCorruption = (await readdir(join(install, 'versions'))).sort();
  // An upgrade cannot promote a new version while either existing pointer
  // references a damaged release, even in an unpinned development install.
  for (const id of [current.current, current.previous]) {
    const path = join(install, 'versions', id, 'release-manifest.json');
    const original = await readFile(path);
    try {
      await writeFile(path, Buffer.concat([original, Buffer.from(' ')]));
      const rejected = manage(nextPackage, 'Install');
      assert.notEqual(rejected.status, 0);
      assert.match(rejected.stderr, /INSTALL_RELEASE_ID_MISMATCH/);
      assert.deepEqual(JSON.parse(await readFile(join(install, 'current.json'), 'utf8')), current);
      assert.deepEqual((await readdir(join(install, 'versions'))).sort(), versionsBeforeCorruption);
    } finally { await writeFile(path, original); }
  }
  // A valid current release must not mask a damaged rollback target.
  const rollbackManifestPath = join(install, 'versions', current.previous, 'release-manifest.json');
  const rollbackManifest = await readFile(rollbackManifestPath);
  try {
    await writeFile(rollbackManifestPath, Buffer.concat([rollbackManifest, Buffer.from(' ')]));
    const damagedStatus = manage(first, 'Status');
    assert.notEqual(damagedStatus.status, 0);
    assert.match(damagedStatus.stderr, /INSTALL_RELEASE_ID_MISMATCH/);
    assert.deepEqual(JSON.parse(await readFile(join(install, 'current.json'), 'utf8')), current);
  } finally { await writeFile(rollbackManifestPath, rollbackManifest); }
  // A self-consistent manifest still must belong to the selected version directory.
  for (const [id, action] of [[current.current, 'Status'], [current.previous, 'Rollback']]) {
    const path = join(install, 'versions', id, 'release-manifest.json');
    const original = await readFile(path);
    const manifest = JSON.parse(original.toString('utf8'));
    try {
      await writeFile(path, JSON.stringify({ ...manifest, version: '9.9.9' }));
      const rejected = manage(first, action);
      assert.notEqual(rejected.status, 0);
      assert.match(rejected.stderr, /INSTALL_RELEASE_ID_MISMATCH/);
      assert.deepEqual(JSON.parse(await readFile(join(install, 'current.json'), 'utf8')), current);
    } finally { await writeFile(path, original); }
  }
  // Rollback would retain the current version as its next target. Verify
  // that version as well before changing the pointer in either direction.
  const currentManifestPath = join(install, 'versions', current.current, 'release-manifest.json');
  const currentManifest = await readFile(currentManifestPath);
  try {
    await writeFile(currentManifestPath, Buffer.concat([currentManifest, Buffer.from(' ')]));
    const rejected = manage(first, 'Rollback');
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /INSTALL_RELEASE_ID_MISMATCH/);
    assert.deepEqual(JSON.parse(await readFile(join(install, 'current.json'), 'utf8')), current);
  } finally { await writeFile(currentManifestPath, currentManifest); }
  const releaseLock = await holdDataLock();
  try {
    for (const action of ['Install', 'Rollback', 'RotateToken', 'Uninstall']) {
      const locked = manage(first, action, action === 'Uninstall' ? ['-ConfirmUninstall'] : []);
      assert.notEqual(locked.status, 0, `${action} must refuse while the data is in use`);
      assert.match(locked.stderr, /ECHA_DATA_IN_USE/);
    }
    assert.deepEqual(JSON.parse(await readFile(join(install, 'current.json'), 'utf8')), current);
  } finally { await releaseLock(); }
  const incomplete = await fixture('0.3.0', 1);
  const incompleteManifestPath = join(incomplete, 'release-manifest.json');
  const incompleteManifest = JSON.parse(await readFile(incompleteManifestPath, 'utf8'));
  incompleteManifest.format = 2;
  await writeFile(incompleteManifestPath, JSON.stringify(incompleteManifest));
  const missingShell = manage(incomplete, 'Install');
  assert.notEqual(missingShell.status, 0);
  assert.match(missingShell.stderr, /RELEASE_REQUIRED_FILE_MISSING/);
  const incompletePty = await fixture('0.4.0', 2);
  const ptyManifestPath = join(incompletePty, 'release-manifest.json');
  const ptyManifest = JSON.parse(await readFile(ptyManifestPath, 'utf8'));
  ptyManifest.format = 3;
  await writeFile(ptyManifestPath, JSON.stringify(ptyManifest));
  const missingPty = manage(incompletePty, 'Install');
  assert.notEqual(missingPty.status, 0);
  assert.match(missingPty.stderr, /RELEASE_REQUIRED_FILE_MISSING/);
  const incompleteRecovery = await fixture('0.5.0');
  const recoveryManifestPath = join(incompleteRecovery, 'release-manifest.json');
  const recoveryManifest = JSON.parse(await readFile(recoveryManifestPath, 'utf8'));
  const { unlink: removeFile } = await import('node:fs/promises');
  await removeFile(join(incompleteRecovery, 'dist/database-recovery.js'));
  recoveryManifest.files = recoveryManifest.files.filter(file => file.path !== 'dist/database-recovery.js');
  await writeFile(recoveryManifestPath, JSON.stringify(recoveryManifest));
  const missingRecovery = manage(incompleteRecovery, 'Install');
  assert.notEqual(missingRecovery.status, 0);
  assert.match(missingRecovery.stderr, /RELEASE_REQUIRED_FILE_MISSING/);
  const incompleteCli = await fixture('0.6.0', 3);
  const cliManifestPath = join(incompleteCli, 'release-manifest.json');
  const cliManifest = JSON.parse(await readFile(cliManifestPath, 'utf8'));
  cliManifest.format = 4;
  await writeFile(cliManifestPath, JSON.stringify(cliManifest));
  const missingCli = manage(incompleteCli, 'Install');
  assert.notEqual(missingCli.status, 0);
  assert.match(missingCli.stderr, /RELEASE_REQUIRED_FILE_MISSING/);
  const partialCli = await fixture('0.7.0');
  const partialManifestPath = join(partialCli, 'release-manifest.json');
  const partialManifest = JSON.parse(await readFile(partialManifestPath, 'utf8'));
  await removeFile(join(partialCli, 'dist/cli-client.js'));
  partialManifest.files = partialManifest.files.filter(file => file.path !== 'dist/cli-client.js');
  await writeFile(partialManifestPath, JSON.stringify(partialManifest));
  const missingCliClient = manage(partialCli, 'Install');
  assert.notEqual(missingCliClient.status, 0);
  assert.match(missingCliClient.stderr, /RELEASE_REQUIRED_FILE_MISSING/);
  assert.deepEqual(JSON.parse(await readFile(join(install, 'current.json'), 'utf8')), current);
  const tokenBefore = manage(first, 'ShowToken');
  assert.equal(tokenBefore.status, 0, tokenBefore.stderr);
  assert.match(tokenBefore.stdout.trim(), /^[A-F0-9]{64}$/);
  const rotation = manage(first, 'RotateToken');
  assert.equal(rotation.status, 0, rotation.stderr);
  const tokenAfter = manage(first, 'ShowToken');
  assert.equal(tokenAfter.status, 0, tokenAfter.stderr);
  assert.notEqual(tokenAfter.stdout.trim(), tokenBefore.stdout.trim());
  await mkdir(data, { recursive: true });
  // Use the real migration path so recovery verifies the required historical
  // triggers and columns as well as SQLite integrity.
  const { Store } = await import('../dist/storage.js');
  const live = new Store(join(data, 'echa.db'));
  live.createProject('Recovery fixture');
  live.close();
  const backup = join(temporary, 'backup');
  const restore = join(temporary, 'restore');
  {
    const saved = manage(first, 'Backup', ['-DestinationDirectory', backup]);
    assert.equal(saved.status, 0, saved.stderr + saved.stdout);
    const restored = manage(first, 'Restore', ['-SourceDatabase', join(backup, 'echa.db'), '-DestinationDirectory', restore]);
    assert.equal(restored.status, 0, restored.stderr + restored.stdout);
    const recovered = new DatabaseSync(join(restore, 'echa.db'), { readOnly: true });
    try { assert.equal(recovered.prepare('SELECT name FROM projects').get().name, 'Recovery fixture'); }
    finally { recovered.close(); }
    assert.notEqual(manage(first, 'Backup', ['-DestinationDirectory', backup]).status, 0);
  }
  const originalMain = await readFile(join(second, 'dist/main.js'));
  await writeFile(join(second, 'dist/main.js'), 'tampered');
  const corrupted = manage(second, 'Install');
  assert.notEqual(corrupted.status, 0);
  assert.match(corrupted.stderr, /RELEASE_FILE_HASH_MISMATCH/);
  assert.deepEqual(JSON.parse(await readFile(join(install, 'current.json'), 'utf8')), current);
  await writeFile(join(second, 'dist/main.js'), originalMain);
  await writeFile(join(first, 'unexpected.txt'), 'extra');
  assert.notEqual(manage(first, 'Install').status, 0);
  const { unlink, access } = await import('node:fs/promises');
  await unlink(join(first, 'unexpected.txt'));
  const database = new DatabaseSync(join(data, 'echa.db'));
  database.exec('PRAGMA user_version=57');
  database.close();
  const incompatibleStatus = manage(second, 'Status');
  assert.equal(incompatibleStatus.status, 0, incompatibleStatus.stderr);
  assert.match(incompatibleStatus.stdout, /Rollback target: Verified inventory, database schema incompatible:/);
  const incompatible = manage(second, 'Rollback');
  assert.notEqual(incompatible.status, 0);
  assert.match(incompatible.stderr, /DATABASE_SCHEMA_INCOMPATIBLE/);
  assert.deepEqual(JSON.parse(await readFile(join(install, 'current.json'), 'utf8')), current);
  // An incompatible upgrade must be rejected before its verified staging
  // directory is promoted. Otherwise it becomes an unreferenced installation.
  const incompatiblePackage = await fixture('0.9.0');
  const versionsBefore = (await readdir(join(install, 'versions'))).sort();
  const failedUpgrade = manage(incompatiblePackage, 'Install');
  assert.notEqual(failedUpgrade.status, 0);
  assert.match(failedUpgrade.stderr, /DATABASE_SCHEMA_INCOMPATIBLE/);
  assert.deepEqual((await readdir(join(install, 'versions'))).sort(), versionsBefore);
  assert.deepEqual(JSON.parse(await readFile(join(install, 'current.json'), 'utf8')), current);
  const refused = manage(first, 'Uninstall');
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /UNINSTALL_CONFIRMATION_REQUIRED/);
  await writeFile(join(install, 'unexpected.txt'), 'preserve');
  const unexpected = manage(first, 'Uninstall', ['-ConfirmUninstall']);
  assert.notEqual(unexpected.status, 0);
  assert.match(unexpected.stderr, /UNINSTALL_UNEXPECTED_ENTRY/);
  await unlink(join(install, 'unexpected.txt'));
  const sourcePackage = await fixture('0.8.0');
  const sourceManifestPath = join(sourcePackage, 'release-manifest.json');
  const { DATABASE_SCHEMA_VERSION } = await import('../dist/schema-version.js');
  const sourceManifest = { ...JSON.parse(await readFile(sourceManifestPath, 'utf8')), format: 5, databaseSchema: DATABASE_SCHEMA_VERSION,
    nodeVersion: process.version,
    source: { state: 'clean', commit: 'a'.repeat(40), tree: 'b'.repeat(40) } };
  // The format-5 fixture validates headers without executing these synthetic binaries.
  for (const [name, dll] of releasePeFiles) {
    if (name === 'runtime/node.exe') continue;
    const bytes = fixtureWindowsX64Pe(dll);
    await writeFile(join(sourcePackage, name), bytes);
    const entry = sourceManifest.files.find(file => file.path === name);
    entry.size = bytes.length; entry.sha256 = createHash('sha256').update(bytes).digest('hex');
  }
  const nodeBomPath = join(sourcePackage, 'sbom/node.cdx.json');
  const nodeEntry = sourceManifest.files.find(file => file.path === 'sbom/node.cdx.json');
  const runtimeEntry = sourceManifest.files.find(file => file.path === 'runtime/node.exe');
  const nodeBom = { bomFormat: 'CycloneDX', metadata: { component: { type: 'application', name: 'node',
    version: process.version.slice(1), 'bom-ref': 'pkg:generic/node@' + process.version.slice(1),
    hashes: [{ alg: 'SHA-256', content: runtimeEntry.sha256 }] } } };
  async function writeNodeBom(bom) {
    const bytes = Buffer.from(JSON.stringify(bom));
    await writeFile(nodeBomPath, bytes);
    nodeEntry.size = bytes.length;
    nodeEntry.sha256 = createHash('sha256').update(bytes).digest('hex');
    await writeFile(sourceManifestPath, JSON.stringify(sourceManifest));
  }
  await writeNodeBom(nodeBom);
  const desktopPath = join(sourcePackage, 'echa-desktop.exe');
  const desktopEntry = sourceManifest.files.find(file => file.path === 'echa-desktop.exe');
  const desktopBytes = await readFile(desktopPath), desktopHash = desktopEntry.sha256;
  const wrongMachine = Buffer.from(desktopBytes); wrongMachine.writeUInt16LE(0x14c, 132);
  await writeFile(desktopPath, wrongMachine);
  desktopEntry.sha256 = createHash('sha256').update(wrongMachine).digest('hex');
  await writeFile(sourceManifestPath, JSON.stringify(sourceManifest));
  const invalidPe = manage(sourcePackage, 'Install');
  assert.notEqual(invalidPe.status, 0); assert.match(invalidPe.stderr, /RELEASE_PE_INVALID/);
  await writeFile(desktopPath, desktopBytes); desktopEntry.sha256 = desktopHash;
  await writeFile(sourceManifestPath, JSON.stringify(sourceManifest));
  await writeFile(sourceManifestPath, JSON.stringify({ ...sourceManifest, files: sourceManifest.files.map(file =>
    file.path === 'sbom/node.cdx.json' ? { ...file, size: 65537 } : file) }));
  const oversizedBom = manage(sourcePackage, 'Install');
  assert.notEqual(oversizedBom.status, 0); assert.match(oversizedBom.stderr, /RELEASE_SBOM_SIZE_INVALID/);
  await writeFile(sourceManifestPath, JSON.stringify({ ...sourceManifest, nodeVersion: 'v23.0.0' }));
  const unsupportedRuntime = manage(sourcePackage, 'Install');
  assert.notEqual(unsupportedRuntime.status, 0); assert.match(unsupportedRuntime.stderr, /RELEASE_RUNTIME_VERSION_INVALID/);
  await writeFile(sourceManifestPath, JSON.stringify({ ...sourceManifest, databaseSchema: DATABASE_SCHEMA_VERSION + 1 }));
  const invalidSchema = manage(sourcePackage, 'Install');
  assert.notEqual(invalidSchema.status, 0); assert.match(invalidSchema.stderr, /RELEASE_DATABASE_SCHEMA_MISMATCH/);
  await writeFile(sourceManifestPath, JSON.stringify({ ...sourceManifest, source: { state: 'clean', commit: 'bad', tree: 'b'.repeat(40) } }));
  const invalidSource = manage(sourcePackage, 'Install');
  assert.notEqual(invalidSource.status, 0); assert.match(invalidSource.stderr, /RELEASE_SOURCE_INVALID/);
  await writeNodeBom({ ...nodeBom, metadata: { component: { ...nodeBom.metadata.component,
    hashes: [{ alg: 'SHA-256', content: '0'.repeat(64) }] } } });
  const invalidRuntime = manage(sourcePackage, 'Install');
  assert.notEqual(invalidRuntime.status, 0); assert.match(invalidRuntime.stderr, /RELEASE_RUNTIME_SBOM_MISMATCH/);
  await writeNodeBom(nodeBom);
  await writeFile(sourceManifestPath, JSON.stringify(sourceManifest));
  const sourceInstall = manage(sourcePackage, 'Install');
  assert.equal(sourceInstall.status, 0, sourceInstall.stderr);
  const removed = manage(first, 'Uninstall', ['-ConfirmUninstall']);
  assert.equal(removed.status, 0, removed.stderr);
  await assert.rejects(access(install));
  await access(join(data, 'echa.db'));
  // Restore the isolated fixture's compatible version after the rejection test.
  const compatible = new DatabaseSync(join(data, 'echa.db'));
  compatible.exec('PRAGMA user_version=55'); compatible.close();
  const pinFor = async directory => createHash('sha256').update(await readFile(join(directory, 'release-manifest.json'))).digest('hex');
  const firstPin = await pinFor(first), secondPin = await pinFor(second);
  const badPin = manage(first, 'Install', ['-ManifestSha256', '0'.repeat(64)]);
  assert.notEqual(badPin.status, 0); assert.match(badPin.stderr, /RELEASE_MANIFEST_PIN_MISMATCH/);
  const pinnedFirst = manage(first, 'Install', ['-ManifestSha256', firstPin]);
  assert.equal(pinnedFirst.status, 0, pinnedFirst.stderr);
  const missingPin = manage(second, 'Install');
  assert.notEqual(missingPin.status, 0); assert.match(missingPin.stderr, /RELEASE_MANIFEST_PIN_REQUIRED/);
  const pinnedSecond = manage(second, 'Install', ['-ManifestSha256', secondPin]);
  assert.equal(pinnedSecond.status, 0, pinnedSecond.stderr);
  const pinnedState = JSON.parse(await readFile(join(install, 'current.json'), 'utf8'));
  assert.equal(pinnedState.manifestPolicy.state, 'required');
  assert.equal(pinnedState.manifestPolicy.pins[pinnedState.current], secondPin);
  assert.equal(pinnedState.manifestPolicy.pins[pinnedState.previous], firstPin);
  const previousManifestPath = join(install, 'versions', pinnedState.previous, 'release-manifest.json');
  const originalPrevious = await readFile(previousManifestPath);
  try {
    await writeFile(previousManifestPath, Buffer.concat([originalPrevious, Buffer.from(' ')]));
    const rejectedRollback = manage(second, 'Rollback');
    assert.notEqual(rejectedRollback.status, 0); assert.match(rejectedRollback.stderr, /RELEASE_MANIFEST_PIN_MISMATCH/);
    assert.deepEqual(JSON.parse(await readFile(join(install, 'current.json'), 'utf8')), pinnedState);
  } finally { await writeFile(previousManifestPath, originalPrevious); }
  const pinnedRollback = manage(second, 'Rollback');
  assert.equal(pinnedRollback.status, 0, pinnedRollback.stderr);
  const pinnedRemoved = manage(first, 'Uninstall', ['-ConfirmUninstall']);
  assert.equal(pinnedRemoved.status, 0, pinnedRemoved.stderr);
  console.log('Installer fixture verified install, upgrade, rollback, corruption, manifest pin enforcement and unlisted-file rejection.');
} finally {
  await rm(temporary, { recursive: true, force: true });
}
