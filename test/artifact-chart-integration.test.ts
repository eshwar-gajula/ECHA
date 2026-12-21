import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { renderArtifactChart } from '../src/artifact-chart.js';
import { Store } from '../src/storage.js';

test('authenticated chart export returns exact safe SVG without persisting project data', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const api = createApi(store, token);
  try {
    const project = store.createProject('Chart workspace'), other = store.createProject('Other workspace');
    const before = store.events(project.id), otherBefore = store.events(other.id);
    const chart = { type: 'line', title: '<script>Example</script>', labels: ['One', 'Two'], series: [{ name: 'Values', values: [-2, 7] }] };
    const path = `/v1/projects/${project.id}/artifacts/charts/export.svg`;
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const post = (url: string, body: unknown = chart) => api.request(url, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal((await api.request(path, { method: 'POST', body: JSON.stringify(chart) })).status, 401);
    assert.equal((await post('/v1/projects/missing/artifacts/charts/export.svg')).status, 404);
    assert.equal((await post(path, { ...chart, extra: true })).status, 400);
    const response = await post(path);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^image\/svg\+xml/u);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.match(response.headers.get('content-security-policy') ?? '', /sandbox/u);
    const svg = await response.text();
    assert.equal(svg, renderArtifactChart(chart).svg);
    assert.doesNotMatch(svg, /<script>/u);
    assert.deepEqual(store.events(project.id), before);
    assert.deepEqual(store.events(other.id), otherBefore);
  } finally { api.dispose(); store.close(); }
});
