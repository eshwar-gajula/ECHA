import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { readProjectImageReference } from '../web/src/project-image-reference.js';
import type { ProjectImageAsset } from '../web/src/project-image-assets.js';

const bytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
const blob = new Blob([bytes], { type: 'image/png' });
const asset: ProjectImageAsset = { id: 'image', projectId: 'project', title: 'Reference', width: 1, height: 1,
  byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), createdAt: new Date().toISOString() };

test('saved image references require the exact PNG size and checksum', async () => {
  const signal = new AbortController().signal;
  assert.equal(await readProjectImageReference(blob, asset, signal), blob);
  await assert.rejects(readProjectImageReference(new Blob([bytes], { type: 'image/jpeg' }), asset, signal), /Invalid/u);
  await assert.rejects(readProjectImageReference(blob, { ...asset, byteLength: bytes.length + 1 }, signal), /Invalid/u);
  await assert.rejects(readProjectImageReference(blob, { ...asset, sha256: '0'.repeat(64) }, signal), /checksum/u);
  const modified = bytes.slice(); modified[modified.length - 1] = 0;
  await assert.rejects(readProjectImageReference(new Blob([modified], { type: 'image/png' }), asset, signal), /checksum/u);
});

test('saved reference verification stops when cancelled before or during reading', async () => {
  const before = new AbortController(); before.abort();
  await assert.rejects(readProjectImageReference(blob, asset, before.signal), { name: 'AbortError' });
  const during = new AbortController();
  class CancellingBlob extends Blob { override async arrayBuffer() { const result = await super.arrayBuffer(); during.abort(); return result; } }
  await assert.rejects(readProjectImageReference(new CancellingBlob([bytes], { type: 'image/png' }), asset, during.signal), { name: 'AbortError' });
});
