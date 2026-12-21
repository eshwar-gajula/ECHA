import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdtemp, readFile, realpath, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyRelease } from './verify-release.mjs';

// Run only against an explicitly supplied package on Windows. All installer
// paths are fresh children of a directory created by this process.
if (process.platform !== 'win32' || !process.argv[2]) {
  throw new Error('Usage on Windows: node scripts/smoke-managed-release.mjs <release-directory>');
}
const source = resolve(process.argv[2]);
const verified = await verifyRelease(source);
const temporary = await mkdtemp(join(tmpdir(), 'echa-managed-smoke-'));
const install = join(temporary, 'installation');
const data = join(temporary, 'data');
const powershell = process.env.ECHA_TEST_POWERSHELL ?? 'pwsh';
const smoke = fileURLToPath(new URL('./smoke-installed-release.mjs', import.meta.url));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
let completed = false;

function manage(action, extra = []) {
  const result = spawnSync(powershell, ['-NoProfile', '-File', join(source, 'manage.ps1'), '-Action', action,
    '-InstallRoot', install, '-DataRoot', data, ...extra], { windowsHide: true, encoding: 'utf8', timeout: 300_000 });
  if (result.error) throw new Error(`MANAGED_SMOKE_${action}_EXECUTION_FAILED`);
  return result; // Output can contain a token. Never print it.
}
function requireSuccess(action, extra = []) {
  const result = manage(action, extra);
  if (result.status !== 0) throw new Error(`MANAGED_SMOKE_${action}_FAILED`);
  return result;
}

try {
  requireSuccess('Install');
  const initial = await readFile(join(install, 'current.json'));
  const state = JSON.parse(initial.toString('utf8'));
  assert.match(state.current, /^\d+\.\d+\.\d+-[a-f0-9]{16}$/);
  assert.equal(state.previous, null);
  const installed = join(install, 'versions', state.current);
  const installedVerification = await verifyRelease(installed);
  assert.equal(installedVerification.manifestSha256, verified.manifestSha256);
  requireSuccess('Install'); requireSuccess('Status');
  assert.deepEqual(await readFile(join(install, 'current.json')), initial, 'Repeated install is idempotent.');

  const token = requireSuccess('ShowToken').stdout.trim();
  if (!/^[A-F0-9]{64}$/.test(token)) throw new Error('MANAGED_SMOKE_TOKEN_INVALID');
  const tokenPath = join(data, 'api-token.dpapi');
  const tokenHash = digest(await readFile(tokenPath));
  const sentinel = join(data, 'smoke-preservation.txt');
  const fixture = randomBytes(32);
  await writeFile(sentinel, fixture, { flag: 'wx' });

  const runtime = spawnSync(process.execPath, [smoke, installed], { windowsHide: true, encoding: 'utf8', timeout: 180_000 });
  if (runtime.error || runtime.status !== 0) throw new Error('MANAGED_SMOKE_INSTALLED_RUNTIME_FAILED');
  assert.ok(!String(runtime.stdout).includes(token) && !String(runtime.stderr).includes(token), 'Runtime smoke must not expose the token.');
  const refused = manage('Uninstall');
  assert.notEqual(refused.status, 0); assert.match(refused.stderr, /UNINSTALL_CONFIRMATION_REQUIRED/);
  assert.deepEqual(await readFile(join(install, 'current.json')), initial, 'Unconfirmed uninstall preserves installation.');
  requireSuccess('Uninstall', ['-ConfirmUninstall']);
  await assert.rejects(lstat(install), { code: 'ENOENT' });
  assert.equal(digest(await readFile(tokenPath)), tokenHash, 'Uninstall preserves the protected token.');
  assert.deepEqual(await readFile(sentinel), fixture, 'Uninstall preserves separate user data.');
  completed = true;
  console.log('Managed Windows release smoke passed: verified install, idempotence, status, installed runtime and CLI, uninstall confirmation, removal, and separate data preservation.');
} finally {
  // On failure retain the isolated directory for diagnosis. On success remove
  // only the two known fixture files and empty directories, with no recursive deletion.
  if (completed) {
    const actual = await realpath(temporary);
    assert.equal(actual, temporary);
    assert.equal(dirname(actual), await realpath(tmpdir()));
    assert.match(basename(actual), /^echa-managed-smoke-[A-Za-z0-9]+$/);
    await unlink(join(data, 'smoke-preservation.txt'));
    await unlink(join(data, 'api-token.dpapi'));
    await rmdir(data); await rmdir(temporary);
  } else {
    console.error('Managed smoke failed. Isolated test directory retained for inspection:', temporary);
  }
}
