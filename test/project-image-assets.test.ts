import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { projectImageAssetSchema } from '../src/project-image-assets-api.js';
import { ProjectImageAssets } from '../src/project-image-assets.js';
import { Store } from '../src/storage.js';
import { projectExportSchema } from '../src/privacy-contracts.js';
import { exportProjectWorkspace, workspaceExportResponseSchema } from '../src/project-workspace-export.js';

function png() {
  const canvas = createCanvas(32, 24), context = canvas.getContext('2d');
  context.fillStyle = '#3675a9'; context.fillRect(0, 0, 32, 24);
  return canvas.toBuffer('image/png');
}

test('project images are decoded, persisted, scoped, idempotent, downloadable and deletable', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex'), api = createApi(store, token);
  const headers = { authorization: `Bearer ${token}` };
  try {
    const first = store.createProject('First'), second = store.createProject('Second');
    const base = `/v1/projects/${first.id}/image-assets`, other = `/v1/projects/${second.id}/image-assets`;
    const post = (title: string, bytes: Uint8Array, key = 'image-key', type = 'image/png') => {
      const form = new FormData(); form.set('title', title); form.set('image', new Blob([Uint8Array.from(bytes)], { type }), 'image.png');
      return api.request(base, { method: 'POST', headers: { ...headers, 'idempotency-key': key }, body: form });
    };
    assert.equal((await api.request(base)).status, 401);
    const response = await post('Blue square', png()); assert.equal(response.status, 201);
    const { asset } = await response.json() as { asset: { id: string; width: number; height: number } };
    assert.equal(Value.Check(projectImageAssetSchema, asset), true);
    assert.equal(asset.width, 32); assert.equal(asset.height, 24);
    assert.equal((await post('Blue square', png())).status, 200);
    assert.equal((await post('Different title', png())).status, 409);
    assert.equal((await post('Invalid', Buffer.from('not an image'), 'bad')).status, 400);
    assert.equal((await post('Wrong MIME', png(), 'mime', 'image/jpeg')).status, 400);
    assert.deepEqual(await (await api.request(other, { headers })).json(), { assets: [] });
    assert.equal((await api.request(`${other}/${asset.id}`, { headers })).status, 404);
    assert.equal((await api.request(`${other}/${asset.id}`, { method: 'DELETE', headers })).status, 404);
    const download = await api.request(`${base}/${asset.id}`, { headers });
    assert.equal(download.headers.get('content-type'), 'image/png');
    assert.equal(download.headers.get('cache-control'), 'private, no-store');
    assert.ok((await download.arrayBuffer()).byteLength > 8);
    const portable = store.exportProject(first.id)!;
    assert.equal(Value.Check(projectExportSchema, portable), true);
    assert.equal(portable.imageAssets.length, 1);
    assert.equal(typeof portable.imageAssets[0]?.dataBase64, 'string');
    const metadata = exportProjectWorkspace(store, first.id, { sections: ['imageAssets'] })!;
    assert.equal(Value.Check(workspaceExportResponseSchema, metadata), true);
    assert.equal(metadata.imageAssets?.length, 1);
    assert.ok(!JSON.stringify(metadata).includes('dataBase64'));
    assert.equal((await api.request(`${base}/${asset.id}`, { method: 'DELETE', headers })).status, 204);
    assert.equal((await api.request(`${base}/${asset.id}`, { headers })).status, 404);
    const events = store.events(first.id).filter(event => event.type.startsWith('image-asset.'));
    assert.deepEqual(events.map(event => event.type), ['image-asset.created', 'image-asset.deleted']);
    assert.deepEqual(events.map(event => event.correlationId), [asset.id, asset.id]);
    assert.deepEqual(events.map(event => event.payload), [{ id: asset.id }, { id: asset.id }]);
  } finally { await api.dispose(); store.close(); }
});

test('image storage binds immutable input, honors cancellation and cascades project deletion', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Image project'), assets = new ProjectImageAssets(store.db);
    const bytes = png(), controller = new AbortController();
    const pending = assets.save(project.id, 'Snapshot', bytes, 'snapshot', controller.signal);
    bytes.fill(0);
    const saved = await pending;
    assert.ok(assets.get(project.id, saved.asset.id)?.bytes.length);
    controller.abort();
    await assert.rejects(assets.save(project.id, 'Cancelled', png(), 'cancelled', controller.signal));
    store.db.prepare('DELETE FROM projects WHERE id=?').run(project.id);
    assert.deepEqual(assets.list(project.id), []);
  } finally { store.close(); }
});
