import assert from 'node:assert/strict';
import test from 'node:test';
import { createArtifactDiagramApi } from '../src/artifact-diagram-api.js';

const app = createArtifactDiagramApi({ getProject: (id: string) => id === 'project' ? { id } : undefined });
const path = '/v1/projects/project/artifacts/diagrams/export.svg';
const diagram = { title: '<script>alert(1)</script>', nodes: [{ id: 'a', label: 'Start' }, { id: 'b', label: 'Done' }],
  edges: [{ from: 'a', to: 'b' }] };
const post = (value: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });

test('diagram export returns a protected escaped SVG attachment', async () => {
  const response = await app.request(path, post(diagram));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="diagram.svg"');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('content-security-policy'), "sandbox; default-src 'none'");
  const svg = await response.text();
  assert.match(svg, /&lt;script&gt;/u); assert.doesNotMatch(svg, /<script|href=/iu);
});

test('diagram export validates project, JSON and streamed byte limits', async () => {
  assert.equal((await app.request(path.replace('/project/', '/missing/'), post(diagram))).status, 404);
  assert.equal((await app.request(path + '?file=x', post(diagram))).status, 400);
  assert.equal((await app.request(path, post({ ...diagram, edges: [{ from: 'a', to: 'missing' }] }))).status, 400);
  assert.equal((await app.request(path, { method: 'POST', body: '{}' })).status, 400);
  assert.equal((await app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' })).status, 400);
  assert.equal((await app.request(path, post({ ...diagram, title: 'x'.repeat(32 * 1024) }))).status, 413);
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(32 * 1024 + 1)); controller.close(); } });
  assert.equal((await app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: stream, duplex: 'half' } as RequestInit)).status, 413);
});

test('diagram export respects cancellation', async () => {
  const controller = new AbortController(); controller.abort();
  assert.equal((await app.request(path, { ...post(diagram), signal: controller.signal })).status, 408);
});
