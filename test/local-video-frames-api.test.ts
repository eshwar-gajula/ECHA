import assert from 'node:assert/strict';
import test from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { createLocalVideoFramesApi } from '../src/local-video-frames-api.js';
import { createLocalVideoFrameExtractor } from '../src/local-video-frames.js';

const store = { getProject: (id: string) => id === 'project' ? { id } : undefined };
const path = '/v1/projects/project/video/frames';
const mp4 = Buffer.from([0, 0, 0, 20, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 105, 115, 111, 109]);
const png = createCanvas(8, 4).toBuffer('image/png');
const post = (body: Uint8Array = mp4) => ({ method: 'POST', headers: { 'content-type': 'video/mp4' }, body: new Uint8Array(body) });

test('video frame routes validate project, configuration, query and content type', async () => {
  const app = createLocalVideoFramesApi(store, createLocalVideoFrameExtractor(undefined));
  const status = await app.request(path + '/status');
  assert.deepEqual(await status.json(), { configured: false });
  assert.equal(status.headers.get('cache-control'), 'private, no-store');
  assert.equal((await app.request(path.replace('/project/', '/missing/') + '/status')).status, 404);
  assert.equal((await app.request(path + '?seconds=1', post())).status, 503);
  for (const query of ['', '?seconds=-1', '?seconds=3601', '?seconds=1&seconds=2', '?seconds=1&path=x', '?seconds=1e2'])
    assert.equal((await app.request(path + query, post())).status, 400);
  assert.equal((await app.request(path + '?seconds=1', { method: 'POST', body: mp4.toString() })).status, 400);
});

test('video frame route bounds streamed input and returns PNG without persistence', async () => {
  let calls = 0;
  const app = createLocalVideoFramesApi(store, { configured: true, extract: async (input, signal) => {
    calls++; assert.deepEqual(Buffer.from(input.bytes), mp4); assert.equal(input.seconds, 2.5); assert.equal(signal.aborted, false);
    return { bytes: png, mediaType: 'image/png', width: 8, height: 4, seconds: input.seconds };
  } });
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(32 * 1024 * 1024 + 1)); controller.close(); } });
  assert.equal((await app.request(path + '?seconds=2.5', { method: 'POST', headers: { 'content-type': 'video/mp4' },
    body: stream, duplex: 'half' } as RequestInit)).status, 413);
  assert.equal(calls, 0);
  const response = await app.request(path + '?seconds=2.5', post());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal(response.headers.get('x-image-width'), '8');
  assert.equal(response.headers.get('x-image-height'), '4');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
  assert.equal(calls, 1);
});

test('video frame route maps failures and cancellation without exposing details', async () => {
  const app = createLocalVideoFramesApi(store, { configured: true, extract: async () => { throw new Error('private detail'); } });
  const failed = await app.request(path + '?seconds=0', post());
  assert.equal(failed.status, 422);
  assert.deepEqual(await failed.json(), { error: 'VIDEO_FRAME_EXTRACTION_FAILED' });
  const controller = new AbortController(); controller.abort();
  assert.equal((await app.request(path + '?seconds=0', { ...post(), signal: controller.signal })).status, 408);
});
