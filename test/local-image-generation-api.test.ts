import assert from 'node:assert/strict';
import test from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { createLocalImageGenerationApi } from '../src/local-image-generation-api.js';
import { createLocalImageGenerator } from '../src/local-image-generation.js';

const store = { getProject: (id: string) => id === 'project' ? { id } : undefined };
const input = { prompt: 'Synthetic landscape', width: 256, height: 256, steps: 10, seed: 42 };
const status = '/v1/projects/project/images/generation/status';
const generate = '/v1/projects/project/images/generate';
const post = (body: unknown, signal?: AbortSignal) => ({
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal
});

test('generation routes enforce project scope, configuration and bounded exact JSON', async () => {
  const app = createLocalImageGenerationApi(store, createLocalImageGenerator(undefined));
  const response = await app.request(status);
  assert.deepEqual(await response.json(), { configured: false });
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal((await app.request(status.replace('/project/', '/missing/'))).status, 404);
  assert.equal((await app.request(generate.replace('/project/', '/missing/'), post(input))).status, 404);
  assert.equal((await app.request(generate + '?endpoint=remote', post(input))).status, 400);
  assert.equal((await app.request(generate, post(input))).status, 503);
  for (const body of [null, [], { ...input, workflow: {} }, { ...input, width: 255 }, { ...input, steps: 51 },
    { ...input, seed: -1 }, { ...input, prompt: '\u0000' }, { ...input, prompt: 'x'.repeat(2001) }]) {
    assert.equal((await app.request(generate, post(body))).status, 400);
  }
  assert.equal((await app.request(generate, { method: 'POST', body: 'not json' })).status, 400);
  assert.equal((await app.request(generate, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' })).status, 400);
  assert.equal((await app.request(generate, post({ ...input, prompt: 'x'.repeat(17_000) }))).status, 413);
});

test('generation returns local PNG bytes and dimensions without exposing provider metadata', async () => {
  const png = createCanvas(256, 256).toBuffer('image/png');
  const generator = createLocalImageGenerator('http://127.0.0.1:7860',
    (async () => Response.json({ images: [png.toString('base64')], info: 'private provider metadata' })) as typeof fetch);
  const app = createLocalImageGenerationApi(store, generator);
  assert.deepEqual(await (await app.request(status)).json(), { configured: true });
  const response = await app.request(generate, post(input));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal(response.headers.get('x-image-width'), '256');
  assert.equal(response.headers.get('x-image-height'), '256');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes[0], 137);
  assert.doesNotMatch(bytes.toString('latin1'), /private provider metadata/u);
});

test('generation propagates cancellation and sanitizes provider errors', async () => {
  const failing = createLocalImageGenerator('http://127.0.0.1:7860',
    (async () => { throw new Error('sensitive provider detail'); }) as typeof fetch);
  const app = createLocalImageGenerationApi(store, failing);
  const response = await app.request(generate, post(input));
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'IMAGE_GENERATOR_UNAVAILABLE' });
  const hanging = createLocalImageGenerator('http://127.0.0.1:7860', (() => new Promise(() => {})) as typeof fetch);
  const cancellable = createLocalImageGenerationApi(store, hanging);
  const controller = new AbortController();
  const request = cancellable.request(generate, post(input, controller.signal));
  await new Promise(resolve => setTimeout(resolve, 10));
  controller.abort();
  assert.equal((await request).status, 408);
});
