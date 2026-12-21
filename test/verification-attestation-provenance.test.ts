import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { reviewWorkspaceEvidence } from '../src/independent-workspace-review.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { consumeWorkspaceVerificationAttestation, workspaceVerificationAttestation } from '../src/task-verification-attestation.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');

test('uncaptured documentation claims require real stable native text reads', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-review-doc-'));
  const addon = loadNativeWorkspaceAddon(); assert.ok(addon);
  try {
    writeFileSync(join(root, 'app.ts'), 'export const value = 42;');
    writeFileSync(join(root, 'README.md'), 'Reviewed documentation.');
    writeFileSync(join(root, '.env'), 'private data');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    const signal = new AbortController().signal, scope = { projectId: 'project', taskId: 'task' };
    const claim = { kind: 'workspace.readText' as const, path: 'README.md', sha256: hash('Reviewed documentation.') };
    try {
      const review = await reviewWorkspaceEvidence(identity, capability, addon, [], signal, [claim], scope);
      assert.equal(review.coveredClaimsMatch, true);
      assert.ok(workspaceVerificationAttestation(review, [claim], [], scope.projectId, scope.taskId));
      for (const invalid of [
        { ...claim, sha256: hash('forged') }, { ...claim, path: 'missing.md' },
        { ...claim, path: '.env', sha256: hash('private data') }, { ...claim, path: '../README.md' }
      ]) {
        const rejected = await reviewWorkspaceEvidence(identity, capability, addon, [], signal, [invalid], scope);
        assert.equal(rejected.coveredClaimsMatch, false, invalid.path);
        assert.throws(() => workspaceVerificationAttestation(rejected, [invalid], [], scope.projectId, scope.taskId), /INVALID_VERIFICATION_ATTESTATION/u);
      }
      let reads = 0;
      const observed = new Proxy(capability, { get(target, property) {
        if (property === 'readFile') return async (...args: Parameters<typeof capability.readFile>) => {
          if (args[0] === 'README.md' && ++reads === 2) writeFileSync(join(root, 'README.md'), 'Changed while reviewing.');
          return target.readFile(...args);
        };
        const value: unknown = Reflect.get(target, property);
        return typeof value === 'function' ? value.bind(target) : value;
      } });
      const raced = await reviewWorkspaceEvidence(identity, observed, addon, [], signal, [claim]);
      assert.equal(reads, 2);
      assert.equal(raced.coveredClaimsMatch, false);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
});

test('only a genuine scoped independent review can issue a single-use attestation', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-review-proof-'));
  const addon = loadNativeWorkspaceAddon(); assert.ok(addon);
  try {
    const content = 'export const answer = 42;\n';
    writeFileSync(join(root, 'answer.ts'), content);
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const claims = [{ kind: 'workspace.readText' as const, path: 'answer.ts', sha256: hash(content) }];
      const scope = { projectId: 'project', taskId: 'task' };
      const review = await reviewWorkspaceEvidence(identity, capability, addon, [], new AbortController().signal, claims, scope);
      assert.equal(review.coveredClaimsMatch, true);
      assert.ok(Object.isFrozen(review)); assert.ok(Object.isFrozen(review.findings));
      assert.throws(() => workspaceVerificationAttestation({ ...review }, claims, [], 'project', 'task'), /INVALID_VERIFICATION_ATTESTATION/u);
      assert.throws(() => workspaceVerificationAttestation(review, claims, [], 'project', 'other'), /INVALID_VERIFICATION_ATTESTATION/u);
      assert.throws(() => workspaceVerificationAttestation(review, [{ ...claims[0]!, sha256: hash('other') }], [], 'project', 'task'), /INVALID_VERIFICATION_ATTESTATION/u);
      const attestation = workspaceVerificationAttestation(review, claims, [], 'project', 'task');
      assert.equal(consumeWorkspaceVerificationAttestation({ ...attestation }, 'project', 'task', identity), false);
      assert.equal(consumeWorkspaceVerificationAttestation(attestation, 'other', 'task', identity), false);
      assert.equal(consumeWorkspaceVerificationAttestation(attestation, 'project', 'task', { ...identity, inode: '0' }), false);
      assert.equal(consumeWorkspaceVerificationAttestation(attestation, 'project', 'task', identity), true);
      assert.equal(consumeWorkspaceVerificationAttestation(attestation, 'project', 'task', identity), false);
      const changed = await reviewWorkspaceEvidence(identity, capability, addon, [], new AbortController().signal,
        [{ ...claims[0]!, sha256: hash('other') }], scope);
      assert.equal(changed.coveredClaimsMatch, false);
      assert.throws(() => workspaceVerificationAttestation(changed, [{ ...claims[0]!, sha256: hash('other') }], [], 'project', 'task'), /INVALID_VERIFICATION_ATTESTATION/u);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
});
