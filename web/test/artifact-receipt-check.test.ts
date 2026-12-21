import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import type { ArtifactVerification, ProjectArtifact } from '../src/api';
import { checkArtifactReceipt } from '../src/ui/artifact-receipt-check';

test('browser independently checks UTF-8 content against the scoped saved receipt', async () => {
  const content = '# Unicode ✅';
  const sha256 = createHash('sha256').update(content).digest('hex');
  const byteLength = Buffer.byteLength(content);
  const artifact: ProjectArtifact = { id: 'artifact', projectId: 'project', conversationId: 'conversation', sourceMessageId: 'message',
    name: 'document.md', format: 'markdown', mediaType: 'text/markdown', byteLength, sha256, version: 2,
    createdAt: '2026-12-01', updatedAt: '2026-12-02', content };
  const receipt: ArtifactVerification = { id: 'receipt', projectId: 'project', artifactId: 'artifact', version: 2,
    checkedAt: '2026-12-02', method: 'sha256-metadata-v1', outcome: 'passed', expectedSha256: sha256,
    actualSha256: sha256, expectedBytes: byteLength, actualBytes: byteLength,
    checks: { content: true, encoding: true, ancestry: true, current: true } };
  assert.equal(await checkArtifactReceipt(receipt, artifact), true);
  assert.equal(await checkArtifactReceipt(receipt, { ...artifact, content: '# Unicode ❌' }), false);
  assert.equal(await checkArtifactReceipt({ ...receipt, projectId: 'other' }, artifact), false);
  assert.equal(await checkArtifactReceipt({ ...receipt, version: 1 }, artifact), false);
  assert.equal(await checkArtifactReceipt({ ...receipt, outcome: 'failed' }, artifact), false);
  assert.equal(await checkArtifactReceipt({ ...receipt, checks: { ...receipt.checks, ancestry: false } }, artifact), false);
  assert.equal(await checkArtifactReceipt({ ...receipt, actualSha256: '0'.repeat(64) }, artifact), false);
  assert.equal(await checkArtifactReceipt({ ...receipt, expectedBytes: byteLength + 1 }, artifact), false);
});
