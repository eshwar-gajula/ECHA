import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { loadNativeWorkspaceAddon, NativeWorkspaceUnavailableError, type NativeWorkspaceAddon, type NativeWorkspaceRoot } from './native-workspace.js';
import type { WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import type { SecurityReviewFinding } from './secure-code-review.js';
import type { ModuleReviewFinding } from './independent-module-review.js';
import type { WorkspaceEvidence } from './workspace-evidence.js';
import { captureWorkspaceSnapshot } from './workspace-snapshot.js';
import type { WorkspaceReadClaim } from './task-contracts.js';
import { workspaceClaimsDigest, workspaceIdentityDigest } from './workspace-claim-digest.js';
import { assertWorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { sep } from 'node:path';
import { validateWorkspaceBrowserPath } from './workspace-browser.js';
import { containsLikelySecretContent } from './workspace-policy.js';

export type IndependentWorkspaceReview = {
  sourceFingerprint: string; testSnapshotFingerprint: string; reviewFingerprint: string;
  filesReviewed: number; filesAvailable: number; truncated: boolean;
  findings: Array<SecurityReviewFinding | ModuleReviewFinding>;
  evidence: Array<{ id: string; kind: WorkspaceEvidence['kind']; success: boolean; complete: boolean; current: boolean }>;
  limitation: string;
  coveredClaimsMatch?: boolean;
};

type ReviewScope = { projectId: string; taskId: string };
type ReviewProvenance = ReviewScope & { identitySha256: string; claimsSha256: string; sourceFingerprint: string; testSnapshotFingerprint: string; reviewFingerprint: string };
const provenance = new WeakMap<IndependentWorkspaceReview, ReviewProvenance>();

/** Read-only proof of origin. A copied or modified review cannot issue an attestation. */
export function verifiedReviewProvenance(review: IndependentWorkspaceReview, scope: ReviewScope, claims: readonly WorkspaceReadClaim[]): string | undefined {
  const proof = provenance.get(review);
  return proof && proof.projectId === scope.projectId && proof.taskId === scope.taskId &&
    proof.claimsSha256 === workspaceClaimsDigest(claims) && proof.sourceFingerprint === review.sourceFingerprint &&
    proof.testSnapshotFingerprint === review.testSnapshotFingerprint && proof.reviewFingerprint === review.reviewFingerprint &&
    review.coveredClaimsMatch === true ? proof.identitySha256 : undefined;
}

let activeReviews = 0;

/** Claims may refer to documentation or other text outside the compiler snapshots.
 * Read those files through the retained native capability and never infer a match
 * from their absence in the source tree. */
async function matchesUncapturedClaims(claims: readonly WorkspaceReadClaim[], files: Record<string, string>,
  identity: WorkspaceDirectoryIdentity, capability: NativeWorkspaceRoot, addon: NativeWorkspaceAddon, signal: AbortSignal): Promise<boolean> {
  if (claims.length > 20) return false;
  const seen = new Set<string>();
  for (const claim of claims) {
    signal.throwIfAborted();
    if (!claim || claim.kind !== 'workspace.readText' || typeof claim.path !== 'string' ||
        typeof claim.sha256 !== 'string' || !/^[a-f0-9]{64}$/iu.test(claim.sha256)) return false;
    const path = claim.path.replaceAll('\\', '/');
    if (seen.has(path)) return false;
    seen.add(path);
    if (Object.hasOwn(files, path)) {
      if (createHash('sha256').update(files[path]!, 'utf8').digest('hex') !== claim.sha256.toLowerCase()) return false;
      continue;
    }
    try {
      if (validateWorkspaceBrowserPath(identity, path, false) !== path) return false;
      const token = new addon.CancellationToken();
      const cancel = () => token.cancel();
      signal.addEventListener('abort', cancel, { once: true });
      let bytes: Buffer;
      try {
        if (signal.aborted) cancel();
        bytes = await capability.readFile(path.split('/').join(sep), 65_536, token);
        signal.throwIfAborted();
      } finally { signal.removeEventListener('abort', cancel); }
      if (bytes.length > 65_536 || bytes.includes(0)) return false;
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      if (containsLikelySecretContent(text) || createHash('sha256').update(bytes).digest('hex') !== claim.sha256.toLowerCase()) return false;
    } catch { signal.throwIfAborted(); return false; }
  }
  return true;
}

/** Independently inspect captured source and evidence without executing project code. */
export async function reviewWorkspaceEvidence(suppliedIdentity: WorkspaceDirectoryIdentity, suppliedCapability: NativeWorkspaceRoot,
  suppliedAddon: NativeWorkspaceAddon, entries: WorkspaceEvidence[], signal: AbortSignal,
  claims?: readonly WorkspaceReadClaim[], scope?: ReviewScope): Promise<IndependentWorkspaceReview> {
  // Capture caller-owned inputs before any asynchronous work.
  const capturedClaims = claims?.map(claim => ({ ...claim }));
  const capturedScope = scope ? { ...scope } : undefined;
  const identity = { ...suppliedIdentity };
  let capability = suppliedCapability, addon = suppliedAddon;
  let ownedCapability: NativeWorkspaceRoot | undefined;
  if (capturedScope && (!capturedClaims || typeof capturedScope.projectId !== 'string' || !capturedScope.projectId || capturedScope.projectId.length > 128 ||
      typeof capturedScope.taskId !== 'string' || !capturedScope.taskId || capturedScope.taskId.length > 128)) throw new Error('INVALID_VERIFICATION_SCOPE');
  if (activeReviews >= 2) throw new Error('WORKSPACE_REVIEW_BUSY');
  activeReviews++;
  try {
    if (capturedScope) {
      await assertWorkspaceDirectoryIdentity(identity);
      const trustedAddon = loadNativeWorkspaceAddon();
      if (!trustedAddon) throw new NativeWorkspaceUnavailableError();
      addon = trustedAddon;
      capability = ownedCapability = addon.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    }
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
    const sources = await captureWorkspaceSnapshot(identity, capability, addon, bounded, 'typescript');
    const tests = await captureWorkspaceSnapshot(identity, capability, addon, bounded, 'node-tests');
    const sharedMismatch = Object.entries(sources.files).some(([path, text]) => Object.hasOwn(tests.files, path) && tests.files[path] !== text) ||
      (!sources.truncated && !tests.truncated && (
        Object.keys(sources.files).some(path => !Object.hasOwn(tests.files, path)) ||
        Object.keys(tests.files).some(path => /\.(?:ts|tsx|mts|cts)$/iu.test(path) && !Object.hasOwn(sources.files, path))
      ));
    if (sharedMismatch) throw new Error('WORKSPACE_REVIEW_CHANGED');
    // Include JavaScript used by the test runner as well as TSX used by the compiler.
    const files = { ...tests.files, ...sources.files };
    const initialClaimsMatch = capturedClaims === undefined ? undefined :
      await matchesUncapturedClaims(capturedClaims, files, identity, capability, addon, bounded);
    bounded.throwIfAborted();
    const worker = new Worker(new URL(import.meta.url.endsWith('.ts') ? './independent-workspace-review-worker.ts' : './independent-workspace-review-worker.js', import.meta.url), {
      workerData: { files }, execArgv: import.meta.url.endsWith('.ts') ? ['--import', 'tsx'] : [], resourceLimits: { maxOldGenerationSizeMb: 256 }
    });
    try {
      const result = await new Promise<{ filesReviewed: number; truncated: boolean; findings: IndependentWorkspaceReview['findings'] }>((resolve, reject) => {
        const abort = () => finish(() => reject(bounded.reason ?? new Error('REQUEST_CANCELLED')));
        const timer = setTimeout(() => finish(() => reject(new Error('WORKSPACE_REVIEW_TIMEOUT'))), 15_000);
        function finish(action: () => void) { clearTimeout(timer); bounded.removeEventListener('abort', abort); action(); }
        bounded.addEventListener('abort', abort, { once: true });
        worker.once('message', value => finish(() => resolve(value)));
        worker.once('error', () => finish(() => reject(new Error('WORKSPACE_REVIEW_FAILED'))));
        worker.once('exit', () => finish(() => reject(new Error('WORKSPACE_REVIEW_FAILED'))));
        if (bounded.aborted) abort();
      });
      // Analysis can take time. Verify the captured inputs again before returning
      // findings or declaring receipts current. Traversal itself is not atomic.
      bounded.throwIfAborted();
      const currentSources = await captureWorkspaceSnapshot(identity, capability, addon, bounded, 'typescript');
      const currentTests = await captureWorkspaceSnapshot(identity, capability, addon, bounded, 'node-tests');
      bounded.throwIfAborted();
      if (currentSources.fingerprint !== sources.fingerprint || currentTests.fingerprint !== tests.fingerprint) {
        throw new Error('WORKSPACE_REVIEW_CHANGED');
      }
      // The two snapshots cover different file sets. A shared file must have
      // identical content in both, even if the workspace changed between reads.
      const reviewFingerprint = createHash('sha256').update(JSON.stringify(['echa-independent-review-v1', sources.fingerprint, tests.fingerprint])).digest('hex');
      const coveredClaimsMatch = capturedClaims === undefined ? undefined : initialClaimsMatch === true &&
        await matchesUncapturedClaims(capturedClaims, files, identity, capability, addon, bounded);
      const review: IndependentWorkspaceReview = { sourceFingerprint: sources.fingerprint, testSnapshotFingerprint: tests.fingerprint, reviewFingerprint,
        filesAvailable: Object.keys(files).filter(path => /\.(?:tsx?|[cm]?[jt]s|jsx)$/iu.test(path)).length, filesReviewed: result.filesReviewed,
        truncated: sources.truncated || tests.truncated || result.truncated, findings: result.findings,
        evidence: entries.slice(0, 100).map(entry => ({ id: entry.id, kind: entry.kind, success: entry.success, complete: entry.complete,
          current: (entry.snapshotFingerprint ?? entry.sourceFingerprint) === (entry.kind === 'test' ? tests : sources)?.fingerprint })),
        ...(coveredClaimsMatch === undefined ? {} : { coveredClaimsMatch }),
        limitation: 'This bounded review checks security indicators, captured local module contracts and evidence freshness. External or uncaptured modules are not checked. A reviewer must assess findings and other acceptance criteria.' };
      // Freeze all review data used by the acceptance gate before issuing provenance.
      for (const finding of review.findings) Object.freeze(finding);
      Object.freeze(review.findings);
      for (const entry of review.evidence) Object.freeze(entry);
      Object.freeze(review.evidence);
      Object.freeze(review);
      if (capturedScope && capturedClaims) provenance.set(review, { ...capturedScope, identitySha256: workspaceIdentityDigest(identity), claimsSha256: workspaceClaimsDigest(capturedClaims),
        sourceFingerprint: review.sourceFingerprint, testSnapshotFingerprint: review.testSnapshotFingerprint, reviewFingerprint });
      return review;
    } finally { await worker.terminate(); }
  } finally { try { ownedCapability?.close?.(); } finally { activeReviews--; } }
}
