import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

test('Windows release hashes use protected file handles and exclude concurrent writers', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'echa-installer-hash-'));
  try {
    const content = 'Release inventory fixture';
    await writeFile(join(directory, 'file.txt'), content);
    await writeFile(join(directory, 'empty.txt'), '');
    const command = `
      $ErrorActionPreference='Stop'; Add-Type -Path $env:ECHA_TEST_HELPER;
      $path=Join-Path $env:ECHA_TEST_DIR 'file.txt';
      if ([EchaReleaseFiles]::Hash($path) -cne $env:ECHA_TEST_DIGEST) { throw 'HASH_MISMATCH' }
      if ([EchaReleaseFiles]::Hash((Join-Path $env:ECHA_TEST_DIR 'empty.txt')) -cne $env:ECHA_TEST_EMPTY) { throw 'EMPTY_HASH_MISMATCH' }
      $writer=[IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Write,[IO.FileShare]::ReadWrite);
      try {
        $rejected=$false; try { $null=[EchaReleaseFiles]::Hash($path) }
        catch { if ($_.Exception.ToString() -match 'RELEASE_MANIFEST_INVALID') { $rejected=$true } else { throw } }
        if (-not $rejected) { throw 'WRITER_NOT_EXCLUDED' }
      } finally { $writer.Dispose() }
      $rejected=$false; try { $null=[EchaReleaseFiles]::Hash($env:ECHA_TEST_DIR) }
      catch { if ($_.Exception.ToString() -match 'RELEASE_MANIFEST_INVALID') { $rejected=$true } else { throw } }
      if (-not $rejected) { throw 'DIRECTORY_ACCEPTED' }
    `;
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'psmodulepath'));
    const digest = (value: string) => createHash('sha256').update(value).digest('hex');
    const result = spawnSync(process.env.ECHA_TEST_POWERSHELL ?? 'pwsh', ['-NoProfile', '-NonInteractive', '-Command', command], {
      env: { ...env, ECHA_TEST_HELPER: resolve('packaging/ReleaseFiles.cs'), ECHA_TEST_DIR: directory,
        ECHA_TEST_DIGEST: digest(content), ECHA_TEST_EMPTY: digest('') }, encoding: 'utf8', windowsHide: true, timeout: 30000
    });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
