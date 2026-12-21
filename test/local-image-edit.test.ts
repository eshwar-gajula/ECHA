import assert from 'node:assert/strict';
import test from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { createLocalImageEditor } from '../src/local-image-edit.js';
import { inspectLocalImage } from '../src/local-image-transform.js';

const canvas = createCanvas(256, 256);
const png = canvas.toBuffer('image/png', { title: 'private metadata' });
const source = canvas.toBuffer('image/jpeg', { title: 'private metadata' });
const input = { source, prompt: 'Add a small tree', width: 256, height: 256, steps: 12, denoising: 0.6, seed: 17 };

test('editor is opt-in and rejects non-loopback or credential-bearing endpoints', () => {
  assert.equal(createLocalImageEditor(undefined).configured, false);
  for (const url of ['http://localhost:7860', 'http://127.0.0.1@evil.test', 'http://127.0.0.1:0',
    'https://127.0.0.1', 'http://127.0.0.1/api', 'http://127.0.0.1?x=1', 'http://192.168.1.1']) {
    assert.throws(() => createLocalImageEditor(url), /IMAGE_EDITOR_CONFIG_INVALID/u);
  }
  assert.equal(createLocalImageEditor('http://[::1]:7860').configured, true);
});

test('editor sends one sanitized PNG and fixed img2img options and validates returned pixels', async () => {
  let request: { url: string; init?: RequestInit } | undefined;
  const editor = createLocalImageEditor('http://127.0.0.1:7860', (async (url, init) => {
    request = { url: String(url), init };
    return Response.json({ images: [png.toString('base64')], info: 'private provider metadata' });
  }) as typeof fetch);
  assert.ok(editor.configured);
  const result = await editor.edit(input, new AbortController().signal);
  assert.equal(request?.url, 'http://127.0.0.1:7860/sdapi/v1/img2img');
  assert.equal(request?.init?.redirect, 'error'); assert.equal(request?.init?.credentials, 'omit');
  const body = JSON.parse(String(request?.init?.body)) as Record<string, unknown>;
  const images = body.init_images as string[];
  assert.equal(images.length, 1);
  const sanitized = Buffer.from(images[0]!, 'base64');
  assert.deepEqual(inspectLocalImage(sanitized), { format: 'png', width: 256, height: 256 });
  assert.doesNotMatch(sanitized.toString('latin1'), /private metadata/u);
  assert.deepEqual({ ...body, init_images: undefined }, { init_images: undefined, prompt: input.prompt, width: 256, height: 256,
    steps: 12, denoising_strength: 0.6, seed: 17, batch_size: 1, n_iter: 1, include_init_images: false,
    send_images: true, save_images: false });
  assert.deepEqual(inspectLocalImage(result.bytes), { format: 'png', width: 256, height: 256 });
  assert.doesNotMatch(Buffer.from(result.bytes).toString('latin1'), /private metadata/u);
});

test('editor rejects malformed inputs, bad outputs and provider errors without exposing details', async () => {
  let calls = 0;
  const editor = createLocalImageEditor('http://127.0.0.1:7860', (async () => {
    calls++; return Response.json({ images: ['AAAA'] });
  }) as typeof fetch);
  assert.ok(editor.configured);
  const signal = new AbortController().signal;
  for (const value of [{ ...input, denoising: NaN }, { ...input, denoising: 1.1 }, { ...input, steps: 51 },
    { ...input, width: 257 }, { ...input, source: Buffer.from('<svg/>') }, { ...input, prompt: '' }]) {
    await assert.rejects(editor.edit(value, signal), /IMAGE_EDIT_INPUT_INVALID/u);
  }
  assert.equal(calls, 0);
  await assert.rejects(editor.edit(input, signal), /IMAGE_EDIT_RESPONSE_INVALID/u);
  const failing = createLocalImageEditor('http://127.0.0.1:7860', (async () => { throw new Error('private detail'); }) as typeof fetch);
  assert.ok(failing.configured);
  await assert.rejects(failing.edit(input, signal), /^Error: IMAGE_EDITOR_UNAVAILABLE$/u);
});

test('editor cancels in-flight work and rejects overlapping edits', async () => {
  let reachedProvider!: () => void;
  const reached = new Promise<void>(resolve => { reachedProvider = resolve; });
  const editor = createLocalImageEditor('http://127.0.0.1:7860', (() => { reachedProvider(); return new Promise(() => {}); }) as typeof fetch);
  assert.ok(editor.configured);
  const controller = new AbortController();
  const pending = editor.edit(input, controller.signal);
  await reached;
  await assert.rejects(editor.edit(input, new AbortController().signal), /IMAGE_EDIT_BUSY/u);
  controller.abort(new Error('cancelled'));
  await assert.rejects(pending, /cancelled/u);
});

test('editor snapshots source and options before asynchronous decoding', async () => {
  const original = Uint8Array.from(source);
  const request = { ...input, source: original };
  let payload: Record<string, unknown> | undefined;
  const editor = createLocalImageEditor('http://127.0.0.1:7860', (async (_url, init) => {
    payload = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({ images: [png.toString('base64')] });
  }) as typeof fetch);
  assert.ok(editor.configured);
  const result = editor.edit(request, new AbortController().signal);
  original.fill(0); request.width = 512; request.prompt = 'Changed after submission';
  assert.equal((await result).width, 256);
  assert.equal(payload?.width, 256);
  assert.equal(payload?.prompt, input.prompt);
  assert.equal((payload?.init_images as string[]).length, 1);
});

test('editor rejects redirected, oversized, malformed and mismatched responses and cancels bodies', async () => {
  const signal = new AbortController().signal;
  for (const headers of [
    { 'content-type': 'text/html' },
    { 'content-type': 'application/json', 'content-length': '11500001' },
    { 'content-type': 'application/json', 'content-length': 'bad' }
  ]) {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({ cancel() { cancelled = true; } });
    const editor = createLocalImageEditor('http://127.0.0.1:7860', (async () => new Response(stream, { headers })) as typeof fetch);
    assert.ok(editor.configured);
    await assert.rejects(editor.edit(input, signal), /IMAGE_EDIT_RESPONSE_INVALID/u);
    assert.equal(cancelled, true);
  }
  for (const images of [[png.toString('base64') + '===='], [png.toString('base64'), png.toString('base64')],
    [createCanvas(264, 256).toBuffer('image/png').toString('base64')]]) {
    const editor = createLocalImageEditor('http://127.0.0.1:7860', (async () => Response.json({ images })) as typeof fetch);
    assert.ok(editor.configured);
    await assert.rejects(editor.edit(input, signal), /IMAGE_EDIT_RESPONSE_INVALID/u);
  }
  let cancelled = false;
  const response = new Response(new ReadableStream<Uint8Array>({ cancel() { cancelled = true; } }),
    { headers: { 'content-type': 'application/json' } });
  Object.defineProperty(response, 'redirected', { value: true });
  const redirected = createLocalImageEditor('http://127.0.0.1:7860', (async () => response) as typeof fetch);
  assert.ok(redirected.configured);
  await assert.rejects(redirected.edit(input, signal), /IMAGE_EDIT_RESPONSE_INVALID/u);
  assert.equal(cancelled, true);
});

test('cancellation while reading a provider stream releases the slot', async () => {
  let reading!: () => void, cancelled = false, calls = 0;
  const started = new Promise<void>(resolve => { reading = resolve; });
  const stream = new ReadableStream<Uint8Array>({ pull() { reading(); }, cancel() { cancelled = true; } }, { highWaterMark: 0 });
  const editor = createLocalImageEditor('http://127.0.0.1:7860', (async () => {
    calls++;
    return calls === 1 ? new Response(stream, { headers: { 'content-type': 'application/json' } })
      : Response.json({ images: ['AAAA'] });
  }) as typeof fetch);
  assert.ok(editor.configured);
  const controller = new AbortController();
  const pending = editor.edit(input, controller.signal);
  await started;
  controller.abort(new Error('cancelled'));
  await assert.rejects(pending, /cancelled/u);
  assert.equal(cancelled, true);
  await assert.rejects(editor.edit(input, new AbortController().signal), /IMAGE_EDIT_RESPONSE_INVALID/u);
  assert.equal(calls, 2);
});

test('streamed response size is bounded even without a content length', async () => {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array(11_500_001)); },
    cancel() { cancelled = true; }
  });
  const editor = createLocalImageEditor('http://127.0.0.1:7860', (async () =>
    new Response(stream, { headers: { 'content-type': 'application/json' } })) as typeof fetch);
  assert.ok(editor.configured);
  await assert.rejects(editor.edit(input, new AbortController().signal), /IMAGE_EDIT_RESPONSE_INVALID/u);
  assert.equal(cancelled, true);
});

test('invalid source and pre-aborted requests never contact the provider', async () => {
  let calls = 0;
  const editor = createLocalImageEditor('http://127.0.0.1:7860', (async () => {
    calls++; throw new Error('private');
  }) as typeof fetch);
  assert.ok(editor.configured);
  const controller = new AbortController(); controller.abort(new Error('cancelled'));
  await assert.rejects(editor.edit(input, controller.signal), /cancelled/u);
  await assert.rejects(editor.edit({ ...input, source: new Uint8Array(8 * 1024 * 1024 + 1) },
    new AbortController().signal), /IMAGE_EDIT_INPUT_INVALID/u);
  await assert.rejects(editor.edit({ ...input, source: Buffer.from('<svg/>') },
    new AbortController().signal), /IMAGE_EDIT_INPUT_INVALID/u);
  assert.equal(calls, 0);
});
