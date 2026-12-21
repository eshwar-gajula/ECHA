import assert from 'node:assert/strict';
import test from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

test('published visual artifact contracts match protected export routes', async () => {
  const store = new Store(':memory:');
  const token = 'visual-contract-test-token-32-characters';
  const models = new ModelRegistry([]);
  const app = createApi(store, token, models, undefined, new Harness(store, models));
  const project = store.createProject('Visual contract');
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const chart = { type: 'bar', title: 'Sales', labels: ['Jan'], series: [{ name: 'Revenue', values: [5] }] };
  const diagram = { title: 'Flow', nodes: [{ id: 'a', label: 'Start' }, { id: 'b', label: 'End' }], edges: [{ from: 'a', to: 'b' }] };
  try {
    const doc = await (await app.request('/v1/openapi.json', { headers })).json() as any;
    const base = '/v1/projects/{projectId}/artifacts';
    for (const [kind, value] of [['charts', chart], ['diagrams', diagram]] as const) {
      for (const format of ['svg', 'png'] as const) {
        const route = doc.paths[`${base}/${kind}/export.${format}`];
        const schema = route.post.requestBody.content['application/json'].schema;
        assert.equal(Value.Check(schema, value), true);
        assert.equal(Value.Check(schema, { ...value, unexpected: true }), false);
        assert.equal(Value.Check(schema, { ...value, title: '\u0001bad' }), false);
        const mime = format === 'svg' ? 'image/svg+xml' : 'image/png';
        assert.equal(route.post.responses[200].content[mime].schema.format, 'binary');
        const url = `/v1/projects/${project.id}/artifacts/${kind}/export.${format}`;
        const request = { method: 'POST', headers, body: JSON.stringify(value) };
        assert.equal((await app.request(url, { ...request, headers: { 'content-type': 'application/json' } })).status, 401);
        const result = await app.request(url, request);
        assert.equal(result.status, 200);
        assert.ok(result.headers.get('content-type')?.startsWith(mime));
      }
    }
    const scan = doc.paths[`${base}/{artifactId}/versions/{version}/secret-scan`];
    assert.equal(scan.post.operationId, 'scanProjectArtifactVersionForSecrets');
    assert.ok(scan.post.responses[409]);
    assert.equal(scan.parameters[2].schema.maximum, 1_000_000);
  } finally { store.close(); }
});
