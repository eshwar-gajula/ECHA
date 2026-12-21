import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { createApi } from '../src/api.js';
import { ModelRegistry } from '../src/models.js';
import { ProjectImageAssets } from '../src/project-image-assets.js';
import { Store } from '../src/storage.js';

test('a real local transform can be explicitly saved as a scoped project PNG', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex'), registry = new ModelRegistry([]);
  const api = createApi(store, token, registry), assets = new ProjectImageAssets(store.db);
  const project = store.createProject('Source'), other = store.createProject('Other'), signal = new AbortController().signal;
  try {
    const canvas = createCanvas(16, 12); canvas.getContext('2d').fillRect(0, 0, 8, 12);
    const source = await assets.save(project.id, 'Original', canvas.toBuffer('image/png'), 'original', signal);
    const bytes = assets.get(project.id, source.asset.id)!.bytes;
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'image/png' };
    const response = await api.request(`/v1/projects/${project.id}/images/transform?format=png&width=8&height=6`,
      { method: 'POST', headers, body: new Uint8Array(bytes) });
    assert.equal(response.status, 200);
    const transformed = await response.arrayBuffer(), decoded = await loadImage(Buffer.from(transformed));
    assert.equal(decoded.width, 8); assert.equal(decoded.height, 6);
    assert.equal(assets.list(project.id).length, 1); assert.equal(assets.list(other.id).length, 0);
    const form = new FormData(); form.set('title', 'Resized'); form.set('image', new Blob([transformed], { type: 'image/png' }), 'resized.png');
    const saved = await api.request(`/v1/projects/${project.id}/image-assets`, { method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'resized' }, body: form });
    assert.equal(saved.status, 201);
    const { asset } = await saved.json() as { asset: { id: string; width: number; height: number } };
    assert.equal(asset.width, 8); assert.equal(asset.height, 6);
    const stored = assets.get(project.id, asset.id)!;
    assert.equal(stored.asset.sha256, createHash('sha256').update(stored.bytes).digest('hex'));
    assert.equal(assets.get(other.id, asset.id), undefined);
    assert.equal(assets.list(project.id).length, 2);
  } finally { api.dispose(); registry.dispose(); store.close(); }
});
