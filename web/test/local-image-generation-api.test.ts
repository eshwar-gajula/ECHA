import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { ApiError, createApi } from '../src/api.js';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const input = { prompt: 'Synthetic landscape', width: 512, height: 256, steps: 20, seed: 0 };
const pngHeaders = { 'content-type': 'image/png', 'x-image-width': '512', 'x-image-height': '256' };
const invalidResponse = (error: unknown) => error instanceof ApiError && error.status === 502 && error.code === 'IMAGE_RESPONSE_INVALID';

test('image status and generation use encoded project scope, bearer auth, no-store and cancellation', async () => {
  const requests: Array<{ path: string; method: string; authorization: string | null; contentType: string | null;
    cache?: RequestCache; signal?: AbortSignal; body: unknown }> = [];
  const controller = new AbortController();
  globalThis.fetch = (async (path, init) => {
    const headers = new Headers(init?.headers);
    requests.push({ path: String(path), method: init?.method ?? 'GET', authorization: headers.get('authorization'),
      contentType: headers.get('content-type'), cache: init?.cache, signal: init?.signal ?? undefined,
      body: init?.body ? JSON.parse(String(init.body)) : null });
    return requests.length === 1 ? Response.json({ configured: true }) : new Response(new Uint8Array([137, 80, 78, 71]), { headers: pngHeaders });
  }) as typeof fetch;
  const client = createApi('fixture-token');
  assert.deepEqual(await client.localImageGenerationStatus('project / one', controller.signal), { configured: true });
  const image = await client.generateLocalImage('project / one', input, controller.signal);
  assert.equal(image.type, 'image/png');
  assert.deepEqual([...new Uint8Array(await image.arrayBuffer())], [137, 80, 78, 71]);
  assert.deepEqual(requests, [
    { path: '/v1/projects/project%20%2F%20one/images/generation/status', method: 'GET', authorization: 'Bearer fixture-token',
      contentType: null, cache: 'no-store', signal: controller.signal, body: null },
    { path: '/v1/projects/project%20%2F%20one/images/generate', method: 'POST', authorization: 'Bearer fixture-token',
      contentType: 'application/json', cache: 'no-store', signal: controller.signal, body: input }
  ]);
});

test('image status rejects malformed data and forwards server errors', async () => {
  const client = createApi('fixture-token');
  for (const body of [null, {}, { configured: 'true' }]) {
    globalThis.fetch = (async () => Response.json(body)) as typeof fetch;
    await assert.rejects(client.localImageGenerationStatus('project'), invalidResponse);
  }
  globalThis.fetch = (async () => Response.json({ error: 'PROJECT_NOT_FOUND' }, { status: 404 })) as typeof fetch;
  await assert.rejects(client.localImageGenerationStatus('project'), error => error instanceof ApiError && error.status === 404 && error.code === 'PROJECT_NOT_FOUND');
});

test('generation rejects wrong media type, mismatched dimensions and empty bodies', async () => {
  const client = createApi('fixture-token');
  for (const headers of [{ ...pngHeaders, 'content-type': 'image/jpeg' }, { ...pngHeaders, 'x-image-width': '256' },
    { ...pngHeaders, 'x-image-height': '999' }, { 'content-type': 'image/png' }]) {
    globalThis.fetch = (async () => new Response(new Uint8Array([1]), { headers })) as typeof fetch;
    await assert.rejects(client.generateLocalImage('project', input), invalidResponse);
  }
  globalThis.fetch = (async () => new Response(null, { headers: pngHeaders })) as typeof fetch;
  await assert.rejects(client.generateLocalImage('project', input), invalidResponse);
  globalThis.fetch = (async () => new Response(new Uint8Array(), { headers: pngHeaders })) as typeof fetch;
  await assert.rejects(client.generateLocalImage('project', input), invalidResponse);
});

test('generation cancels oversized streamed output and preserves service failure codes', async () => {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array(8 * 1024 * 1024 + 1)); },
    cancel() { cancelled = true; }
  });
  globalThis.fetch = (async () => new Response(stream, { headers: pngHeaders })) as typeof fetch;
  const client = createApi('fixture-token');
  await assert.rejects(client.generateLocalImage('project', input), error => error instanceof ApiError && error.code === 'IMAGE_OUTPUT_LIMIT');
  assert.equal(cancelled, true);
  globalThis.fetch = (async () => Response.json({ error: 'IMAGE_GENERATION_BUSY' }, { status: 409 })) as typeof fetch;
  await assert.rejects(client.generateLocalImage('project', input), error => error instanceof ApiError && error.status === 409 && error.code === 'IMAGE_GENERATION_BUSY');
});

test('image requests propagate aborts to fetch', async () => {
  const controller = new AbortController();
  controller.abort();
  globalThis.fetch = (async (_path, init) => { init?.signal?.throwIfAborted(); throw new Error('Expected aborted signal'); }) as typeof fetch;
  const client = createApi('fixture-token');
  for (const operation of [client.localImageGenerationStatus('project', controller.signal), client.generateLocalImage('project', input, controller.signal)]) {
    await assert.rejects(operation, error => error instanceof Error && error.name === 'AbortError');
  }
});
