import assert from 'node:assert/strict';
import test from 'node:test';
import { createArtifactRasterApi } from '../src/artifact-raster-api.js';

const app = createArtifactRasterApi({ getProject: (id: string) => id === 'project' ? { id } : undefined });
const chart = { type: 'bar', title: 'Sales', labels: ['Jan'], series: [{ name: 'Revenue', values: [5] }] };
const diagram = { title: 'Flow', nodes: [{ id: 'a', label: 'Start' }, { id: 'b', label: 'End' }], edges: [{ from: 'a', to: 'b' }] };
const path = (kind: string) => `/v1/projects/project/artifacts/${kind}s/export.png`;
const post = (input: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });

for (const [kind, input, height] of [['chart', chart, 540], ['diagram', diagram, 720]] as const) {
  test(`${kind} PNG endpoint returns a protected correctly sized attachment`, async () => {
    const response = await app.request(path(kind), post(input));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.equal(response.headers.get('content-disposition'), `attachment; filename="${kind}.png"`);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(bytes.readUInt32BE(16), 960);
    assert.equal(bytes.readUInt32BE(20), height);
  });
}

test('PNG endpoints enforce project scope, request bounds, typed input and cancellation', async () => {
  assert.equal((await app.request(path('chart').replace('/project/', '/missing/'), post(chart))).status, 404);
  assert.equal((await app.request(path('chart') + '?file=x', post(chart))).status, 400);
  assert.equal((await app.request(path('chart'), post({ ...chart, svg: '<svg/>' }))).status, 400);
  assert.equal((await app.request(path('diagram'), { method: 'POST', body: '{}' })).status, 400);
  assert.equal((await app.request(path('chart'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' })).status, 400);
  assert.equal((await app.request(path('chart'), post({ ...chart, title: 'x'.repeat(32 * 1024) }))).status, 413);
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(32 * 1024 + 1)); controller.close(); } });
  assert.equal((await app.request(path('chart'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: stream, duplex: 'half' } as RequestInit)).status, 413);
  const controller = new AbortController(); controller.abort();
  assert.equal((await app.request(path('chart'), { ...post(chart), signal: controller.signal })).status, 408);
});
