import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyManagedCandidate } from '../scripts/verify-managed-candidate.mjs';

const policy = { manifestSha256: 'a'.repeat(64), commit: 'b'.repeat(40), tree: 'c'.repeat(40),
  publisherSha256: 'd'.repeat(64), nodePublisherSha256: 'e'.repeat(64) };
const candidate = { candidateVerified: true, version: '1.0.0', manifestSha256: policy.manifestSha256,
  source: { state: 'clean', commit: policy.commit, tree: policy.tree }, signing: { state: 'verified' } };

test('managed candidate verifies before and after lifecycle and retains limited evidence', async () => {
  const order: string[] = [];
  const result = await verifyManagedCandidate('fixture', policy, {
    verify: async () => { order.push('verify'); return candidate; },
    smoke: async () => { order.push('smoke'); }
  });
  assert.deepEqual(order, ['verify', 'smoke', 'verify']);
  assert.equal(result.managedLifecycle.outcome, 'passed');
  assert.equal(result.releaseReady, false);
});

test('managed candidate never runs smoke without verification and rejects failed or changed runs', async () => {
  let smokeCalls = 0;
  await assert.rejects(verifyManagedCandidate('fixture', policy, {
    verify: async () => ({ ...candidate, candidateVerified: false }), smoke: async () => { smokeCalls++; }
  }), /RELEASE_CANDIDATE_VERIFICATION_FAILED/u);
  assert.equal(smokeCalls, 0);
  await assert.rejects(verifyManagedCandidate('fixture', policy, {
    verify: async () => candidate, smoke: async () => { throw new Error('smoke failed'); }
  }), /smoke failed/u);
  let count = 0;
  await assert.rejects(verifyManagedCandidate('fixture', policy, {
    verify: async () => ++count === 1 ? candidate : { ...candidate, source: { ...candidate.source, tree: '0'.repeat(40) } },
    smoke: async () => {}
  }), /RELEASE_CANDIDATE_CHANGED/u);
});
