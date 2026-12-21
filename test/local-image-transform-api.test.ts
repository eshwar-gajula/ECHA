import assert from 'node:assert/strict';
import { Value } from 'typebox/value';
import { parseImageTransformQuery } from '../src/local-image-processing-contracts.js';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { createApi } from '../src/api.js';
import { inspectLocalImage } from '../src/local-image-transform.js';
import { Store } from '../src/storage.js';

test('local image transform API authenticates, scopes, validates and returns an unretained image', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const api = createApi(store, token);
  try {
    const project = store.createProject('Image workspace');
    const initialEvents = store.events(project.id);
    const canvas = createCanvas(10, 6);
    canvas.getContext('2d').fillRect(0, 0, 10, 6);
    const png = canvas.toBuffer('image/png');
    const url = `/v1/projects/${project.id}/images/transform`;
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'image/png' };
    const post = (path: string, bytes: Uint8Array = png, contentType = 'image/png') => api.request(path, {
      method: 'POST', headers: { ...headers, 'content-type': contentType }, body: Uint8Array.from(bytes)
    });
    assert.equal((await api.request(url + '?format=png', { method: 'POST', body: png })).status, 401);
    assert.equal((await post('/v1/projects/missing/images/transform?format=png')).status, 404);
    for (const query of ['?format=gif', '?format=png&format=jpeg', '?format=png&width=2', '?format=png&width=0&height=2', '?format=png&extra=1']) {
      assert.equal((await post(url + query)).status, 400, query);
    }
    assert.equal((await post(url + '?format=png', png, 'image/jpeg')).status, 400);
    assert.equal((await post(url + '?format=png', png, 'image/svg+xml')).status, 415);
    assert.equal((await post(url + '?format=png', Buffer.from('invalid'))).status, 400);
    assert.equal((await post(url + '?format=png', Buffer.alloc(8 * 1024 * 1024 + 1))).status, 413);
    assert.deepEqual(parseImageTransformQuery(new URLSearchParams('format=jpeg&width=5&height=3&quality=80')), { format: 'jpeg', width: 5, height: 3, quality: 80 });
    assert.throws(() => parseImageTransformQuery(new URLSearchParams('format=png&quality=80')));
    const response = await post(url + '?format=jpeg&width=5&height=3&quality=80');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/jpeg');
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(inspectLocalImage(new Uint8Array(await response.arrayBuffer())), { format: 'jpeg', width: 5, height: 3 });
    assert.deepEqual(store.events(project.id), initialEvents);
  } finally { api.dispose(); store.close(); }
});
