import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { ApiError, createApi } from '../src/api.js';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const chart = { type: 'line' as const, title: 'Synthetic chart', labels: ['A', 'B'], series: [{ name: 'Series', values: [-1, 2] }] };
const invalid = (error: unknown) => error instanceof ApiError && error.status === 502 && error.code === 'ARTIFACT_CHART_RESPONSE_INVALID';

test('chart export sends an authenticated project-scoped request with cancellation and no caching', async () => {
  const controller = new AbortController();
  let captured: { path: string; method?: string; auth: string | null; contentType: string | null; body: unknown; cache?: RequestCache; signal?: AbortSignal } | undefined;
  globalThis.fetch = (async (path, init) => {
    const headers = new Headers(init?.headers);
    captured = { path: String(path), method: init?.method, auth: headers.get('authorization'), contentType: headers.get('content-type'),
      body: JSON.parse(String(init?.body)), cache: init?.cache, signal: init?.signal ?? undefined };
    return new Response('<svg xmlns="http://www.w3.org/2000/svg"/>', { headers: { 'content-type': 'image/svg+xml; charset=utf-8' } });
  }) as typeof fetch;
  const blob = await createApi('fixture-token').exportArtifactChart('project / one', chart, controller.signal);
  assert.equal(blob.type, 'image/svg+xml');
  assert.match(await blob.text(), /^<svg/u);
  assert.deepEqual(captured, { path: '/v1/projects/project%20%2F%20one/artifacts/charts/export.svg', method: 'POST',
    auth: 'Bearer fixture-token', contentType: 'application/json', body: chart, cache: 'no-store', signal: controller.signal });
});

test('chart export rejects missing, empty and incorrect media responses', async () => {
  const client = createApi('fixture-token');
  for (const response of [new Response('<svg/>', { headers: { 'content-type': 'text/html' } }),
    new Response(null, { headers: { 'content-type': 'image/svg+xml' } }),
    new Response(new Uint8Array(), { headers: { 'content-type': 'image/svg+xml' } })]) {
    globalThis.fetch = (async () => response) as typeof fetch;
    await assert.rejects(client.exportArtifactChart('project', chart), invalid);
  }
});

test('chart export cancels oversized streams and accepts the exact byte limit', async () => {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array(1_000_001)); },
    cancel() { cancelled = true; }
  });
  globalThis.fetch = (async () => new Response(stream, { headers: { 'content-type': 'image/svg+xml' } })) as typeof fetch;
  const client = createApi('fixture-token');
  await assert.rejects(client.exportArtifactChart('project', chart), invalid);
  assert.equal(cancelled, true);
  globalThis.fetch = (async () => new Response(new Uint8Array(1_000_000), { headers: { 'content-type': 'image/svg+xml' } })) as typeof fetch;
  assert.equal((await client.exportArtifactChart('project', chart)).size, 1_000_000);
});

test('chart export preserves server errors and cancellation', async () => {
  const client = createApi('fixture-token');
  globalThis.fetch = (async () => Response.json({ error: 'ARTIFACT_CHART_INVALID' }, { status: 400 })) as typeof fetch;
  await assert.rejects(client.exportArtifactChart('project', chart), error => error instanceof ApiError && error.status === 400 && error.code === 'ARTIFACT_CHART_INVALID');
  globalThis.fetch = (async () => new Response('unavailable', { status: 503 })) as typeof fetch;
  await assert.rejects(client.exportArtifactChart('project', chart), error => error instanceof ApiError && error.status === 503 && error.code === 'HTTP_503');
  const controller = new AbortController(); controller.abort();
  globalThis.fetch = (async (_path, init) => { init?.signal?.throwIfAborted(); throw new Error('Expected abort'); }) as typeof fetch;
  await assert.rejects(client.exportArtifactChart('project', chart, controller.signal), error => error instanceof Error && error.name === 'AbortError');
});
