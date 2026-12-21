import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { createApi } from '../src/api.js';
import { ModelRegistry } from '../src/models.js';
import { ProjectImageAssets } from '../src/project-image-assets.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';
import { Store } from '../src/storage.js';

test('analyzes only the scoped image with an explicitly selected verified local vision model', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const project = store.createProject('First'), other = store.createProject('Other');
  const canvas = createCanvas(32, 32); canvas.getContext('2d').fillRect(0, 0, 32, 32);
  const image = await new ProjectImageAssets(store.db).save(project.id, 'Image', canvas.toBuffer('image/png'), 'save-image', new AbortController().signal);
  const calls: Array<{ url: string; body: any }> = []; let output = 'A dark square.';
  const registry = new ModelRegistry([{ id: 'local-ollama', kind: 'local', baseUrl: 'http://127.0.0.1:12345/v1' }],
    (async (input, init) => {
      const url = String(input), body = init?.body ? JSON.parse(String(init.body)) : undefined; calls.push({ url, body });
      if (url.endsWith('/api/tags')) return Response.json({ models: [{ name: 'vision-model' }] });
      if (url.endsWith('/api/show')) return Response.json({ capabilities: ['vision', 'completion'] });
      if (url.endsWith('/api/chat')) return Response.json({ message: { content: output }, done: true });
      return Response.json({ data: [] });
    }) as typeof fetch);
  const api = createApi(store, token, registry), headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const path = `/v1/projects/${project.id}/image-assets/${image.asset.id}/analyze`;
  const input = { model: 'vision-model', providerId: 'local-ollama', prompt: 'What is visible?', consent: true };
  const post = (url: string, body: unknown) => api.request(url, { method: 'POST', headers, body: JSON.stringify(body) });
  try {
    assert.equal((await post(path, { ...input, consent: false })).status, 400);
    assert.equal((await post(path + '?unexpected=1', input)).status, 400);
    assert.equal((await api.request(path, { method: 'POST', headers: { ...headers, 'content-type': 'text/plain' }, body: JSON.stringify(input) })).status, 400);
    assert.equal((await post(path, { ...input, prompt: 'x'.repeat(5000) })).status, 413);
    assert.equal((await post(path.replace(project.id, other.id), input)).status, 404);
    assert.equal(calls.filter(c => c.url.endsWith('/api/chat')).length, 0);
    const response = await post(path, input);
    assert.equal(response.status, 200, await response.clone().text());
    assert.deepEqual(await response.json(), { text: 'A dark square.', model: 'vision-model', providerId: 'local-ollama', kind: 'local', imageSha256: image.asset.sha256 });
    const chat = calls.find(c => c.url.endsWith('/api/chat'))!;
    assert.equal(chat.body.stream, false); assert.equal(chat.body.messages[1].images.length, 1);
    assert.equal(chat.body.messages[1].content, 'What is visible?');
    assert.match(chat.body.messages[0].content, /untrusted visual data/u);
    assert.equal((await post(path, { ...input, providerId: 'cloud' })).status, 503);
    assert.equal((await post(path, { ...input, prompt: '\u202eunsafe' })).status, 400);
    assert.equal(calls.filter(c => c.url.endsWith('/api/chat')).length, 1);
    output = `token=${randomBytes(16).toString('hex')}`;
    assert.equal((await (await post(path, input)).json() as { text: string }).text, 'token=[REDACTED]');
    output = 'x'.repeat(12_001);
    assert.equal((await post(path, input)).status, 502);
    output = '';
    const empty = await post(path, input);
    assert.equal(empty.status, 502);
    assert.deepEqual(await empty.json(), { error: 'LOCAL_VISION_INVALID_RESPONSE' });
    const aborted = new AbortController(); aborted.abort();
    assert.equal((await api.request(path, { method: 'POST', headers, body: JSON.stringify(input), signal: aborted.signal })).status, 408);
    const paths = generateGatewayOpenApi().paths as Record<string, any>;
    assert.equal(paths['/v1/projects/{projectId}/image-assets/{imageId}/analyze'].post.operationId, 'analyzeProjectImage');
  } finally { await api.dispose(); registry.dispose(); store.close(); }
});
