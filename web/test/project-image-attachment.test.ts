import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { projectImageAttachment } from '../src/project-image-attachment';
import type { ProjectImageAsset } from '../src/project-image-assets';

const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const asset: ProjectImageAsset = { id: '123e4567-e89b-42d3-a456-426614174000', projectId: 'project', title: '../Blue square', width: 32, height: 24,
  byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), createdAt: new Date().toISOString() };

test('binds selected image bytes to metadata and creates a safe attachment filename', async () => {
  const file = await projectImageAttachment(new Blob([bytes], { type: 'image/png' }), asset, new AbortController().signal);
  assert.equal(file.name, 'Blue-square-123e4567.png'); assert.equal(file.type, 'image/png');
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes);
});

test('rejects changed, oversized, wrong MIME and cancelled image selections', async () => {
  const signal = new AbortController().signal;
  await assert.rejects(projectImageAttachment(new Blob([bytes], { type: 'image/jpeg' }), asset, signal));
  await assert.rejects(projectImageAttachment(new Blob([bytes], { type: 'image/png' }), { ...asset, sha256: '0'.repeat(64) }, signal));
  const large = new Blob([new Uint8Array(2_000_001)], { type: 'image/png' });
  await assert.rejects(projectImageAttachment(large, { ...asset, byteLength: large.size }, signal), /attachment limit/u);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(projectImageAttachment(new Blob([bytes], { type: 'image/png' }), asset, controller.signal));
});
