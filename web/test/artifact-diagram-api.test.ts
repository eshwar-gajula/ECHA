import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { ApiError, createApi } from '../src/api.js';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const diagram = { title: 'Synthetic flow', nodes: [{ id: 'a', label: 'Start' }, { id: 'b', label: 'Finish' }],
  edges: [{ from: 'a', to: 'b', label: 'Next' }] };
const invalid = (error: unknown) => error instanceof ApiError && error.status === 502 && error.code === 'ARTIFACT_DIAGRAM_RESPONSE_INVALID';

test('diagram export sends an authenticated project-scoped request with cancellation and no caching', async () => {
  const controller = new AbortController();
  let captured: unknown;
  globalThis.fetch = (async (path, init) => {
    const headers = new Headers(init?.headers);
    captured = { path: String(path), method: init?.method, auth: headers.get('authorization'),
      contentType: headers.get('content-type'), body: JSON.parse(String(init?.body)), cache: init?.cache, signal: init?.signal };
    return new Response('<svg xmlns="http://www.w3.org/2000/svg"/>', { headers: { 'content-type': 'image/svg+xml; charset=utf-8' } });
  }) as typeof fetch;
  const blob = await createApi('fixture-token').exportArtifactDiagram('project / one', diagram, controller.signal);
  assert.equal(blob.type, 'image/svg+xml');
  assert.match(await blob.text(), /^<svg/u);
  assert.deepEqual(captured, { path: '/v1/projects/project%20%2F%20one/artifacts/diagrams/export.svg', method: 'POST',
    auth: 'Bearer fixture-token', contentType: 'application/json', body: diagram, cache: 'no-store', signal: controller.signal });
});

test('diagram export rejects missing, empty and incorrect media responses', async () => {
  const client = createApi('fixture-token');
  for (const response of [new Response('<svg/>', { headers: { 'content-type': 'text/html' } }),
    new Response(null, { headers: { 'content-type': 'image/svg+xml' } }),
    new Response(new Uint8Array(), { headers: { 'content-type': 'image/svg+xml' } })]) {
    globalThis.fetch = (async () => response) as typeof fetch;
    await assert.rejects(client.exportArtifactDiagram('project', diagram), invalid);
  }
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({ cancel() { cancelled = true; } });
  globalThis.fetch = (async () => new Response(stream, { headers: { 'content-type': 'text/html' } })) as typeof fetch;
  await assert.rejects(client.exportArtifactDiagram('project', diagram), invalid);
  assert.equal(cancelled, true);
});

test('diagram export cancels oversized streams and accepts the exact byte limit', async () => {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array(1_000_001)); },
    cancel() { cancelled = true; }
  });
  globalThis.fetch = (async () => new Response(stream, { headers: { 'content-type': 'image/svg+xml' } })) as typeof fetch;
  const client = createApi('fixture-token');
  await assert.rejects(client.exportArtifactDiagram('project', diagram), invalid);
  assert.equal(cancelled, true);
  globalThis.fetch = (async () => new Response(new Uint8Array(1_000_000), { headers: { 'content-type': 'image/svg+xml' } })) as typeof fetch;
  assert.equal((await client.exportArtifactDiagram('project', diagram)).size, 1_000_000);
});

test('diagram export preserves server errors and cancellation', async () => {
  const client = createApi('fixture-token');
  globalThis.fetch = (async () => Response.json({ error: 'ARTIFACT_DIAGRAM_INVALID' }, { status: 400 })) as typeof fetch;
  await assert.rejects(client.exportArtifactDiagram('project', diagram), error =>
    error instanceof ApiError && error.status === 400 && error.code === 'ARTIFACT_DIAGRAM_INVALID');
  globalThis.fetch = (async () => new Response('unavailable', { status: 503 })) as typeof fetch;
  await assert.rejects(client.exportArtifactDiagram('project', diagram), error =>
    error instanceof ApiError && error.status === 503 && error.code === 'HTTP_503');
  const controller = new AbortController(); controller.abort();
  globalThis.fetch = (async (_path, init) => { init?.signal?.throwIfAborted(); throw new Error('Expected abort'); }) as typeof fetch;
  await assert.rejects(client.exportArtifactDiagram('project', diagram, controller.signal), error => error instanceof Error && error.name === 'AbortError');
});
