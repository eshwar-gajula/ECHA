import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';

const app = process.argv[2] && resolve(process.argv[2]);
if (!app) throw new Error('Usage: node scripts/smoke-installed-release.mjs <installed-version-directory>');
const temporary = await mkdtemp(join(tmpdir(), 'echa-installed-smoke-'));
const listener = createServer();
await new Promise((resolve, reject) => listener.once('error', reject).listen(0, '127.0.0.1', resolve));
const port = listener.address().port;
await new Promise(resolve => listener.close(resolve));
const token = randomBytes(32).toString('hex');
await mkdir(join(temporary, 'workspaces'));
await mkdir(join(temporary, 'temp'));
// Avoid inheriting provider credentials, user workspaces, or daemon settings.
const environment = {};
for (const key of ['SystemRoot', 'WINDIR', 'PATH']) if (process.env[key]) environment[key] = process.env[key];
Object.assign(environment, { TEMP: join(temporary, 'temp'), TMP: join(temporary, 'temp'), TMPDIR: join(temporary, 'temp'),
  ECHA_API_TOKEN: token, ECHA_PORT: String(port), ECHA_DB_PATH: join(temporary, 'echa.db'),
  ECHA_WORKSPACE_ROOT: join(temporary, 'workspaces') });
let child, closed, failure;
function recover(operation, source, destination) {
  // The installed runtime and recovery entry point must be used together.
  // Do not forward subprocess output, which can include local paths.
  return spawnSync(join(app, 'runtime/node.exe'), [join(app, 'scripts/database-recovery.mjs'),
    operation, source, destination], {
    cwd: app, windowsHide: true, encoding: 'utf8', timeout: 60_000, env: environment
  });
}
function checkSnapshot(path, projectId) {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(database.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(database.prepare('PRAGMA foreign_key_check').get(), undefined);
    assert.equal(database.prepare('SELECT id FROM projects WHERE id = ?').get(projectId)?.id, projectId);
  } finally { database.close(); }
}
function startRuntime() {
  failure = undefined;
  child = spawn(join(app, 'runtime/node.exe'), [join(app, 'dist/main.js')], {
    cwd: app, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: environment
  });
  // Drain child output without retaining application logs or credentials.
  child.stdout.resume(); child.stderr.resume();
  closed = new Promise(resolve => child.once('close', resolve));
  child.once('error', error => { failure = error; });
}
async function waitForRuntime(base) {
  const deadline = performance.now() + 60_000;
  while (performance.now() < deadline) {
    if (failure || child.exitCode !== null) throw new Error('INSTALLED_SERVER_EXITED');
    try { if ((await fetch(base + '/health', { signal: AbortSignal.timeout(1000) })).ok) return; }
    catch {}
    await delay(250);
  }
  throw new Error('INSTALLED_SERVER_START_TIMEOUT');
}
startRuntime();
try {
  const base = 'http://127.0.0.1:' + port;
  await waitForRuntime(base);
  const home = await fetch(base);
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /<div id="root"/);
  const asset = /src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
  assert.ok(asset, 'missing built application script');
  assert.equal((await fetch(base + asset)).status, 200);
  assert.equal((await fetch(base + '/v1/projects')).status, 401);
  const projects = await fetch(base + '/v1/projects', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(projects.status, 200);
  assert.ok(Array.isArray((await projects.json()).projects));
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const created = await fetch(base + '/v1/projects', { method: 'POST', headers, body: JSON.stringify({ name: 'Installed restart fixture' }) });
  assert.equal(created.status, 201);
  const project = await created.json();
  // The server is still running with its WAL open. The packaged recovery
  // command must create a self-contained snapshot and refuse overwriting it.
  const backupDirectory = join(temporary, 'backup');
  const backup = recover('backup', join(temporary, 'echa.db'), backupDirectory);
  assert.equal(backup.status, 0, 'Installed live backup failed');
  const backupSnapshot = join(backupDirectory, 'echa.db');
  checkSnapshot(backupSnapshot, project.id);
  const collision = recover('backup', join(temporary, 'echa.db'), backupDirectory);
  assert.notEqual(collision.status, 0, 'Installed backup must not overwrite a destination');
  assert.match(collision.stderr, /DESTINATION_ALREADY_EXISTS/u);
  const restoreDirectory = join(temporary, 'restored');
  const restore = recover('restore', backupSnapshot, restoreDirectory);
  assert.equal(restore.status, 0, 'Installed restore failed');
  checkSnapshot(join(restoreDirectory, 'echa.db'), project.id);
  const cli = spawn(join(app, 'runtime/node.exe'), [join(app, 'dist/cli.js'), 'tasks', project.id], {
    cwd: app, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000,
    env: { ...environment, ECHA_API_URL: base }
  });
  let cliOutput = '', cliError = '';
  cli.stdout.on('data', chunk => { if (cliOutput.length < 100_000) cliOutput += String(chunk); });
  cli.stderr.on('data', chunk => { if (cliError.length < 10_000) cliError += String(chunk); });
  const cliCode = await new Promise((resolve, reject) => { cli.once('error', reject); cli.once('close', resolve); });
  assert.equal(cliCode, 0, 'Installed CLI failed');
  assert.ok(!cliOutput.includes(token) && !cliError.includes(token), 'Installed CLI exposed authentication');
  assert.deepEqual(JSON.parse(cliOutput).tasks, [], 'Installed CLI reads the scoped project');
  const binding = await fetch(base + '/v1/projects/' + project.id + '/repository-binding', { headers });
  assert.equal(binding.status, 200, 'installed schema includes repository bindings');
  assert.equal((await binding.json()).configured, false);
  child.kill();
  await Promise.race([closed, delay(10_000, undefined, { ref: false }).then(() => { throw new Error('INSTALLED_SERVER_STOP_TIMEOUT'); })]);
  startRuntime();
  await waitForRuntime(base);
  const reopened = await (await fetch(base + '/v1/projects', { headers })).json();
  assert.ok(reopened.projects.some(item => item.id === project.id && item.name === 'Installed restart fixture'));
  const snapshot = await fetch(base + '/v1/projects/' + project.id + '/workspace/export', {
    method: 'POST', headers, body: JSON.stringify({ sections: ['settings', 'attachments'] })
  });
  assert.equal(snapshot.status, 200);
  const metadata = await snapshot.json();
  assert.equal(metadata.settings.repository.configured, false);
  assert.deepEqual(metadata.attachments, []);
  assert.ok((await readFile(join(app, 'release-manifest.json'), 'utf8')).includes('"databaseSchema"'));
  console.log('Installed runtime, CLI, health, web assets, authentication, live backup, restore, collision refusal, SQLite restart and workspace metadata verified.');
} finally {
  child.kill();
  await Promise.race([closed, delay(5000)]);
  await rm(temporary, { recursive: true, force: true });
}
