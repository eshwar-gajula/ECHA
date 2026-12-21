import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { join } from 'node:path';
import { test } from 'node:test';

test('Windows launcher respects explicit provider credentials and restores the caller environment', { skip: process.platform !== 'win32' }, () => {
  const keys = ['ECHA_OMNIROUTE_KEY', 'ECHA_FREELLMAPI_KEY', 'ECHA_MCP_BEARER_TOKEN', 'ECHA_GITHUB_TOKEN',
    'ECHA_GOOGLE_OAUTH_REFRESH_TOKEN', 'ECHA_API_TOKEN', 'ECHA_OLLAMA_URL', 'ECHA_OMNIROUTE_URL', 'ECHA_FREELLMAPI_URL'];
  const values = Object.fromEntries(keys.map(key => [key, randomUUID()]));
  const command = `
    $ErrorActionPreference = 'Stop'
    $names = @(${keys.map(key => `'${key}'`).join(',')})
    $before = @{}; foreach ($name in $names) { $before[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
    function pnpm {
      foreach ($name in $names) { if ([Environment]::GetEnvironmentVariable($name, 'Process') -ne $before[$name]) { throw 'LAUNCH_ENV_CHANGED' } }
      $global:LASTEXITCODE = 0
    }
    & '${resolve('scripts/start-local.ps1').replaceAll("'", "''")}' -Mode start
    if ($LASTEXITCODE -ne 0) { throw 'LAUNCH_FAILED' }
    foreach ($name in $names) { if ([Environment]::GetEnvironmentVariable($name, 'Process') -ne $before[$name]) { throw 'CALLER_ENV_CHANGED' } }
  `;
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    env: { ...process.env, ...values }, encoding: 'utf8', timeout: 15_000, windowsHide: true
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.status === 0 ? undefined : 'Launcher environment check failed');
});

test('Windows launcher reads project DPAPI credentials only when no explicit value exists', { skip: process.platform !== 'win32' }, () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-launcher-dpapi-'));
  const saved = randomUUID(), explicit = randomUUID(), api = randomUUID();
  try {
    mkdirSync(join(root, 'scripts')); mkdirSync(join(root, '.data'));
    copyFileSync(resolve('scripts/start-local.ps1'), join(root, 'scripts/start-local.ps1'));
    const command = `
      $ErrorActionPreference = 'Stop'
      foreach ($entry in @(@('freellmapi.key.dpapi', $env:TEST_SAVED), @('omniroute.key.dpapi', $env:TEST_SAVED), @('api-token.key.dpapi', $env:TEST_API))) {
        $secure = ConvertTo-SecureString -String $entry[1] -AsPlainText -Force
        [IO.File]::WriteAllText((Join-Path (Join-Path $env:TEST_ROOT '.data') $entry[0]), (ConvertFrom-SecureString $secure))
      }
      $env:ECHA_OMNIROUTE_KEY = $env:TEST_EXPLICIT
      $env:ECHA_FREELLMAPI_KEY = $null; $env:ECHA_API_TOKEN = $null
      function pnpm {
        if ($env:ECHA_OMNIROUTE_KEY -ne $env:TEST_EXPLICIT -or $env:ECHA_FREELLMAPI_KEY -ne $env:TEST_SAVED -or $env:ECHA_API_TOKEN -ne $env:TEST_API) { throw 'LAUNCH_ENV_INVALID' }
        $global:LASTEXITCODE = 0
      }
      & (Join-Path $env:TEST_ROOT 'scripts/start-local.ps1') -Mode start
      if ($LASTEXITCODE -ne 0 -or $env:ECHA_OMNIROUTE_KEY -ne $env:TEST_EXPLICIT -or $env:ECHA_FREELLMAPI_KEY -or $env:ECHA_API_TOKEN) { throw 'RESTORE_FAILED' }
    `;
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
      env: { ...process.env, PSModulePath: join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'Modules'),
        TEST_ROOT: root, TEST_SAVED: saved, TEST_EXPLICIT: explicit, TEST_API: api },
      encoding: 'utf8', timeout: 15_000, windowsHide: true
    });
    assert.equal(result.error, undefined);
    const diagnostic = result.stderr.replaceAll(saved, '[redacted]').replaceAll(explicit, '[redacted]').replaceAll(api, '[redacted]');
    assert.equal(result.status, 0, result.status === 0 ? undefined : `DPAPI launcher check failed: ${diagnostic.slice(0, 1200)}`);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
