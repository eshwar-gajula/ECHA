import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

test('Windows installer reads bounded manifests using a protected file handle', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'echa-installer-manifest-'));
  try {
    await writeFile(join(directory, 'valid.json'), '{"format":5}');
    await writeFile(join(directory, 'empty.json'), '');
    await writeFile(join(directory, 'large.json'), Buffer.alloc(20_000_001));
    const command = `
      $ErrorActionPreference='Stop'
      Add-Type -Path $env:ECHA_TEST_HELPER
      $root=$env:ECHA_TEST_MANIFEST
      $bytes=[EchaReleaseFiles]::ReadManifest((Join-Path $root 'valid.json'))
      if ([Text.Encoding]::UTF8.GetString($bytes) -cne '{"format":5}') { throw 'READ_MISMATCH' }
      foreach ($name in @('empty.json','large.json','missing.json','.')) {
        $rejected=$false
        try { $null=[EchaReleaseFiles]::ReadManifest((Join-Path $root $name)) }
        catch { if ($_.Exception.ToString() -match 'RELEASE_MANIFEST_INVALID') { $rejected=$true } else { throw } }
        if (-not $rejected) { throw 'EXPECTED_REJECTION' }
      }
      $writer=[IO.File]::Open((Join-Path $root 'valid.json'),[IO.FileMode]::Open,[IO.FileAccess]::Write,[IO.FileShare]::ReadWrite)
      try {
        $rejected=$false
        try { $null=[EchaReleaseFiles]::ReadManifest((Join-Path $root 'valid.json')) }
        catch { if ($_.Exception.ToString() -match 'RELEASE_MANIFEST_INVALID') { $rejected=$true } else { throw } }
        if (-not $rejected) { throw 'WRITER_NOT_EXCLUDED' }
      } finally { $writer.Dispose() }
    `;
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'psmodulepath'));
    const result = spawnSync(process.env.ECHA_TEST_POWERSHELL ?? 'pwsh', ['-NoProfile', '-NonInteractive', '-Command', command],
      { env: { ...env, ECHA_TEST_HELPER: resolve('packaging/ReleaseFiles.cs'), ECHA_TEST_MANIFEST: directory },
        encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
