import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { readProjectImageReference } from '../src/project-image-reference';
import type { ProjectImageAsset } from '../src/project-image-assets';

const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const asset: ProjectImageAsset = { id: '123e4567-e89b-42d3-a456-426614174000', projectId: 'project', title: 'Image',
  width: 32, height: 24, byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), createdAt: new Date().toISOString() };

test('saved image preview accepts only the exact PNG bytes bound to its metadata', async () => {
  const blob = new Blob([bytes], { type: 'image/png' }), signal = new AbortController().signal;
  assert.equal(await readProjectImageReference(blob, asset, signal), blob);
  await assert.rejects(readProjectImageReference(blob, { ...asset, byteLength: bytes.length + 1 }, signal));
  await assert.rejects(readProjectImageReference(blob, { ...asset, sha256: '0'.repeat(64) }, signal), /checksum/u);
  await assert.rejects(readProjectImageReference(new Blob([bytes], { type: 'image/jpeg' }), asset, signal));
  const corrupt = bytes.slice(); corrupt[0] = 0;
  await assert.rejects(readProjectImageReference(new Blob([corrupt], { type: 'image/png' }),
    { ...asset, sha256: createHash('sha256').update(corrupt).digest('hex') }, signal));
});

test('saved image preview rejects cancellation before and during verification', async () => {
  const blob = new Blob([bytes], { type: 'image/png' });
  const before = new AbortController(); before.abort();
  await assert.rejects(readProjectImageReference(blob, asset, before.signal));
  const during = new AbortController();
  const verification = readProjectImageReference(blob, asset, during.signal);
  during.abort();
  await assert.rejects(verification);
});
