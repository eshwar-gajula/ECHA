import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

const { releaseSigningPolicy, verifyReleaseAuthenticode } = await import('../scripts/release-authenticode.mjs');
const { releasePeFiles } = await import('../scripts/release-pe-audit.mjs');

test('signing requires both canonical certificate pins and explicitly labels development', () => {
  assert.deepEqual(releaseSigningPolicy(), { state: 'unsigned-development-unverified' });
  assert.deepEqual(verifyReleaseAuthenticode('.', releaseSigningPolicy()), { state: 'unsigned-development-unverified' });
  const pin = 'a'.repeat(64);
  for (const pins of [[pin, undefined], [undefined, pin], [pin.toUpperCase(), pin], [pin + '\n', pin], ['', '']])
    assert.throws(() => releaseSigningPolicy(...pins), /RELEASE_SIGNING_POLICY_INVALID/u);
  assert.equal(releaseSigningPolicy(pin, pin).state, 'required');
});

test('Windows verifies trusted signed PE files and rejects mismatched pins and unsigned files', { skip: process.platform !== 'win32' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-authenticode-'));
  const shell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const signed = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  try {
    // Derive the pin from a Windows-trusted system binary without changing trust.
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'psmodulepath'));
    const result = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command',
      `$s=Get-AuthenticodeSignature -LiteralPath $env:ECHA_SIGN_TEST_FILE; if ($s.Status -ne 'Valid' -or !$s.SignerCertificate) { exit 2 }; [Convert]::ToBase64String($s.SignerCertificate.RawData)`],
    { env: { ...env, ECHA_SIGN_TEST_FILE: signed }, encoding: 'utf8', timeout: 30000, windowsHide: true });
    assert.equal(result.status, 0, 'Windows system binary must have a valid trusted signature');
    const pin = createHash('sha256').update(Buffer.from(result.stdout.trim(), 'base64')).digest('hex');
    for (const [name] of releasePeFiles) {
      const destination = join(root, name);
      await mkdir(dirname(destination), { recursive: true });
      await copyFile(signed, destination);
    }
    assert.equal(verifyReleaseAuthenticode(root, releaseSigningPolicy(pin, pin)).state, 'verified');
    assert.throws(() => verifyReleaseAuthenticode(root, releaseSigningPolicy('0'.repeat(64), pin)), /RELEASE_AUTHENTICODE_VERIFICATION_FAILED/u);
    assert.throws(() => verifyReleaseAuthenticode(root, releaseSigningPolicy(pin, '0'.repeat(64))), /RELEASE_AUTHENTICODE_VERIFICATION_FAILED/u);
    // A signed DLL exercises the native-addon path with Windows catalog trust.
    const dll = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/kernel32.dll');
    const dllCheck = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command',
      `$s=Get-AuthenticodeSignature -LiteralPath $env:ECHA_SIGN_TEST_FILE; if ($s.Status -ne 'Valid' -or !$s.SignerCertificate) { exit 2 }; [Convert]::ToBase64String($s.SignerCertificate.RawData)`],
    { env: { ...env, ECHA_SIGN_TEST_FILE: dll }, encoding: 'utf8', timeout: 30000, windowsHide: true });
    assert.equal(dllCheck.status, 0);
    const dllPin = createHash('sha256').update(Buffer.from(dllCheck.stdout.trim(), 'base64')).digest('hex');
    // The ECHA files must share one publisher. Use the DLL for all four ECHA paths.
    for (const [name] of releasePeFiles) if (name !== 'runtime/node.exe') await copyFile(dll, join(root, name));
    assert.equal(verifyReleaseAuthenticode(root, releaseSigningPolicy(dllPin, pin)).state, 'verified');
    await writeFile(join(root, 'echa-desktop.exe'), 'unsigned fixture');
    assert.throws(() => verifyReleaseAuthenticode(root, releaseSigningPolicy(dllPin, pin)), /RELEASE_AUTHENTICODE_VERIFICATION_FAILED/u);
    assert.ok((await readFile(resolve('packaging/ReleaseAuthenticode.ps1'), 'utf8')).includes('Get-AuthenticodeSignature'));
  } finally { await rm(root, { recursive: true, force: true }); }
});
