import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import type { ParsedDocument } from '../src/documents.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

const token = 'vision-api-test-token-long-enough-123';
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

test('scoped saved image bytes reach only the verified loopback vision route; cloud receives OCR text only', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Local image project');
  const conversation = store.createConversation(project.id, 'Image analysis');
  const canvas = createCanvas(80, 80);
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff'; context.fillRect(0, 0, 80, 80);
  context.fillStyle = '#1268d5'; context.beginPath(); context.arc(40, 40, 20, 0, Math.PI * 2); context.fill();
  const image = canvas.toBuffer('image/png');
  const parsed: ParsedDocument = { name: 'blue-circle.png', format: 'image', byteLength: image.byteLength,
    chunks: [{ index: 0, text: 'OCR found no text in this image.', references: [{ kind: 'image', image: 0 }] }] };
  const attachment = store.createConversationAttachment(project.id, conversation.id, image, parsed, 'vision-image').attachment;
  const saved = store.addMessage(project.id, conversation.id, 'user', 'What color is the shape?', 'message-with-image', undefined, [attachment.id]);
  const imageBase64 = image.toString('base64');
  let localVisionRequest: Record<string, unknown> | undefined;
  let cloudChatRequest: Record<string, unknown> | undefined;
  let localPixelDispatches = 0;

  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === 'http://127.0.0.1:11411' && url.pathname === '/api/tags') {
      return Response.json({ models: [{ name: 'qwen3-vl:2b' }] });
    }
    if (url.origin === 'http://127.0.0.1:11411' && url.pathname === '/api/show') {
      return Response.json({ capabilities: ['completion', 'tools', 'vision'] });
    }
    if (url.origin === 'http://127.0.0.1:11411' && url.pathname === '/api/chat') {
      localPixelDispatches += 1;
      localVisionRequest = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({ start(controller) {
        controller.enqueue(encoder.encode('{"message":{"role":"assistant","content":"The shape is blue."},"done":false}\n'));
        controller.enqueue(encoder.encode('{"message":{"role":"assistant","content":""},"done":true}\n'));
        controller.close();
      } });
      return new Response(body, { headers: { 'content-type': 'application/x-ndjson' } });
    }
    if (url.origin === 'http://127.0.0.1:11411' && url.pathname === '/v1/models') {
      return Response.json({ data: [{ id: 'qwen3-vl:2b' }] });
    }
    if (url.origin === 'https://gateway.example' && url.pathname === '/v1/models') {
      return Response.json({ data: [{ id: 'cloud-text' }] });
    }
    if (url.origin === 'https://gateway.example' && url.pathname === '/v1/chat/completions') {
      cloudChatRequest = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return Response.json({ choices: [{ message: { role: 'assistant', content: 'No words were found by OCR.' } }] });
    }
    throw new Error(`Unexpected model request ${url.origin}${url.pathname}`);
  };
  const registry = new ModelRegistry([
    { id: 'ollama', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' },
    { id: 'test-cloud', kind: 'cloud-gateway', baseUrl: 'https://gateway.example/v1', apiKey: 'test-only' }
  ], fetcher);
  const app = createApi(store, token, registry);
  try {
    const modelsResponse = await app.request('/v1/vision/models', { headers });
    assert.equal(modelsResponse.status, 200);
    const models = await modelsResponse.json() as { models: Array<{ id: string; capabilitySource: string; providerId: string }> };
    assert.deepEqual(models.models.map(model => ({ id: model.id, source: model.capabilitySource, provider: model.providerId })), [
      { id: 'qwen3-vl:2b', source: 'ollama-api-show', provider: 'ollama' }
    ]);

    const localResponse = await app.request('/v1/chat/stream', {
      method: 'POST', headers,
      body: JSON.stringify({ projectId: project.id, conversationId: conversation.id, userMessageId: saved.id,
        privacy: 'local-only', model: 'qwen3-vl:2b', providerId: 'ollama',
        messages: [{ role: 'user', content: 'Earlier question.' }, { role: 'assistant', content: 'Earlier response.' },
          { role: 'user', content: 'What color is the shape?' }] })
    });
    assert.equal(localResponse.status, 200);
    const localResponseText = await localResponse.text();
    assert.match(localResponseText, /The shape is blue\./);
    assert.equal(localPixelDispatches, 1);
    assert.ok(localVisionRequest);
    const visionMessages = localVisionRequest.messages as Array<Record<string, unknown>>;
    assert.equal(visionMessages.slice(0, -1).some(message => Object.hasOwn(message, 'images')), false,
      'only the exact latest saved user message receives bound image bytes');
    assert.deepEqual(visionMessages.at(-1)?.images, [imageBase64]);
    assert.ok(visionMessages.some(message => message.role === 'user' &&
      typeof message.content === 'string' && message.content.includes('provided to the selected, verified local vision-capable model')));
    assert.equal(localResponseText.includes(imageBase64), false, 'stream response never returns source image bytes');

    const cloudResponse = await app.request('/v1/chat', {
      method: 'POST', headers,
      body: JSON.stringify({ projectId: project.id, conversationId: conversation.id, userMessageId: saved.id,
        privacy: 'cloud-assisted', model: 'cloud-text', providerId: 'test-cloud',
        messages: [{ role: 'user', content: 'What color is the shape?' }] })
    });
    assert.equal(cloudResponse.status, 200, await cloudResponse.clone().text());
    assert.equal(localPixelDispatches, 1, 'cloud-assisted mode never sends pixels to the local vision route');
    assert.ok(cloudChatRequest);
    assert.doesNotMatch(JSON.stringify(cloudChatRequest), /images|image_url|data:image/);
    assert.match(JSON.stringify(cloudChatRequest), /OCR found no text/);
    assert.match(JSON.stringify(cloudChatRequest), /image pixels were not provided/);
    assert.equal(JSON.stringify(await cloudResponse.json()).includes(imageBase64), false);
  } finally { app.dispose(); store.close(); }
});
