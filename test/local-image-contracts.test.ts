import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createCanvas } from '@napi-rs/canvas';
import { createApi } from '../src/api.js';
import { localImageEditOptionsSchema, localImageGenerationInputSchema, localImageOpenApiPaths, localImageStatusSchema } from '../src/local-image-contracts.js';
import { createLocalImageGenerationApi } from '../src/local-image-generation-api.js';
import { createLocalImageGenerator } from '../src/local-image-generation.js';
import { Store } from '../src/storage.js';
import { Store } from '../src/storage.js';

test('image contracts bound dimensions, prompts, steps, seeds and edit strength', () => {
  const valid = { prompt: 'A tree\nby a river', width: 256, height: 1024, steps: 12 };
  assert.equal(Value.Check(localImageGenerationInputSchema, valid), true);
  assert.equal(Value.Check(localImageEditOptionsSchema, { ...valid, denoising: 0.5 }), true);
  for (const change of [{ width: 257 }, { height: 1032 }, { steps: 51 }, { seed: -1 }, { prompt: '\0' },
    { prompt: '  ' }, { prompt: 'x'.repeat(2001) }, { extra: true }]) {
    assert.equal(Value.Check(localImageGenerationInputSchema, { ...valid, ...change }), false);
  }
  assert.equal(Value.Check(localImageEditOptionsSchema, { ...valid, denoising: 1.01 }), false);
});

test('documented image generation response matches the actual PNG handler with a test provider', async () => {
  const png = createCanvas(256, 256).toBuffer('image/png');
  const generator = createLocalImageGenerator('http://127.0.0.1:7860',
    (async () => Response.json({ images: [png.toString('base64')] })) as typeof fetch);
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Image');
    const app = createLocalImageGenerationApi(store, generator);
    const response = await app.request(`/v1/projects/${project.id}/images/generate`, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'Landscape', width: 256, height: 256, steps: 1 }) });
    const contract = localImageOpenApiPaths['/v1/projects/{projectId}/images/generate'].post.responses[200];
    assert.equal(response.status, 200);
    assert.ok(contract.content[response.headers.get('content-type') as 'image/png']);
    for (const name of ['x-image-width', 'x-image-height'] as const) {
      assert.equal(Value.Check(contract.headers[name].schema, Number(response.headers.get(name))), true);
    }
    assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  } finally { store.close(); }
});

test('image API documentation describes binary and multipart contracts and routes require authentication', async () => {
  const store = new Store(':memory:');
  const token = 'image-contract-test-'.repeat(3);
  const app = createApi(store, token);
  try {
    const project = store.createProject('Image contracts');
    const root = `/v1/projects/${project.id}/images`;
    const doc = await (await app.request('/v1/openapi.json', { headers: { authorization: `Bearer ${token}` } })).json() as any;
    for (const path of Object.keys(localImageOpenApiPaths)) assert.ok(doc.paths[path], `Missing published path ${path}`);
    for (const [suffix, method] of [['/generation/status', 'GET'], ['/generate', 'POST'], ['/edit/status', 'GET'], ['/edit', 'POST']] as const) {
      assert.equal((await app.request(root + suffix, { method })).status, 401);
    }
    for (const suffix of ['/generation/status', '/edit/status']) {
      const response = await app.request(root + suffix, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(response.status, 200);
      assert.equal(Value.Check(localImageStatusSchema, await response.json()), true);
    }
    const generate = localImageOpenApiPaths['/v1/projects/{projectId}/images/generate'].post;
    const edit = localImageOpenApiPaths['/v1/projects/{projectId}/images/edit'].post;
    assert.equal(generate.requestBody.content['application/json'].schema, localImageGenerationInputSchema);
    assert.equal(generate.responses[200].content['image/png'].schema.format, 'binary');
    assert.ok(edit.requestBody.content['multipart/form-data'].schema.properties.source);
    assert.ok(edit.responses[503]);
    const invalid = await app.request(root + '/generate', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'test', width: 257, height: 256, steps: 1 }) });
    assert.equal(invalid.status, 400);
  } finally { app.dispose(); store.close(); }
});
