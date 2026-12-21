import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { ApiError, createApi } from '../src/api.js';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const chart = { type: 'bar' as const, title: 'Sales', labels: ['Jan'], series: [{ name: 'Revenue', values: [5] }] };
const diagram = { title: 'Flow', nodes: [{ id: 'a', label: 'Start' }], edges: [] };
function png(height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  const view = new DataView(bytes.buffer); view.setUint32(16, 960); view.setUint32(20, height);
  return bytes;
}

test('PNG client sends authenticated scoped requests with cancellation', async () => {
  const signal = new AbortController().signal;
  const client = createApi('fixture');
  for (const kind of ['chart', 'diagram'] as const) {
    const input = kind === 'chart' ? chart : diagram;
    globalThis.fetch = (async (path, init) => {
      assert.equal(String(path), `/v1/projects/project%20%2F%20one/artifacts/${kind}s/export.png`);
      assert.equal(init?.method, 'POST');
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture');
      assert.equal(new Headers(init?.headers).get('content-type'), 'application/json');
      assert.equal(init?.cache, 'no-store');
      assert.equal(init?.signal, signal);
      assert.deepEqual(JSON.parse(String(init?.body)), input);
      return new Response(png(kind === 'chart' ? 540 : 720), { headers: { 'content-type': 'image/png' } });
    }) as typeof fetch;
    const result = kind === 'chart' ? await client.exportArtifactChartPng('project / one', chart, signal)
      : await client.exportArtifactDiagramPng('project / one', diagram, signal);
    assert.equal(result.type, 'image/png');
  }
});

test('PNG client rejects wrong media, dimensions and oversized streams and preserves errors', async () => {
  const client = createApi('fixture');
  const invalid = (error: unknown) => error instanceof ApiError && error.status === 502 && error.code === 'ARTIFACT_PNG_RESPONSE_INVALID';
  for (const response of [new Response(png(720), { headers: { 'content-type': 'image/png' } }),
    new Response(png(540), { headers: { 'content-type': 'text/html' } }),
    new Response(new Uint8Array(4 * 1024 * 1024 + 1), { headers: { 'content-type': 'image/png' } })]) {
    globalThis.fetch = (async () => response) as typeof fetch;
    await assert.rejects(client.exportArtifactChartPng('project', chart), invalid);
  }
  globalThis.fetch = (async () => Response.json({ error: 'ARTIFACT_RASTER_CANCELLED' }, { status: 408 })) as typeof fetch;
  await assert.rejects(client.exportArtifactChartPng('project', chart), error => error instanceof ApiError && error.status === 408 && error.code === 'ARTIFACT_RASTER_CANCELLED');
});
