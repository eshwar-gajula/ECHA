import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { imageCompareResponse } from '../src/local-image-processing-contracts.js';
import { ProjectImageAssets } from '../src/project-image-assets.js';
import { Store } from '../src/storage.js';

function image(width: number, color: string) {
  const canvas = createCanvas(width, 4), context = canvas.getContext('2d');
  context.fillStyle = color; context.fillRect(0, 0, width, 4); return canvas.toBuffer('image/png');
}
test('saved image comparison enforces consent, ownership, dimensions and local-only processing', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex'), app = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const project = store.createProject('Comparison'), other = store.createProject('Other');
    const assets = new ProjectImageAssets(store.db), signal = new AbortController().signal;
    const first = (await assets.save(project.id, 'Black', image(4, '#000'), 'one', signal)).asset;
    const second = (await assets.save(project.id, 'Red', image(4, '#f00'), 'two', signal)).asset;
    const wide = (await assets.save(project.id, 'Wide', image(5, '#fff'), 'three', signal)).asset;
    const foreign = (await assets.save(other.id, 'Other', image(4, '#fff'), 'four', signal)).asset;
    const path = `/v1/projects/${project.id}/image-assets/compare`;
    const input = { firstId: first.id, secondId: second.id, difference: true, consent: true };
    const post = (body: unknown, url = path) => app.request(url, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal((await app.request(path, { method: 'POST' })).status, 401);
    for (const body of [{ ...input, consent: false }, { ...input, firstId: second.id }, { ...input, extra: true }, { ...input, firstId: 'bad' }]) {
      assert.equal((await post(body)).status, 400);
    }
    assert.equal((await post(input, path + '?extra=1')).status, 400);
    assert.equal((await post({ ...input, secondId: foreign.id })).status, 404);
    assert.equal((await post(input, `/v1/projects/${other.id}/image-assets/compare`)).status, 404);
    assert.equal((await post({ ...input, secondId: wide.id })).status, 422);
    const before = store.events(project.id);
    const response = await post(input); assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const result = await response.json() as { changedPixels: number; pixels: number; differenceData: string };
    assert.ok(Value.Check(imageCompareResponse, result)); assert.equal(result.changedPixels, result.pixels);
    assert.match(result.differenceData, /^data:image\/png;base64,/u);
    const without = await (await post({ ...input, difference: false })).json() as Record<string, unknown>;
    assert.equal(without.differenceData, undefined);
    assert.deepEqual(store.events(project.id), before);
    assets.delete(project.id, second.id);
    assert.equal((await post(input)).status, 404);
  } finally { await app.dispose(); store.close(); }
});
