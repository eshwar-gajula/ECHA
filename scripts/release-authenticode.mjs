import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function releaseSigningPolicy(publisherSha256, nodePublisherSha256) {
  if (publisherSha256 === undefined && nodePublisherSha256 === undefined) return { state: 'unsigned-development-unverified' };
  if (![publisherSha256, nodePublisherSha256].every(pin => typeof pin === 'string' && /^[a-f0-9]{64}$/u.test(pin)))
    throw new Error('RELEASE_SIGNING_POLICY_INVALID');
  return { state: 'required', publisherSha256, nodePublisherSha256 };
}

export function verifyReleaseAuthenticode(directory, policy) {
  if (policy.state !== 'required') return { state: 'unsigned-development-unverified' };
  if (process.platform !== 'win32') throw new Error('RELEASE_SIGNING_REQUIRES_WINDOWS');
  // Use the verifier's trusted checkout helper, never code from the package being audited.
  const helper = fileURLToPath(new URL('../packaging/ReleaseAuthenticode.ps1', import.meta.url));
  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  // PowerShell 7 can inject module paths incompatible with Windows PowerShell 5.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'psmodulepath'));
  const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-File', helper, '-Directory', directory,
    '-PublisherSha256', policy.publisherSha256, '-NodePublisherSha256', policy.nodePublisherSha256],
  { windowsHide: true, timeout: 120000, stdio: 'ignore', env });
  if (result.error || result.status !== 0) throw new Error('RELEASE_AUTHENTICODE_VERIFICATION_FAILED');
  return { state: 'verified', publisherSha256: policy.publisherSha256, nodePublisherSha256: policy.nodePublisherSha256 };
}
