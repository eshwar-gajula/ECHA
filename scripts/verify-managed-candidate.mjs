import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertExternalReport, releaseCandidatePolicy, verifyReleaseCandidate } from './verify-release-candidate.mjs';

const smokeScript = fileURLToPath(new URL('./smoke-managed-release.mjs', import.meta.url));

function runManagedSmoke(directory) {
  if (process.platform !== 'win32') throw new Error('RELEASE_MANAGED_SMOKE_REQUIRES_WINDOWS');
  return new Promise((resolveExit, reject) => {
    // The smoke may print paths or launcher diagnostics. Never copy its output
    // into release evidence, which is intended to contain public metadata only.
    const child = spawn(process.execPath, [smokeScript, resolve(directory)], { windowsHide: true, stdio: 'ignore' });
    const timeout = setTimeout(() => { child.kill(); reject(new Error('RELEASE_MANAGED_SMOKE_TIMEOUT')); }, 30 * 60_000);
    child.once('error', () => { clearTimeout(timeout); reject(new Error('RELEASE_MANAGED_SMOKE_FAILED')); });
    child.once('close', code => { clearTimeout(timeout); if (code === 0) resolveExit(); else reject(new Error('RELEASE_MANAGED_SMOKE_FAILED')); });
  });
}

/** The installer is executed only after the externally pinned, signed candidate
 * passes verification. Recheck the same identity after the lifecycle test.
 * The caller must keep the package in a protected location during execution. */
export async function verifyManagedCandidate(directory, input, operations = {}) {
  const policy = releaseCandidatePolicy(input);
  const verify = operations.verify ?? verifyReleaseCandidate;
  const smoke = operations.smoke ?? runManagedSmoke;
  const before = await verify(directory, policy);
  if (!before.candidateVerified || before.manifestSha256 !== policy.manifestSha256) throw new Error('RELEASE_CANDIDATE_VERIFICATION_FAILED');
  await smoke(directory);
  const after = await verify(directory, policy);
  if (!after.candidateVerified || after.manifestSha256 !== before.manifestSha256 ||
      after.source?.commit !== before.source?.commit || after.source?.tree !== before.source?.tree)
    throw new Error('RELEASE_CANDIDATE_CHANGED');
  return { format: 1, product: 'ECHA', version: after.version, checkedAt: new Date().toISOString(),
    manifestSha256: policy.manifestSha256, source: after.source, signing: after.signing,
    managedLifecycle: { outcome: 'passed', environment: 'current-windows-host' }, releaseReady: false,
    remainingGates: ['Independent clean-machine installation', 'Full DELIVERABLE.md acceptance',
      'External providers and hardware', 'Target-hardware performance and accessibility acceptance'] };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [directory, output, manifestSha256, commit, tree, publisherSha256, nodePublisherSha256, ...extra] = process.argv.slice(2);
  if (!directory || !output || !manifestSha256 || !commit || !tree || !publisherSha256 || !nodePublisherSha256 || extra.length) {
    console.error('Usage: node scripts/verify-managed-candidate.mjs <package> <new-report> <manifest-sha256> <commit> <tree> <publisher-sha256> <node-publisher-sha256>');
    process.exitCode = 2;
  } else {
    try {
      const outputPath = await assertExternalReport(directory, output);
      const report = await verifyManagedCandidate(directory, { manifestSha256, commit, tree, publisherSha256, nodePublisherSha256 });
      await writeFile(outputPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
      console.log('Signed candidate and local managed lifecycle verified. Full product acceptance remains open.');
    } catch (error) {
      const code = error instanceof Error && /^RELEASE_[A-Z_]+$/u.test(error.message) ? error.message : 'RELEASE_MANAGED_CANDIDATE_FAILED';
      console.error(code); process.exitCode = 1;
    }
  }
}
