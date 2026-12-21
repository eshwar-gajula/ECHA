import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Harness } from '../src/harness.js';
import type { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { validWorkspaceVerificationAttestation, workspaceClaimsDigest, type WorkspaceVerificationAttestation } from '../src/task-verification-attestation.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

test('independent workspace completion journals bounded snapshot and claim attestations', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-verification-attestation-'));
  const store = new Store(':memory:');
  try {
    const content = 'export const answer = 42;\n';
    writeFileSync(join(root, 'answer.ts'), content);
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const project = store.createProject('Verification');
    const task = store.createTask(project.id, 'Check answer');
    assert.ok(store.claimTaskRunLease(project.id, task.id));
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    const claims = [{ kind: 'workspace.readText' as const, path: 'answer.ts', sha256: hash(content) }];
    store.setTaskWorkspaceCompletionEvidence(project.id, task.id, 'Source inspected', claims);
    const running = store.getTask(project.id, task.id)!;
    const verifying = store.transitionTask(project.id, task.id, running.revision, 'verifying');
    assert.throws(() => store.completeTaskAfterVerification(project.id, task.id, verifying.revision, 'verified:forged', 'workspace'), /INVALID_VERIFICATION_ATTESTATION/u);
    const harness = new Harness(store, {} as ModelRegistry, root);
    const completed = await harness.verify(project.id, task.id, 'Source independently checked', claims);
    assert.equal(completed.state, 'completed');
    const event = store.events(project.id).find(item => item.type === 'task.workspace-verification-attested');
    assert.ok(event);
    const receipt = event.payload as { taskId: string; completedRevision: number; claimsSha256: string; sourceSha256: string; reviewSha256: string; testSnapshotSha256: string; evidenceIds: string[] };
    assert.equal(receipt.taskId, task.id); assert.equal(receipt.completedRevision, completed.revision);
    assert.equal(receipt.claimsSha256, workspaceClaimsDigest(claims));
    assert.equal(receipt.reviewSha256, hash(JSON.stringify(['echa-independent-review-v1', receipt.sourceSha256, receipt.testSnapshotSha256])));
    assert.deepEqual(receipt.evidenceIds, []);
    assert.doesNotMatch(JSON.stringify(receipt), /answer\.ts|export const/u);
  } finally { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); }
});

test('attestation validation rejects altered review hashes, duplicate evidence and extra data', () => {
  const sourceSha256 = hash('source'), testSnapshotSha256 = hash('tests');
  const valid: WorkspaceVerificationAttestation = { version: 1, sourceSha256, testSnapshotSha256,
    reviewSha256: hash(JSON.stringify(['echa-independent-review-v1', sourceSha256, testSnapshotSha256])),
    claimsSha256: workspaceClaimsDigest([]), evidenceIds: [] };
  assert.equal(validWorkspaceVerificationAttestation(valid), true);
  assert.equal(validWorkspaceVerificationAttestation({ ...valid, reviewSha256: hash('other') }), false);
  assert.equal(validWorkspaceVerificationAttestation({ ...valid, sourceSha256: hash('other') }), false);
  assert.equal(validWorkspaceVerificationAttestation({ ...valid, evidenceIds: ['invalid'] }), false);
  assert.equal(validWorkspaceVerificationAttestation({ ...valid, extra: 'untrusted' } as typeof valid), false);
  const a = [{ kind: 'workspace.readText' as const, path: 'src\\a.ts', sha256: hash('a') }];
  assert.equal(workspaceClaimsDigest(a), workspaceClaimsDigest([{ ...a[0]!, path: 'src/a.ts' }]));
});
