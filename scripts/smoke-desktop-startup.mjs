import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, copyFile, writeFile, rm, realpath, readFile, access } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, basename, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { verifyRelease } from './verify-release.mjs';

// This fixture runs the real native desktop executable and current application.
// Its launcher uses the real DPAPI token creation path with a fresh data root.
if (process.platform !== 'win32') throw new Error('Windows desktop smoke required');
const root = resolve('.');
const args = process.argv.slice(2);
const managedIndex = args.indexOf('--managed-release');
if (managedIndex >= 0 && !args[managedIndex + 1]) throw new Error('Provide a release directory after --managed-release');
const release = managedIndex < 0 ? undefined : resolve(args[managedIndex + 1]);
const exe = resolve((managedIndex === 0 ? undefined : args[0]) ?? 'native/desktop-shell/target/debug/echa-desktop.exe');
const temporary = await mkdtemp(join(tmpdir(), 'echa-desktop-smoke-'));
const launcher = join(temporary, 'launcher'), data = join(temporary, 'data'), profile = join(temporary, 'webview');
const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const listen = createServer();
await new Promise((ok, fail) => listen.once('error', fail).listen(0, '127.0.0.1', ok));
const port = listen.address().port;
await new Promise(ok => listen.close(ok));
let child, closed, socket, startTicks, completed = false, forcedClose = false;
const env = {};
for (const key of ['SystemRoot', 'WINDIR', 'PATH', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP']) {
  if (process.env[key]) env[key] = process.env[key];
}
Object.assign(env, { ECHA_DESKTOP_INSTALL_ROOT: join(temporary, 'installation'), ECHA_DESKTOP_DATA_ROOT: data,
  ECHA_SMOKE_ROOT: root, ECHA_SMOKE_NODE: process.execPath, WEBVIEW2_USER_DATA_FOLDER: profile,
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1` });
try {
  await mkdir(launcher); await mkdir(data);
  let manager = join(root, 'packaging/manage.ps1');
  let desktopExecutable = join(launcher, 'echa-desktop.exe');
  if (release) {
    const verified = await verifyRelease(release);
    const installation = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-File', join(release, 'manage.ps1'),
      '-Action', 'Install', '-InstallRoot', env.ECHA_DESKTOP_INSTALL_ROOT, '-DataRoot', data],
      { env, encoding: 'utf8', windowsHide: true, timeout: 600_000 });
    assert.ok(installation.status === 0, 'Isolated managed installation failed');
    // Launch the exact installed executable and its adjacent installed
    // manager. This also exercises release inventory verification on Start.
    const state = JSON.parse(await readFile(join(env.ECHA_DESKTOP_INSTALL_ROOT, 'current.json'), 'utf8'));
    assert.match(state.current, /^\d+\.\d+\.\d+-[a-f0-9]{16}$/u);
    const installed = join(env.ECHA_DESKTOP_INSTALL_ROOT, 'versions', state.current);
    const installedVerification = await verifyRelease(installed);
    assert.equal(installedVerification.manifestSha256, verified.manifestSha256);
    desktopExecutable = join(installed, 'echa-desktop.exe');
    manager = join(installed, 'manage.ps1');
    assert.ok(verified.manifestSha256, 'Release inventory was not verified');
  }
  const tokenSetup = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-File', manager,
    '-Action', 'ShowToken', '-InstallRoot', env.ECHA_DESKTOP_INSTALL_ROOT, '-DataRoot', data], { env, encoding: 'utf8', windowsHide: true });
  assert.ok(tokenSetup.status === 0 && /^[A-F0-9]{64}$/u.test(tokenSetup.stdout?.trim() ?? ''), 'Fixture token setup failed');
  if (!release) await copyFile(exe, desktopExecutable);
  // This test-only launcher never uses or modifies the managed installation.
  if (!release) await writeFile(join(launcher, 'manage.ps1'), `
param([string]$Action,[string]$Port,[string]$InstallRoot,[string]$DataRoot)
$ErrorActionPreference = 'Stop'
if ($Action -ne 'Start' -or -not $DataRoot.StartsWith($env:ECHA_DESKTOP_DATA_ROOT)) { throw 'INVALID_FIXTURE' }
# Decrypt only this fixture's user-scoped DPAPI token without writing it
# to the launcher's output stream.
$secure = ConvertTo-SecureString ([IO.File]::ReadAllText((Join-Path $DataRoot 'api-token.dpapi')).Trim())
$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { $env:ECHA_API_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
if (-not $env:ECHA_API_TOKEN) { throw 'FIXTURE_TOKEN_UNAVAILABLE' }
$env:ECHA_PORT = $Port
$env:ECHA_DB_PATH = Join-Path $DataRoot 'echa.db'
$env:ECHA_WORKSPACE_ROOT = Join-Path $DataRoot 'workspaces'
[IO.Directory]::CreateDirectory($env:ECHA_WORKSPACE_ROOT) | Out-Null
Push-Location $env:ECHA_SMOKE_ROOT
try {
  # Exercise the exact production process supervisor with this isolated
  # application, without installing or changing any release inventory.
  $manager = Join-Path $env:ECHA_SMOKE_ROOT 'packaging/manage.ps1'
  $tokens = $null; $errors = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseFile($manager, [ref]$tokens, [ref]$errors)
  if ($errors.Count) { throw 'FIXTURE_MANAGER_PARSE_FAILED' }
  $function = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Invoke-ManagedNode' }, $true)
  if (-not $function) { throw 'FIXTURE_MANAGER_FUNCTION_MISSING' }
  . ([scriptblock]::Create($function.Extent.Text))
  $env:ECHA_DESKTOP_CONTROL = '1'
  try {
    Invoke-ManagedNode $env:ECHA_SMOKE_NODE @((Join-Path $env:ECHA_SMOKE_ROOT 'dist/main.js')) $env:ECHA_SMOKE_ROOT -DesktopControl
    [IO.File]::WriteAllText((Join-Path $DataRoot 'desktop-shutdown.ok'), 'graceful')
  } catch {
    [IO.File]::WriteAllText((Join-Path $DataRoot 'desktop-shutdown.failed'), ($_.Exception.GetType().FullName + ':' + $_.InvocationInfo.ScriptLineNumber))
    throw
  }
} finally { Pop-Location }
`, { flag: 'wx' });
  child = spawn(desktopExecutable, ['--view', 'developer'], {
    cwd: release ? resolve(desktopExecutable, '..') : launcher, env, windowsHide: false, stdio: 'ignore'
  });
  let spawnError;
  child.once('error', error => { spawnError = error; });
  closed = new Promise(ok => child.once('close', ok));
  const identity = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command',
    '$p = [Diagnostics.Process]::GetProcessById([int]$env:ECHA_SMOKE_PID); [Console]::Write($p.StartTime.ToUniversalTime().Ticks)'],
    { env: { ...env, ECHA_SMOKE_PID: String(child.pid) }, encoding: 'utf8', windowsHide: true });
  assert.ok(identity.status === 0 && /^\d+$/u.test(identity.stdout.trim()), 'Owned desktop identity unavailable');
  startTicks = identity.stdout.trim();
  let target;
  const deadline = Date.now() + (release ? 900_000 : 180_000);
  while (Date.now() < deadline) {
    if (spawnError || child.exitCode !== null) throw new Error('DESKTOP_EXITED_BEFORE_READY');
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000), redirect: 'error' });
      const targets = await response.json();
      const stage = targets.find(item => /^http:\/\/tauri\.localhost\/error\.html\?stage=[a-z]+$/u.test(item.url))?.url.match(/stage=([a-z]+)/u)?.[1];
      if (stage) throw new Error(`DESKTOP_STARTUP_${stage.toUpperCase()}`);
      target = targets.find(item => item.type === 'page' && /^http:\/\/127\.0\.0\.1:\d+\/\?view=developer$/u.test(item.url));
      if (target) break;
    } catch (error) { if (error instanceof Error && error.message.startsWith('DESKTOP_STARTUP_')) throw error; }
    await delay(500);
  }
  assert.ok(target, 'Desktop did not navigate to the requested local view');
  const ws = new URL(target.webSocketDebuggerUrl);
  assert.equal(ws.hostname, '127.0.0.1'); assert.equal(ws.port, String(port)); assert.equal(ws.protocol, 'ws:');
  socket = new WebSocket(ws);
  await new Promise((ok, fail) => { socket.addEventListener('open', ok, { once: true }); socket.addEventListener('error', fail, { once: true }); });
  let next = 0; const pending = new Map();
  socket.addEventListener('message', event => {
    const msg = JSON.parse(String(event.data)); const request = pending.get(msg.id);
    if (!request) return;
    pending.delete(msg.id); clearTimeout(request.timer);
    if (msg.error) request.fail(new Error('DESKTOP_CDP_ERROR')); else request.ok(msg.result);
  });
  const send = (method, params) => new Promise((ok, fail) => {
    const id = ++next;
    const timer = setTimeout(() => { pending.delete(id); fail(new Error('DESKTOP_CDP_TIMEOUT')); }, 10000);
    pending.set(id, { ok, fail, timer }); socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.value;
  for (let i = 0; i < 100 && !await evaluate("!!document.querySelector('#api-token')"); i++) await delay(200);
  assert.equal(await evaluate("!!document.querySelector('#api-token')"), true, 'Authentication remains required');
  // The generated fixture token stays in process memory and CDP input only.
  const tokenResult = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-File', manager,
    '-Action', 'ShowToken', '-InstallRoot', env.ECHA_DESKTOP_INSTALL_ROOT, '-DataRoot', data], { env, encoding: 'utf8', windowsHide: true });
  const token = tokenResult.stdout?.trim();
  assert.ok(tokenResult.status === 0 && /^[A-F0-9]{64}$/u.test(token ?? ''), 'Fixture token unavailable');
  await evaluate("document.querySelector('#api-token').focus()");
  await send('Input.insertText', { text: token });
  await evaluate("document.querySelector('.unlock-card button').click()");
  for (let i = 0; i < 150 && !await evaluate("document.querySelector('.app-shell')?.dataset.primaryView === 'developer'"); i++) await delay(200);
  assert.equal(await evaluate("document.querySelector('.app-shell')?.dataset.primaryView === 'developer'"), true, 'Developer view after unlock');
  completed = true;
} finally {
  socket?.close();
  if (child && child.exitCode === null && child.pid && startTicks) {
    // Ask only the owned desktop window to close, allowing its normal runtime
    // shutdown to terminate the managed child process tree.
    spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command',
      '$p = [Diagnostics.Process]::GetProcessById([int]$env:ECHA_SMOKE_PID); if ($p.StartTime.ToUniversalTime().Ticks -eq [long]$env:ECHA_SMOKE_TICKS) { $null = $p.CloseMainWindow() }'],
      { env: { ...env, ECHA_SMOKE_PID: String(child.pid), ECHA_SMOKE_TICKS: startTicks }, windowsHide: true, timeout: 10000 });
    await Promise.race([closed, delay(10000)]);
    if (child.exitCode === null && child.signalCode === null) {
      forcedClose = true;
      // Recheck the creation time and exact fixture executable immediately
      // before terminating the owned process tree.
      spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', `
        $p = [Diagnostics.Process]::GetProcessById([int]$env:ECHA_SMOKE_PID)
        if ($p.StartTime.ToUniversalTime().Ticks -eq [long]$env:ECHA_SMOKE_TICKS -and
            [string]::Equals($p.MainModule.FileName,$env:ECHA_SMOKE_EXE,[StringComparison]::OrdinalIgnoreCase)) {
          & (Join-Path $env:SystemRoot 'System32\\taskkill.exe') /PID $p.Id /T /F | Out-Null
        }
      `], { env: { ...env, ECHA_SMOKE_PID: String(child.pid), ECHA_SMOKE_TICKS: startTicks,
        ECHA_SMOKE_EXE: desktopExecutable }, windowsHide: true, timeout: 15000 });
    }
  }
  if (closed) await Promise.race([closed, delay(10000)]);
  if (completed && !release) {
    const outcome = await readFile(join(data, 'desktop-shutdown.ok'), 'utf8').catch(async () =>
      'failed:' + await readFile(join(data, 'desktop-shutdown.failed'), 'utf8').catch(() => 'no-marker'));
    assert.equal(outcome, 'graceful', 'Managed Node must exit gracefully');
  }
  if (completed && release) {
    assert.equal(forcedClose, false, 'Installed desktop must close without forced test cleanup');
    assert.equal(child?.exitCode, 0, 'Installed desktop must exit normally');
    for (const suffix of ['-wal', '-shm']) {
      await assert.rejects(access(join(data, 'echa.db' + suffix)), { code: 'ENOENT' },
        'Managed SQLite must release its WAL files on shutdown');
    }
    const database = new DatabaseSync(join(data, 'echa.db'), { readOnly: true });
    try {
      assert.equal(database.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
      assert.ok(database.prepare('SELECT count(*) AS count FROM projects').get().count >= 0);
    } finally { database.close(); }
  }
  if (completed) console.log(JSON.stringify({ passed: true, nativeDesktop: true, webview2: true, requestedView: 'developer', authenticationRequired: true, isolatedData: true, launcher: release ? 'installed' : 'fixture', gracefulShutdown: release ? 'desktop-exit-and-sqlite-verified' : 'verified', ...(release ? { release } : {}) }));
  if (completed && (!child || child.exitCode !== null || child.signalCode !== null)) {
    const actual = await realpath(temporary);
    assert.equal(dirname(actual), await realpath(tmpdir()));
    assert.match(basename(actual), /^echa-desktop-smoke-[a-zA-Z0-9]+$/u);
    await rm(actual, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  } else console.error('Isolated desktop smoke directory retained:', temporary);
}
