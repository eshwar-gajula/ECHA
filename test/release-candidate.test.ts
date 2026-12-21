import assert from 'node:assert/strict';
import { mkdtemp, mkdir, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { assessReleaseCandidate, assertExternalReport, releaseCandidatePolicy, verifyReleaseCandidate } from '../scripts/verify-release-candidate.mjs';

const policy = { manifestSha256: 'a'.repeat(64), commit: 'b'.repeat(40), tree: 'c'.repeat(40),
  publisherSha256: 'd'.repeat(64), nodePublisherSha256: 'e'.repeat(64) };
const report = { product: 'ECHA', version: '1.0.0', checkedAt: '2026-12-20T00:00:00Z',
  manifestIdentity: 'pinned', manifestSha256: policy.manifestSha256, verified: { inventory: true, files: 12 },
  source: { state: 'clean', commit: policy.commit, tree: policy.tree },
  signing: { state: 'verified', publisherSha256: policy.publisherSha256, nodePublisherSha256: policy.nodePublisherSha256 } };

test('release candidate requires independent source, manifest and both publisher pins', async () => {
  assert.deepEqual(releaseCandidatePolicy(policy), policy);
  for (const field of Object.keys(policy)) {
    const invalid = { ...policy, [field]: '' };
    assert.throws(() => releaseCandidatePolicy(invalid));
  }
  assert.throws(() => releaseCandidatePolicy({ ...policy, tree: 'c'.repeat(64) }));
  await assert.rejects(verifyReleaseCandidate('unused', {}));
  const result = assessReleaseCandidate(report, policy);
  assert.equal(result.candidateVerified, true);
  assert.equal(result.releaseReady, false);
});

test('release candidate rejects unsigned, dirty, substituted and unpinned reports', () => {
  for (const changed of [
    { ...report, manifestIdentity: 'unverified' }, { ...report, manifestSha256: '0'.repeat(64) },
    { ...report, verified: { inventory: false, files: 12 } },
    { ...report, source: { ...report.source, state: 'dirty' } },
    { ...report, source: { ...report.source, tree: '0'.repeat(40) } },
    { ...report, signing: { state: 'unsigned-development-unverified' } },
    { ...report, signing: { ...report.signing, nodePublisherSha256: '0'.repeat(64) } }
  ]) assert.throws(() => assessReleaseCandidate(changed, policy));
});

test('candidate reports cannot be placed in the package through a directory alias', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'echa-candidate-'));
  try {
    const packageDir = join(temp, 'package');
    await mkdir(packageDir); await mkdir(join(packageDir, 'nested'));
    await assert.rejects(assertExternalReport(packageDir, join(packageDir, 'report.json')), /REPORT_INSIDE_PACKAGE/u);
    await assert.rejects(assertExternalReport(packageDir, join(packageDir, 'nested', 'report.json')), /REPORT_INSIDE_PACKAGE/u);
    assert.equal(await assertExternalReport(packageDir, join(temp, 'report.json')), join(await realpath(temp), 'report.json'));
    const alias = join(temp, 'alias');
    try { await symlink(packageDir, alias, 'junction'); }
    catch (error) {
      if (error instanceof Error && 'code' in error && ['EPERM', 'EACCES', 'ENOTSUP'].includes(String(error.code))) {
        t.diagnostic('Directory junction unavailable on this host'); return;
      }
      throw error;
    }
    await assert.rejects(assertExternalReport(packageDir, join(alias, 'report.json')), /REPORT_INSIDE_PACKAGE/u);
  } finally { await rm(temp, { recursive: true, force: true }); }
});
