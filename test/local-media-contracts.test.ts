import assert from 'node:assert/strict';
import test from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

test('local media OpenAPI matches authenticated dataset and video routes', async () => {
  const store = new Store(':memory:'), models = new ModelRegistry([]);
  const token = 'local-media-contract-fixture-token-32';
  const app = createApi(store, token, models, undefined, new Harness(store, models));
  const project = store.createProject('Media contract');
  const headers = { authorization: `Bearer ${token}` };
  try {
    const doc = await (await app.request('/v1/openapi.json', { headers })).json() as any;
    const base = '/v1/projects/{projectId}';
    const dataset = doc.paths[`${base}/datasets/profile`].post;
    assert.ok(dataset.requestBody.content['text/csv']);
    assert.ok(dataset.requestBody.content['text/tab-separated-values']);
    assert.equal(dataset.parameters[0].required, true);
    const path = `/v1/projects/${project.id}`;
    const request = { method: 'POST', headers: { ...headers, 'content-type': 'text/csv' }, body: 'Name,Count\nA,2\nB,3' };
    assert.equal((await app.request(`${path}/datasets/profile?format=csv`, { ...request, headers: { 'content-type': 'text/csv' } })).status, 401);
    const result = await app.request(`${path}/datasets/profile?format=csv`, request);
    assert.equal(result.status, 200);
    assert.equal(Value.Check(dataset.responses[200].content['application/json'].schema, await result.json()), true);
    const status = await app.request(`${path}/video/frames/status`, { headers });
    assert.equal(status.status, 200);
    assert.equal(Value.Check(doc.paths[`${base}/video/frames/status`].get.responses[200].content['application/json'].schema, await status.json()), true);
    const video = doc.paths[`${base}/video/frames`].post;
    assert.ok(video.requestBody.content['video/mp4']);
    assert.equal(video.responses[200].content['image/png'].schema.format, 'binary');
    assert.equal((await app.request(`${path}/video/frames?seconds=-1`, { method: 'POST', headers: { ...headers, 'content-type': 'video/mp4' }, body: 'invalid' })).status, 400);
  } finally { app.dispose(); store.close(); }
});
