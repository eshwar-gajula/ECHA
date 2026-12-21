import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import { ApiError, createApi } from '../src/api';

const original = globalThis.fetch;
afterEach(() => { globalThis.fetch = original; });

test('image conversion sends a scoped raw body and validates response type', async () => {
  const controller = new AbortController(), file = new Blob(['source'], { type: 'image/png' });
  globalThis.fetch = (async (url, init) => {
    assert.equal(String(url), '/v1/projects/a%2Fb/images/transform?format=jpeg&width=6&height=4&quality=80');
    assert.equal(init?.body, file); assert.equal(init?.signal, controller.signal); assert.equal(init?.cache, 'no-store');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture');
    assert.equal(new Headers(init?.headers).get('content-type'), 'image/png');
    return new Response('encoded', { headers: { 'content-type': 'image/jpeg' } });
  }) as typeof fetch;
  const client = createApi('fixture');
  assert.equal((await client.transformLocalImage('a/b', file, { format: 'jpeg', width: 6, height: 4, quality: 80 }, controller.signal)).type, 'image/jpeg');
  globalThis.fetch = (async () => new Response('bad', { headers: { 'content-type': 'text/plain' } })) as typeof fetch;
  await assert.rejects(client.transformLocalImage('a', file, { format: 'png' }), (e: unknown) => e instanceof ApiError && e.code === 'IMAGE_RESPONSE_INVALID');
});

test('image comparison encodes bounded inputs and rejects incoherent metrics', async () => {
  const file = new Blob(['a'], { type: 'image/png' });
  globalThis.fetch = (async (url, init) => {
    assert.equal(String(url), '/v1/projects/p/images/compare');
    assert.deepEqual(JSON.parse(String(init?.body)), { first: 'YQ==', second: 'YQ==', difference: false });
    return Response.json({ width: 2, height: 2, pixels: 4, changedPixels: 1, changedFraction: .25,
      meanAbsoluteChannelDifference: 5, maxChannelDifference: 20 });
  }) as typeof fetch;
  const client = createApi('fixture');
  assert.equal((await client.compareLocalImages('p', file, file, false)).changedPixels, 1);
  globalThis.fetch = (async () => Response.json({ width: 2, height: 2, pixels: 4, changedPixels: 5, changedFraction: 1.25,
    meanAbsoluteChannelDifference: 5, maxChannelDifference: 20 })) as typeof fetch;
  await assert.rejects(client.compareLocalImages('p', file, file, false), (e: unknown) => e instanceof ApiError && e.code === 'IMAGE_RESPONSE_INVALID');
});
