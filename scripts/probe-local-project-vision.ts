import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { createCanvas } from '@napi-rs/canvas';
import { createApi } from '../src/api.js';
import { ModelRegistry } from '../src/models.js';
import { ProjectImageAssets } from '../src/project-image-assets.js';
import { Store } from '../src/storage.js';

// Explicit opt-in. The probe sends only a synthetic image to a loopback Ollama.
const endpoint = process.env.ECHA_PROBE_VISION_URL;
const model = process.env.ECHA_PROBE_VISION_MODEL;
if (!endpoint || !model || !/^http:\/\/(?:127\.0\.0\.1|\[::1\])(?::[1-9][0-9]{0,4})?(?:\/v1)?\/?$/u.test(endpoint) ||
    !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}$/u.test(model)) {
  throw new Error('Set ECHA_PROBE_VISION_URL and ECHA_PROBE_VISION_MODEL to an explicit loopback Ollama and model.');
}
const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
const registry = new ModelRegistry([{ id: 'local-vision-probe', kind: 'local', baseUrl: endpoint }]);
const app = createApi(store, token, registry);
try {
  const project = store.createProject('Synthetic vision probe'), other = store.createProject('Isolation');
  const canvas = createCanvas(256, 256), context = canvas.getContext('2d');
  context.fillStyle = '#ffffff'; context.fillRect(0, 0, 256, 256);
  context.fillStyle = '#ff0000'; context.fillRect(48, 48, 160, 160);
  const assets = new ProjectImageAssets(store.db);
  const saved = await assets.save(project.id, 'Synthetic red square', canvas.toBuffer('image/png'),
    'synthetic-image', new AbortController().signal);
  const selected = await registry.selectLocalVisionModel(model, 'local-vision-probe');
  if (!selected) throw new Error('LOCAL_VISION_MODEL_UNAVAILABLE');
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const path = `/v1/projects/${project.id}/image-assets/${saved.asset.id}/analyze`;
  const body = JSON.stringify({ model, providerId: selected.providerId, prompt: 'Describe the color and shape of the object in this image.', consent: true });
  const denied = await app.request(path.replace(project.id, other.id), { method: 'POST', headers, body });
  assert.equal(denied.status, 404);
  const start = performance.now();
  const response = await app.request(path, { method: 'POST', headers, body, signal: AbortSignal.timeout(180_000) });
  const elapsedMs = Math.round(performance.now() - start);
  if (response.status !== 200) throw new Error(`VISION_PROBE_HTTP_${response.status}`);
  const result = await response.json() as { text: string; model: string; kind: string; imageSha256: string };
  assert.equal(result.kind, 'local'); assert.equal(result.model, model); assert.equal(result.imageSha256, saved.asset.sha256);
  assert.ok(typeof result.text === 'string' && result.text.trim().length > 0);
  // Report the narrow semantic check without retaining provider output.
  const recognizedRed = /\bred\b/iu.test(result.text);
  const stream = await registry.streamChatWithVision('local-only', [
    { role: 'user', content: 'Describe the color and shape of the object in this image.' }
  ], [{ mediaType: 'image/png', bytes: assets.get(project.id, saved.asset.id)!.bytes }], model, selected.providerId, AbortSignal.timeout(180_000));
  const frames = (await stream.text()).split('\n').filter(line => line.startsWith('data: ')).map(line => line.slice(6));
  assert.equal(frames.at(-1), '[DONE]');
  const streamedText = frames.slice(0, -1).map(frame => {
    const item = JSON.parse(frame) as { choices?: Array<{ delta?: { content?: string } }> };
    return item.choices?.[0]?.delta?.content ?? '';
  }).join('');
  assert.ok(streamedText.trim().length > 0);
  console.log(JSON.stringify({ provider: 'local-ollama', actualInference: true, projectIsolation: true,
    imageHashMatched: true, recognizedRed, streaming: true, streamedRecognizedRed: /\bred\b/iu.test(streamedText), elapsedMs }));
  if (!recognizedRed || !/\bred\b/iu.test(streamedText)) process.exitCode = 1;
} finally { await app.dispose(); registry.dispose(); store.close(); }
