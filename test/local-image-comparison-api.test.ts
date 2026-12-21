import assert from 'node:assert/strict';
import { Value } from 'typebox/value';
import { imageCompareInput, imageCompareResponse } from '../src/local-image-processing-contracts.js';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { createApi } from '../src/api.js';
import { inspectLocalImage } from '../src/local-image-transform.js';
import { Store } from '../src/storage.js';

test('image comparison API scopes requests and returns bounded metrics without persisting images', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex'), api = createApi(store, token);
  try {
    const project = store.createProject('Comparison'), initial = store.events(project.id);
    const canvas = createCanvas(4, 2), context = canvas.getContext('2d');
    context.fillStyle = '#000'; context.fillRect(0, 0, 4, 2);
    const first = canvas.toBuffer('image/png').toString('base64');
    context.fillStyle = '#f00'; context.fillRect(0, 0, 1, 1);
    const second = canvas.toBuffer('image/png').toString('base64');
    const path = `/v1/projects/${project.id}/images/compare`;
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const post = (body: unknown, url = path) => api.request(url, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal((await api.request(path, { method: 'POST' })).status, 401);
    assert.equal((await post({ first, second }, '/v1/projects/missing/images/compare')).status, 404);
    for (const body of [{ first, second, difference: 'yes' }, { first: 'not base64', second }, { first, second, extra: true }, { first }]) {
      assert.equal((await post(body)).status, 400);
    }
    assert.equal((await post({ first, second }, path + '?unexpected=1')).status, 400);
    assert.ok(Value.Check(imageCompareInput, { first, second, difference: true }));
    const response = await post({ first, second, difference: true });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const result = await response.json() as { changedPixels: number; changedFraction: number; differenceData: string };
    assert.ok(Value.Check(imageCompareResponse, result));
    assert.equal(Value.Check(imageCompareResponse, { ...result, changedFraction: 2 }), false);
    assert.equal(result.changedPixels, 1); assert.equal(result.changedFraction, 1 / 8);
    assert.match(result.differenceData, /^data:image\/png;base64,/u);
    assert.deepEqual(inspectLocalImage(Buffer.from(result.differenceData.split(',')[1]!, 'base64')), { format: 'png', width: 4, height: 2 });
    assert.deepEqual(store.events(project.id), initial);
  } finally { api.dispose(); store.close(); }
});
