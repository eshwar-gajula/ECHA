import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { createApi } from '../dist/api.js';
import { ModelRegistry } from '../dist/models.js';
import { Store } from '../dist/storage.js';

const ollamaUrl = process.env.ECHA_OLLAMA_URL ?? 'http://127.0.0.1:11411/v1';
const model = process.env.ECHA_VISION_MODEL ?? 'qwen3-vl:2b';
const token = `vision-verification-${crypto.randomUUID()}-token`;
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
const store = new Store(':memory:');
const registry = new ModelRegistry([{ id: 'ollama', kind: 'local', baseUrl: ollamaUrl }]);
const app = createApi(store, token, registry);

try {
  const project = store.createProject('Local vision acceptance');
  const conversation = store.createConversation(project.id, 'Shape color test');
  const canvas = createCanvas(512, 512);
  const context = canvas.getContext('2d');
  context.fillStyle = '#1769aa'; context.fillRect(0, 0, 512, 512);
  context.fillStyle = '#e63946'; context.beginPath(); context.arc(256, 256, 118, 0, Math.PI * 2); context.fill();
  context.fillStyle = '#ffca3a'; context.beginPath(); context.moveTo(90, 90); context.lineTo(170, 90); context.lineTo(130, 160); context.closePath(); context.fill();
  const png = canvas.toBuffer('image/png');
  const upload = await app.request(`/v1/projects/${project.id}/conversations/${conversation.id}/attachments`, {
    method: 'POST', headers: { ...headers, 'idempotency-key': 'vision-image-upload' },
    body: JSON.stringify({ name: 'colored-shapes.png', contentBase64: png.toString('base64') })
  });
  if (upload.status !== 201) throw new Error(`Actual local OCR upload failed with HTTP ${upload.status}: ${await upload.text()}`);
  const attachment = (await upload.json()).attachment;
  const saved = await app.request(`/v1/projects/${project.id}/conversations/${conversation.id}/messages`, {
    method: 'POST', headers: { ...headers, 'idempotency-key': 'vision-user-message' },
    body: JSON.stringify({ role: 'user', content: 'What color is the centered circle, and what color is the background?', attachmentIds: [attachment.id] })
  });
  assert.equal(saved.status, 201, `Could not bind image to the user message: HTTP ${saved.status}`);
  const userMessage = await saved.json();
  const available = await app.request('/v1/vision/models', { headers });
  assert.equal(available.status, 200);
  const localModels = (await available.json()).models;
  assert.ok(localModels.some(item => item.id === model && item.providerId === 'ollama'),
    `${model} did not pass live Ollama /api/show vision capability verification`);

  const startedAt = performance.now();
  const response = await app.request('/v1/chat/stream', {
    method: 'POST', headers,
    body: JSON.stringify({ projectId: project.id, conversationId: conversation.id, userMessageId: userMessage.id,
      privacy: 'local-only', model, providerId: 'ollama',
      messages: [{ role: 'user', content: 'What color is the centered circle, and what color is the background?' }] })
  });
  if (response.status !== 200) throw new Error(`Actual local vision request failed with HTTP ${response.status}: ${await response.text()}`);
  assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/i);
  const stream = await response.text();
  const answer = stream.split(/\r?\n/).filter(line => line.startsWith('data: ')).flatMap(line => {
    const value = line.slice(6);
    if (value === '[DONE]') return [];
    try {
      const event = JSON.parse(value);
      return event.choices?.map(choice => choice.delta?.content ?? '').filter(Boolean) ?? [];
    } catch { return []; }
  }).join('');
  const durationMs = Math.round(performance.now() - startedAt);
  const normalized = answer.toLowerCase();
  assert.match(normalized, /red/, `The actual model did not identify the red circle. Answer: ${answer.slice(0, 500)}`);
  assert.match(normalized, /blue/, `The actual model did not identify the blue background. Answer: ${answer.slice(0, 500)}`);
  assert.equal(stream.includes(png.toString('base64')), false, 'The response stream must never include source image bytes');
  console.log(JSON.stringify({
    result: 'passed',
    provider: 'loopback Ollama',
    model,
    capabilityEvidence: 'live /api/show capabilities includes vision',
    upload: 'authenticated PNG attachment, local Tesseract OCR, persisted user-message binding',
    inference: 'real local image understanding through authenticated ECHA streaming chat',
    responseContainsExpectedVisualFacts: true,
    sourceImageReturnedToClient: false,
    latencyMs: durationMs,
    answerExcerpt: answer.slice(0, 200)
  }));
} finally {
  app.dispose();
  store.close();
}
