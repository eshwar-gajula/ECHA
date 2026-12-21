import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModelRegistry, type ProviderConfig } from '../src/models.js';
import type { VisionImage } from '../src/ollama-vision.js';

const config: ProviderConfig = { id: 'ollama', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1',
  modelCapabilities: { 'declared-only': { capabilities: ['vision'] } } };
const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
const image: VisionImage = { mediaType: 'image/png', bytes: pngBytes };

test('local vision excludes cloud aliases and rechecks locality before sending image bytes', async () => {
  let remote = false;
  const chatCalls: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === '/api/tags') return json({ models: [{ name: 'vision' }, { name: 'vision:cloud' }, { name: 'proxy', remote_host: 'https://example.org' }] });
    if (path === '/api/show') {
      assert.equal(JSON.parse(String(init?.body)).model ?? JSON.parse(String(init?.body)).name, 'vision');
      return json({ capabilities: ['vision'], ...(remote ? { remote_model: 'remote' } : {}) });
    }
    if (path === '/api/chat') chatCalls.push(path);
    return json({});
  };
  const registry = new ModelRegistry([config], fetcher);
  assert.deepEqual((await registry.discoverLocalVisionModels()).map(model => model.id), ['vision']);
  remote = true;
  await assert.rejects(registry.chatWithVision('local-only', [{ role: 'user', content: 'Inspect' }], [image], 'vision', 'ollama'), /LOCAL_VISION_UNAVAILABLE/u);
  await assert.rejects(registry.streamChatWithVision('local-only', [{ role: 'user', content: 'Inspect' }], [image], 'vision', 'ollama'), /LOCAL_VISION_UNAVAILABLE/u);
  assert.deepEqual(chatCalls, []);
});

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

test('local vision discovery trusts only live Ollama capabilities and refuses non-loopback endpoints', async () => {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input)); calls.push(url.pathname);
    if (url.pathname === '/api/tags') return json({ models: [{ name: 'declared-only' }, { name: 'qwen3-vl:2b' }, { name: 'missing-capability' }] });
    if (url.pathname === '/api/show') {
      const request = JSON.parse(String(init?.body ?? '{}')) as { name?: string };
      return json(request.name === 'qwen3-vl:2b' ? { capabilities: ['completion', 'vision'] } : { capabilities: ['completion'] });
    }
    return json({});
  };
  const registry = new ModelRegistry([config, { id: 'remote-local', kind: 'local', baseUrl: 'https://models.example/v1' }], fetcher);
  const models = await registry.discoverLocalVisionModels(true);
  assert.deepEqual(models.map(model => model.id), ['qwen3-vl:2b'], 'a model-name/config declaration does not prove image support');
  assert.equal(models[0]?.capabilitySource, 'ollama-api-show');
  assert.equal(models[0]?.providerId, 'ollama');
  assert.ok(models[0]?.verifiedAt);
  assert.equal(calls.every(path => path.startsWith('/api/')), true);
  assert.equal(calls.includes('/v1/models'), false, 'vision discovery never probes a gateway model catalog');
});

test('local vision streams actual Ollama NDJSON as ECHA-compatible SSE and attaches bytes only to latest user turn', async () => {
  let chatPayload: Record<string, unknown> | undefined;
  let chatUrl = '';
  let redirectMode = '';
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === '/api/tags') return json({ models: [{ name: 'qwen3-vl:2b' }] });
    if (url.pathname === '/api/show') return json({ capabilities: ['completion', 'tools', 'vision'] });
    if (url.pathname === '/api/chat') {
      chatUrl = url.toString();
      redirectMode = init?.redirect ?? '';
      chatPayload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({ start(controller) {
        controller.enqueue(encoder.encode('{"message":{"role":"assistant","content":"The circle is "},"done":false}\n'));
        controller.enqueue(encoder.encode('{"message":{"role":"assistant","content":"blue."},"done":false}\n'));
        controller.enqueue(encoder.encode('{"message":{"role":"assistant","content":" final."},"done":true}\n'));
        controller.close();
      } });
      return new Response(body, { headers: { 'content-type': 'application/x-ndjson' } });
    }
    throw new Error(`Unexpected provider request: ${url.pathname}`);
  };
  const registry = new ModelRegistry([config], fetcher);
  const messages = [
    { role: 'user', content: 'Older image question.' },
    { role: 'assistant', content: 'Earlier reply.' },
    { role: 'user', content: 'What color is the circle?' }
  ];
  await assert.rejects(registry.streamChatWithVision('cloud-assisted', messages, [image], 'qwen3-vl:2b', 'ollama'),
    /VISION_REQUIRES_LOCAL_ONLY/);
  assert.equal(chatPayload, undefined, 'cloud-assisted mode is rejected before sending image bytes');

  const stream = await registry.streamChatWithVision('local-only', messages, [image], 'qwen3-vl:2b', 'ollama');
  const sse = await stream.text();
  assert.match(chatUrl, /^http:\/\/127\.0\.0\.1:11411\/api\/chat$/);
  assert.equal(redirectMode, 'error');
  assert.match(sse, /The circle is /);
  assert.match(sse, /blue\./);
  assert.match(sse, /final\./, 'Content on Ollama terminal frames must be preserved.');
  assert.match(sse, /data: \[DONE\]/);
  assert.ok(chatPayload);
  const payloadMessages = chatPayload.messages as Array<Record<string, unknown>>;
  assert.equal(payloadMessages[0]?.images, undefined);
  assert.equal(payloadMessages[1]?.images, undefined);
  assert.deepEqual(payloadMessages[2]?.images, [Buffer.from(pngBytes).toString('base64')]);
  assert.equal(payloadMessages[2]?.content, 'What color is the circle?');
});

test('vision requests reject malformed or excessive images before inference and never fall back to a text or cloud route', async () => {
  const calls: string[] = [];
  const fetcher: typeof fetch = async input => {
    const url = new URL(String(input)); calls.push(url.pathname);
    if (url.pathname === '/api/tags') return json({ models: [{ name: 'vision' }] });
    if (url.pathname === '/api/show') return json({ capabilities: ['vision'] });
    if (url.pathname === '/api/chat') return json({ message: { role: 'assistant', content: 'unexpected' } }, 500);
    return json({ data: [{ id: 'vision' }] });
  };
  const registry = new ModelRegistry([config], fetcher);
  const badImage: VisionImage = { mediaType: 'image/png', bytes: new Uint8Array([1, 2, 3]) };
  await assert.rejects(registry.streamChatWithVision('local-only', [{ role: 'user', content: 'inspect' }], [badImage]),
    /VISION_IMAGE_LIMIT_OR_FORMAT/);
  assert.equal(calls.includes('/api/chat'), false);
  await assert.rejects(registry.chatWithVision('local-only', [{ role: 'user', content: 'inspect' }], [image, image, image, image, image]),
    /VISION_IMAGE_LIMIT_OR_FORMAT/);
  assert.equal(calls.includes('/api/chat'), false);
  await assert.rejects(registry.streamChatWithVision('local-only', [{ role: 'user', content: 'inspect' }], [image]),
    /LOCAL_VISION_HTTP_500/);
  assert.equal(calls.includes('/v1/chat/completions'), false, 'a vision failure is reported without retrying through a text route');
});

test('pre-cancelled local vision discovery does not contact Ollama', async () => {
  let called = false;
  const fetcher: typeof fetch = async () => { called = true; return json({ models: [] }); };
  const registry = new ModelRegistry([config], fetcher);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(registry.discoverLocalVisionModels(true, controller.signal));
  assert.equal(called, false);
});

test('vision streams reject empty and truncated upstream responses instead of reporting completion', async () => {
  for (const frames of [
    ['{"message":{"content":""},"done":true}\n'],
    ['{"message":{"content":"Partial observation"},"done":false}\n']
  ]) {
    const fetcher: typeof fetch = async input => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/tags') return json({ models: [{ name: 'vision' }] });
      if (path === '/api/show') return json({ capabilities: ['vision'] });
      if (path === '/api/chat') return new Response(frames.join(''), { headers: { 'content-type': 'application/x-ndjson' } });
      throw new Error('Unexpected request');
    };
    const registry = new ModelRegistry([config], fetcher);
    try {
      const response = await registry.streamChatWithVision('local-only', [{ role: 'user', content: 'Describe the image.' }], [image]);
      await assert.rejects(response.text(), /LOCAL_VISION_STREAM_(EMPTY|INCOMPLETE)/u);
    } finally { registry.dispose(); }
  }
});
