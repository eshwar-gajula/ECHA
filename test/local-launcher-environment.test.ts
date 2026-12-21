import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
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
