import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { verifyRelease } from './verify-release.mjs';

// Run on Windows with two independently built, inventoried releases. The
// newer release must support -DesktopControl and a higher database schema.
// All installation and data paths are isolated temporary directories.
if (process.platform !== 'win32' || process.argv.length !== 4) {
  throw new Error('Usage on Windows: node scripts/smoke-release-upgrade.mjs <older-package> <newer-package>');
}
const older = resolve(process.argv[2]), newer = resolve(process.argv[3]);
const [oldReport, newReport] = await Promise.all([verifyRelease(older), verifyRelease(newer)]);
const [oldManifest, newManifest] = await Promise.all([older, newer].map(async directory =>
  JSON.parse(await readFile(join(directory, 'release-manifest.json'), 'utf8'))));
assert.notEqual(oldReport.manifestSha256, newReport.manifestSha256, 'Two distinct packages are required');
assert.ok(newManifest.databaseSchema > oldManifest.databaseSchema, 'Use packages with increasing database schemas');
const temporary = await mkdtemp(join(tmpdir(), 'echa-release-upgrade-'));
const install = join(temporary, 'installation'), data = join(temporary, 'data');
const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
// Do not pass provider credentials or unrelated developer settings to a
// package under test. Windows PowerShell and Node need only these OS paths.
const env = {};
for (const key of ['SystemRoot', 'WINDIR', 'PATH', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP']) {
  if (process.env[key]) env[key] = process.env[key];
}
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
let child, closed, controlled = false, passed = false;
function manage(packageDir, action, extra = []) {
  const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-File', join(packageDir, 'manage.ps1'),
    '-Action', action, '-InstallRoot', install, '-DataRoot', data, ...extra],
  { env, encoding: 'utf8', windowsHide: true, timeout: 600_000 });
  if (result.error) throw new Error('UPGRADE_SMOKE_' + action + '_EXECUTION_FAILED');
  return result; // May contain a token. Never print subprocess output.
}
function success(packageDir, action, extra = []) {
  const result = manage(packageDir, action, extra);
  if (result.status !== 0) throw new Error('UPGRADE_SMOKE_' + action + '_FAILED');
  return result;
}
async function state() { return JSON.parse(await readFile(join(install, 'current.json'), 'utf8')); }
async function freePort() {
  const server = createServer();
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  const port = server.address().port;
  await new Promise(ok => server.close(ok));
  return port;
}
async function stopOwned() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  if (controlled) child.stdin.end('Q');
  else child.kill(); // Simulate an interrupted legacy process; only our child.
  await Promise.race([closed, delay(15_000, undefined, { ref: false })]);
  if (child.exitCode === null && child.signalCode === null) {
    // Only the process spawned by this script and its descendants.
    spawnSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/taskkill.exe'),
      ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 15_000 });
    await Promise.race([closed, delay(5000, undefined, { ref: false })]);
  }
}
try {
  success(older, 'Install');
  const original = await state();
  assert.equal(original.previous, null);
  const token = success(older, 'ShowToken').stdout.trim();
  assert.ok(/^[A-F0-9]{64}$/u.test(token), 'Installed token format is invalid');
  const tokenHash = sha(await readFile(join(data, 'api-token.dpapi')));
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const legacyPort = await freePort();
  const legacyApp = join(install, 'versions', original.current);
  child = spawn(join(legacyApp, 'runtime/node.exe'), [join(legacyApp, 'dist/main.js')], {
    cwd: legacyApp, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...env, ECHA_API_TOKEN: token, ECHA_PORT: String(legacyPort),
      ECHA_DB_PATH: join(data, 'echa.db'), ECHA_WORKSPACE_ROOT: join(data, 'workspaces') }
  });
  closed = new Promise((ok, fail) => { child.once('error', fail); child.once('close', ok); });
  let legacyOutput = '', legacyReady = false;
  child.stdout.on('data', chunk => {
    legacyOutput = (legacyOutput + String(chunk)).slice(-1024);
    if (legacyOutput.includes('ECHA API listening on 127.0.0.1:' + legacyPort + ';')) legacyReady = true;
  });
  child.stderr.resume();
  const legacyDeadline = Date.now() + 120_000;
  while (!legacyReady && Date.now() < legacyDeadline && child.exitCode === null) await delay(250);
  assert.ok(legacyReady, 'Legacy installed server did not announce readiness');
  const legacyCreated = await fetch('http://127.0.0.1:' + legacyPort + '/v1/projects', {
    method: 'POST', headers, body: JSON.stringify({ name: 'Legacy migration fixture' })
  });
  assert.equal(legacyCreated.status, 201);
  const legacyProject = await legacyCreated.json();
  await stopOwned();
  await closed;
  success(newer, 'Install');
  const upgraded = await state();
  assert.equal(upgraded.previous, original.current);
  assert.notEqual(upgraded.current, original.current);
  success(newer, 'Rollback');
  const rolledBack = await state();
  assert.equal(rolledBack.current, original.current);
  assert.equal(rolledBack.previous, upgraded.current);
  success(newer, 'Rollback');
  assert.deepEqual(await state(), upgraded, 'Rollback then roll-forward preserves the version pointers');
  assert.equal(success(newer, 'ShowToken').stdout.trim() === token, true, 'Upgrade preserves authentication');
  const port = await freePort();
  controlled = true;
  child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-File', join(newer, 'manage.ps1'),
    '-Action', 'Start', '-InstallRoot', install, '-DataRoot', data, '-Port', String(port), '-DesktopControl'],
  { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  closed = new Promise((ok, fail) => { child.once('error', fail); child.once('close', ok); });
  // Drain output, keeping only a bounded readiness suffix.
  let output = '', announced = false;
  child.stdout.on('data', chunk => {
    output = (output + String(chunk)).slice(-1024);
    if (output.includes('ECHA API listening on 127.0.0.1:' + port + ';')) announced = true;
  });
  child.stderr.resume();
  const deadline = Date.now() + 120_000;
  while (!announced && Date.now() < deadline && child.exitCode === null) await delay(250);
  assert.ok(announced, 'Installed server did not announce readiness');
  const base = 'http://127.0.0.1:' + port;
  const created = await fetch(base + '/v1/projects', { method: 'POST', headers,
    body: JSON.stringify({ name: 'Upgrade recovery fixture' }) });
  assert.equal(created.status, 201);
  const project = await created.json();
  await stopOwned();
  assert.equal(await closed, 0, 'Installed server must stop gracefully');
  const database = new DatabaseSync(join(data, 'echa.db'), { readOnly: true });
  try {
    assert.equal(database.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(Number(database.prepare('PRAGMA user_version').get().user_version), newManifest.databaseSchema);
    assert.equal(database.prepare('SELECT id FROM projects WHERE id = ?').get(project.id)?.id, project.id);
    assert.equal(database.prepare('SELECT id FROM projects WHERE id = ?').get(legacyProject.id)?.id, legacyProject.id);
  } finally { database.close(); }
  const beforeRefusal = await readFile(join(install, 'current.json'));
  const refused = manage(newer, 'Rollback');
  assert.notEqual(refused.status, 0, 'Rollback must refuse a newer database schema');
  assert.match(refused.stderr, /DATABASE_SCHEMA_INCOMPATIBLE/u);
  assert.deepEqual(await readFile(join(install, 'current.json')), beforeRefusal);
  assert.equal(sha(await readFile(join(data, 'api-token.dpapi'))), tokenHash);
  success(newer, 'Uninstall', ['-ConfirmUninstall']);
  const preserved = new DatabaseSync(join(data, 'echa.db'), { readOnly: true });
  try {
    assert.equal(preserved.prepare('SELECT id FROM projects WHERE id = ?').get(project.id)?.id, project.id);
    assert.equal(preserved.prepare('SELECT id FROM projects WHERE id = ?').get(legacyProject.id)?.id, legacyProject.id);
  }
  finally { preserved.close(); }
  passed = true;
  console.log('Installed upgrade, rollback, roll-forward, migration, incompatible rollback refusal and data preservation verified.');
} finally {
  await stopOwned();
  if (passed) {
    const actual = await realpath(temporary);
    assert.equal(dirname(actual), await realpath(tmpdir()));
    assert.match(basename(actual), /^echa-release-upgrade-[A-Za-z0-9]+$/u);
    await rm(actual, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
  } else console.error('Isolated upgrade smoke directory retained:', temporary);
}
