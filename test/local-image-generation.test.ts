import assert from 'node:assert/strict';
import test from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { createLocalImageGenerator } from '../src/local-image-generation.js';
import { inspectLocalImage } from '../src/local-image-transform.js';

const input = { prompt: 'A synthetic landscape', width: 256, height: 256, steps: 10, seed: 42 };

test('generator is opt-in and accepts only literal loopback origins', () => {
  assert.equal(createLocalImageGenerator(undefined).configured, false);
  for (const endpoint of ['http://localhost:7860', 'http://127.0.0.1@evil.test', 'https://127.0.0.1',
    'http://127.0.0.1:7860/api', 'http://127.0.0.1:0', 'http://127.0.0.1?x=1', 'http://192.168.1.1']) {
    assert.throws(() => createLocalImageGenerator(endpoint), /IMAGE_GENERATOR_CONFIG_INVALID/u);
  }
  assert.equal(createLocalImageGenerator('http://[::1]:7860').configured, true);
});

test('local generation sends only bounded txt2img options and validates and strips image metadata', async () => {
  const png = createCanvas(256, 256).toBuffer('image/png', { title: 'private title' });
  let request: { url: string; init?: RequestInit } | undefined;
  const generator = createLocalImageGenerator('http://127.0.0.1:7860', (async (url, init) => {
    request = { url: String(url), init };
    return Response.json({ images: [png.toString('base64')], info: 'ignored' });
  }) as typeof fetch);
  assert.ok(generator.configured);
  const result = await generator.generate(input, new AbortController().signal);
  assert.equal(request?.url, 'http://127.0.0.1:7860/sdapi/v1/txt2img');
  assert.equal(request?.init?.redirect, 'error'); assert.equal(request?.init?.credentials, 'omit');
  assert.deepEqual(JSON.parse(String(request?.init?.body)), { ...input, batch_size: 1, n_iter: 1, send_images: true, save_images: false });
  assert.deepEqual(inspectLocalImage(result.bytes), { format: 'png', width: 256, height: 256 });
  assert.doesNotMatch(Buffer.from(result.bytes).toString('latin1'), /private title/u);
});

test('generator rejects invalid inputs, malformed outputs, failures, concurrent use and cancellation', async () => {
  let calls = 0;
  const generator = createLocalImageGenerator('http://127.0.0.1:7860', (async () => {
    calls++; return Response.json({ images: ['AAAA'] });
  }) as typeof fetch);
  assert.ok(generator.configured);
  const signal = new AbortController().signal;
  await assert.rejects(generator.generate({ ...input, width: 4096 }, signal), /IMAGE_GENERATION_INPUT_INVALID/u);
  assert.equal(calls, 0);
  await assert.rejects(generator.generate(input, signal), /IMAGE_GENERATION_RESPONSE_INVALID/u);
  const unavailable = createLocalImageGenerator('http://127.0.0.1:7860', (async () => { throw new Error('secret provider error'); }) as typeof fetch);
  assert.ok(unavailable.configured);
  await assert.rejects(unavailable.generate(input, signal), /^Error: IMAGE_GENERATOR_UNAVAILABLE$/u);
  const hanging = createLocalImageGenerator('http://127.0.0.1:7860', (() => new Promise(() => {})) as typeof fetch);
  assert.ok(hanging.configured);
  const abort = new AbortController();
  const pending = hanging.generate(input, abort.signal);
  await assert.rejects(hanging.generate(input, signal), /IMAGE_GENERATION_BUSY/u);
  abort.abort(new Error('cancelled'));
  await assert.rejects(pending, /cancelled/u);
});

test('invalid response headers and oversized declared bodies are cancelled without decoding', async () => {
  const signal = new AbortController().signal;
  for (const headers of [
    { 'content-type': 'text/html' },
    { 'content-type': 'application/json', 'content-length': '11500001' },
    { 'content-type': 'application/json', 'content-length': 'invalid' }
  ]) {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      cancel() { cancelled = true; }
    });
    const generator = createLocalImageGenerator('http://127.0.0.1:7860', (async () => new Response(body, { headers })) as typeof fetch);
    assert.ok(generator.configured);
    await assert.rejects(generator.generate(input, signal), /IMAGE_GENERATION_RESPONSE_INVALID/u);
    assert.equal(cancelled, true);
  }
});

test('streamed responses are size bounded and cancellation releases the active slot', async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array(11_500_001)); },
    cancel() { cancelled = true; }
  });
  let requests = 0;
  const generator = createLocalImageGenerator('http://127.0.0.1:7860', (async () => {
    requests++;
    return requests === 1 ? new Response(body, { headers: { 'content-type': 'application/json' } })
      : Response.json({ images: ['AAAA'] });
  }) as typeof fetch);
  assert.ok(generator.configured);
  const signal = new AbortController().signal;
  await assert.rejects(generator.generate(input, signal), /IMAGE_GENERATION_RESPONSE_INVALID/u);
  assert.equal(cancelled, true);
  await assert.rejects(generator.generate(input, signal), /IMAGE_GENERATION_RESPONSE_INVALID/u);
  assert.equal(requests, 2);
});

test('rejects noncanonical base64, multiple images and mismatched dimensions', async () => {
  const png = createCanvas(256, 256).toBuffer('image/png');
  const encoded = png.toString('base64');
  const different = createCanvas(264, 256).toBuffer('image/png').toString('base64');
  // Extra padding can be accepted by Buffer.from even though it is invalid.
  for (const images of [[encoded + '===='], [encoded, encoded], [different], ['AAAA']]) {
    const generator = createLocalImageGenerator('http://127.0.0.1:7860', (async () => Response.json({ images })) as typeof fetch);
    assert.ok(generator.configured);
    await assert.rejects(generator.generate(input, new AbortController().signal), /IMAGE_GENERATION_RESPONSE_INVALID/u);
  }
});

test('pre-aborted and invalid requests never contact the local provider', async () => {
  let calls = 0;
  const generator = createLocalImageGenerator('http://127.0.0.1:7860', (async () => {
    calls++; throw new Error('unreachable');
  }) as typeof fetch);
  assert.ok(generator.configured);
  const controller = new AbortController(); controller.abort(new Error('cancelled'));
  await assert.rejects(generator.generate(input, controller.signal), /cancelled/u);
  for (const invalid of [{ ...input, prompt: '\u0000bad' }, { ...input, prompt: ' ' },
    { ...input, width: 257 }, { ...input, steps: 51 }, { ...input, seed: -1 }]) {
    await assert.rejects(generator.generate(invalid, new AbortController().signal), /IMAGE_GENERATION_INPUT_INVALID/u);
  }
  assert.equal(calls, 0);
});

test('response validation uses the dimensions sent even if the caller mutates its request', async () => {
  const png = createCanvas(256, 256).toBuffer('image/png');
  let complete!: (response: Response) => void;
  const generator = createLocalImageGenerator('http://127.0.0.1:7860', (() =>
    new Promise<Response>(resolve => { complete = resolve; })) as typeof fetch);
  assert.ok(generator.configured);
  const request = { ...input };
  const result = generator.generate(request, new AbortController().signal);
  request.width = 512;
  complete(Response.json({ images: [png.toString('base64')] }));
  const image = await result;
  assert.equal(image.width, 256);
  assert.equal(image.height, 256);
});
