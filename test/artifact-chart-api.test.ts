import assert from 'node:assert/strict';
import test from 'node:test';
import { createArtifactChartApi } from '../src/artifact-chart-api.js';

const app = createArtifactChartApi({ getProject: (id: string) => id === 'project' ? { id } : undefined });
const path = '/v1/projects/project/artifacts/charts/export.svg';
const chart = { type: 'bar', title: '<script>alert(1)</script>', labels: ['Jan'], series: [{ name: 'Sales', values: [5] }] };
const post = (value: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });

test('chart export returns a protected self-contained SVG attachment', async () => {
  const response = await app.request(path, post(chart));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="chart.svg"');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('content-security-policy'), "sandbox; default-src 'none'");
  const svg = await response.text();
  assert.match(svg, /&lt;script&gt;/u);
  assert.doesNotMatch(svg, /<script|href=/iu);
});

test('chart export enforces project scope, input bounds and valid JSON', async () => {
  assert.equal((await app.request(path.replace('/project/', '/missing/'), post(chart))).status, 404);
  assert.equal((await app.request(path + '?file=x', post(chart))).status, 400);
  assert.equal((await app.request(path, post({ ...chart, extra: true }))).status, 400);
  assert.equal((await app.request(path, { method: 'POST', body: '{}' })).status, 400);
  assert.equal((await app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' })).status, 400);
  assert.equal((await app.request(path, post({ ...chart, title: 'x'.repeat(32 * 1024) }))).status, 413);
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(32 * 1024 + 1)); controller.close(); } });
  assert.equal((await app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: stream, duplex: 'half' } as RequestInit)).status, 413);
});

test('chart export respects an already cancelled request', async () => {
  const controller = new AbortController(); controller.abort();
  assert.equal((await app.request(path, { ...post(chart), signal: controller.signal })).status, 408);
});
