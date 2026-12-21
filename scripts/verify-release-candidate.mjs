import { realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyRelease } from './verify-release.mjs';
import { releaseSigningPolicy } from './release-authenticode.mjs';

/** All pins must come from an independently trusted release channel. */
export function releaseCandidatePolicy(input) {
  const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
  const git = value => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value);
  if (!input || !sha(input.manifestSha256) || !git(input.commit) || !git(input.tree) ||
      input.commit.length !== input.tree.length) throw new Error('RELEASE_CANDIDATE_POLICY_INVALID');
  const signing = releaseSigningPolicy(input.publisherSha256, input.nodePublisherSha256);
  if (signing.state !== 'required') throw new Error('RELEASE_CANDIDATE_POLICY_INVALID');
  return { manifestSha256: input.manifestSha256, commit: input.commit, tree: input.tree,
    publisherSha256: signing.publisherSha256, nodePublisherSha256: signing.nodePublisherSha256 };
}

/** A passing candidate check proves only the supplied package identity, source
 * declaration and Windows signature checks. Full product acceptance is separate. */
export function assessReleaseCandidate(report, input) {
  const policy = releaseCandidatePolicy(input);
  if (!report || report.product !== 'ECHA' || report.verified?.inventory !== true ||
      report.manifestIdentity !== 'pinned' || report.manifestSha256 !== policy.manifestSha256)
    throw new Error('RELEASE_CANDIDATE_MANIFEST_UNVERIFIED');
  if (report.source?.state !== 'clean' || report.source.commit !== policy.commit || report.source.tree !== policy.tree)
    throw new Error('RELEASE_CANDIDATE_SOURCE_MISMATCH');
  if (report.signing?.state !== 'verified' || report.signing.publisherSha256 !== policy.publisherSha256 ||
      report.signing.nodePublisherSha256 !== policy.nodePublisherSha256) throw new Error('RELEASE_CANDIDATE_SIGNING_UNVERIFIED');
  return { format: 1, product: 'ECHA', version: report.version, checkedAt: report.checkedAt,
    candidateVerified: true, manifestSha256: policy.manifestSha256, source: report.source, signing: report.signing,
    inventoryFiles: report.verified.files, releaseReady: false,
    remainingGates: ['Independent clean-machine installation', 'Full DELIVERABLE.md acceptance',
      'External providers and hardware', 'Target-hardware performance and accessibility acceptance'] };
}

export async function verifyReleaseCandidate(directory, input) {
  const policy = releaseCandidatePolicy(input);
  const report = await verifyRelease(directory, { manifestSha256: policy.manifestSha256,
    publisherSha256: policy.publisherSha256, nodePublisherSha256: policy.nodePublisherSha256 });
  return assessReleaseCandidate(report, policy);
}

/** Reports must be written outside the verified package. Resolve the existing
 * parent first so a directory junction cannot redirect the report into it. */
export async function assertExternalReport(directory, output) {
  const root = await realpath(resolve(directory));
  const parent = await realpath(dirname(resolve(output)));
  const rel = relative(root, parent);
  if (!rel || (!rel.startsWith('..' + (process.platform === 'win32' ? '\\' : '/')) && rel !== '..' && !isAbsolute(rel)))
    throw new Error('RELEASE_CANDIDATE_REPORT_INSIDE_PACKAGE');
  return resolve(parent, resolve(output).split(/[\\/]/u).at(-1));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [directory, output, manifestSha256, commit, tree, publisherSha256, nodePublisherSha256, ...extra] = process.argv.slice(2);
  if (!directory || !output || !manifestSha256 || !commit || !tree || !publisherSha256 || !nodePublisherSha256 || extra.length) {
    console.error('Usage: node scripts/verify-release-candidate.mjs <package> <new-report> <manifest-sha256> <commit> <tree> <publisher-sha256> <node-publisher-sha256>');
    process.exitCode = 2;
  } else {
    try {
      const reportPath = await assertExternalReport(directory, output);
      const report = await verifyReleaseCandidate(directory, { manifestSha256, commit, tree, publisherSha256, nodePublisherSha256 });
      await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
      console.log('Signed release candidate verified. Full product acceptance remains open.');
    } catch (error) {
      const code = error instanceof Error && /^RELEASE_[A-Z_]+$/u.test(error.message) ? error.message : 'RELEASE_CANDIDATE_VERIFICATION_FAILED';
      console.error(code); process.exitCode = 1;
    }
  }
}
