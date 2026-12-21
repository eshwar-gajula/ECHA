import assert from 'node:assert/strict';
import test from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { createLocalImageEditApi } from '../src/local-image-edit-api.js';
import { createLocalImageEditor } from '../src/local-image-edit.js';

const store = { getProject: (id: string) => id === 'project' ? { id } : undefined };
const base = '/v1/projects/project/images/edit';
const options = { prompt: 'A small tree', width: 256, height: 256, steps: 12, denoising: 0.5 };
const png = createCanvas(256, 256).toBuffer('image/png');
function form(bytes: Uint8Array = png, mime = 'image/png', opts: unknown = options) {
  const data = new FormData();
  data.append('source', new Blob([new Uint8Array(bytes)], { type: mime }), '../ignored.png');
  data.append('options', JSON.stringify(opts));
  return data;
}

test('edit routes validate project, configuration, multipart fields, signature and options', async () => {
  const app = createLocalImageEditApi(store, createLocalImageEditor(undefined));
  const status = await app.request(base + '/status');
  assert.deepEqual(await status.json(), { configured: false });
  assert.equal(status.headers.get('cache-control'), 'private, no-store');
  assert.equal((await app.request(base.replace('/project/', '/missing/') + '/status')).status, 404);
  assert.equal((await app.request(base, { method: 'POST', body: form() })).status, 503);
  assert.equal((await app.request(base + '?path=x', { method: 'POST', body: form() })).status, 400);
  assert.equal((await app.request(base, { method: 'POST', body: form(png, 'image/jpeg') })).status, 400);
  assert.equal((await app.request(base, { method: 'POST', body: form(Buffer.from('<svg/>')) })).status, 400);
  assert.equal((await app.request(base, { method: 'POST', body: form(png, 'image/png', { ...options, extra: true }) })).status, 400);
  assert.equal((await app.request(base, { method: 'POST', body: form(png, 'image/png', { ...options, denoising: 2 }) })).status, 400);
  const duplicate = form(); duplicate.append('options', '{}');
  assert.equal((await app.request(base, { method: 'POST', body: duplicate })).status, 400);
  const extra = form(); extra.append('other', 'x');
  assert.equal((await app.request(base, { method: 'POST', body: extra })).status, 400);
  assert.equal((await app.request(base, { method: 'POST', body: 'not multipart' })).status, 400);
});

test('edit routes bound the stream before parsing and return a private PNG response', async () => {
  let calls = 0;
  const editor = createLocalImageEditor('http://127.0.0.1:7860', (async () => {
    calls++; return Response.json({ images: [png.toString('base64')], info: 'private detail' });
  }) as typeof fetch);
  const app = createLocalImageEditApi(store, editor);
  const huge = new ReadableStream({ start(controller) {
    controller.enqueue(new Uint8Array(8 * 1024 * 1024 + 16 * 1024 + 1)); controller.close();
  } });
  const oversized = await app.request(base, { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=abc' },
    body: huge, duplex: 'half' } as RequestInit);
  assert.equal(oversized.status, 413); assert.equal(calls, 0);
  const response = await app.request(base, { method: 'POST', body: form() });
  assert.equal(response.status, 200); assert.equal(calls, 1);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal(response.headers.get('x-image-width'), '256');
  assert.equal(response.headers.get('x-image-height'), '256');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.doesNotMatch(Buffer.from(await response.arrayBuffer()).toString('latin1'), /private detail/u);
});

test('edit routes propagate cancellation and sanitize provider errors', async () => {
  const failure = createLocalImageEditor('http://127.0.0.1:7860', (async () => { throw new Error('private detail'); }) as typeof fetch);
  const response = await createLocalImageEditApi(store, failure).request(base, { method: 'POST', body: form() });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'IMAGE_EDITOR_UNAVAILABLE' });
  let reachedProvider!: () => void;
  const reached = new Promise<void>(resolve => { reachedProvider = resolve; });
  const hanging = createLocalImageEditor('http://127.0.0.1:7860', (() => { reachedProvider(); return new Promise(() => {}); }) as typeof fetch);
  const controller = new AbortController();
  const pending = createLocalImageEditApi(store, hanging).request(base, { method: 'POST', body: form(), signal: controller.signal });
  await reached; controller.abort();
  assert.equal((await pending).status, 408);
});
