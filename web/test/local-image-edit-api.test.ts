import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { ApiError, createApi } from '../src/api';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const source = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
const options = { prompt: 'Synthetic edit', width: 256, height: 512, steps: 12, denoising: .5, seed: 0 };
const headers = { 'content-type': 'image/png', 'x-image-width': '256', 'x-image-height': '512' };
const invalid = (error: unknown) => error instanceof ApiError && error.status === 502 && error.code === 'IMAGE_RESPONSE_INVALID';

test('edit status and multipart request use scoped paths, bearer auth and cancellation', async () => {
  const signal = new AbortController().signal;
  const requests: Array<{ path: string; init?: RequestInit }> = [];
  globalThis.fetch = (async (path, init) => {
    requests.push({ path: String(path), init });
    return requests.length === 1 ? Response.json({ configured: true }) : new Response(new Uint8Array([137, 80, 78, 71]), { headers });
  }) as typeof fetch;
  const api = createApi('test-token');
  assert.deepEqual(await api.localImageEditStatus('project / one', signal), { configured: true });
  const blob = await api.editLocalImage('project / one', source, options, signal);
  assert.equal(blob.type, 'image/png');
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [137, 80, 78, 71]);
  assert.equal(requests[0]?.path, '/v1/projects/project%20%2F%20one/images/edit/status');
  assert.equal(requests[1]?.path, '/v1/projects/project%20%2F%20one/images/edit');
  for (const request of requests) {
    assert.equal(new Headers(request.init?.headers).get('authorization'), 'Bearer test-token');
    assert.equal(request.init?.cache, 'no-store'); assert.equal(request.init?.signal, signal);
  }
  const init = requests[1]?.init;
  assert.equal(init?.method, 'POST');
  assert.equal(new Headers(init?.headers).get('content-type'), null, 'browser sets multipart boundary');
  assert.ok(init?.body instanceof FormData);
  const file = init.body.get('source');
  assert.ok(file instanceof Blob);
  assert.equal((file as File).name, 'source.jpg'); assert.equal(file.type, 'image/jpeg');
  assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [1, 2, 3]);
  assert.deepEqual(JSON.parse(String(init.body.get('options'))), options);
});

test('edit rejects invalid sources before fetch and validates status', async () => {
  let calls = 0;
  globalThis.fetch = (async () => { calls++; return Response.json({ configured: 'true' }); }) as typeof fetch;
  const api = createApi('test-token');
  for (const file of [new Blob([], { type: 'image/png' }), new Blob(['x'], { type: 'image/svg+xml' }),
    new Blob([new Uint8Array(8 * 1024 * 1024 + 1)], { type: 'image/png' })]) {
    await assert.rejects(api.editLocalImage('project', file, options), error =>
      error instanceof ApiError && error.status === 400 && error.code === 'IMAGE_EDIT_INPUT_INVALID');
  }
  assert.equal(calls, 0);
  await assert.rejects(api.localImageEditStatus('project'), invalid);
});

test('edit rejects invalid or oversized output and cancels response bodies', async () => {
  const api = createApi('test-token');
  for (const bad of [{ ...headers, 'content-type': 'image/jpeg' }, { ...headers, 'x-image-width': '512' },
    { ...headers, 'x-image-height': '256' }]) {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({ cancel() { cancelled = true; } });
    globalThis.fetch = (async () => new Response(stream, { headers: bad })) as typeof fetch;
    await assert.rejects(api.editLocalImage('project', source, options), invalid);
    assert.equal(cancelled, true);
  }
  globalThis.fetch = (async () => new Response(null, { headers })) as typeof fetch;
  await assert.rejects(api.editLocalImage('project', source, options), invalid);
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array(8 * 1024 * 1024 + 1)); },
    cancel() { cancelled = true; }
  });
  globalThis.fetch = (async () => new Response(stream, { headers })) as typeof fetch;
  await assert.rejects(api.editLocalImage('project', source, options), error =>
    error instanceof ApiError && error.status === 502 && error.code === 'IMAGE_OUTPUT_LIMIT');
  assert.equal(cancelled, true);
});

test('edit preserves service errors and propagates aborts', async () => {
  const api = createApi('test-token');
  globalThis.fetch = (async () => Response.json({ error: 'IMAGE_EDIT_BUSY' }, { status: 409 })) as typeof fetch;
  await assert.rejects(api.editLocalImage('project', source, options), error =>
    error instanceof ApiError && error.status === 409 && error.code === 'IMAGE_EDIT_BUSY');
  const controller = new AbortController(); controller.abort();
  globalThis.fetch = (async (_path, init) => { init?.signal?.throwIfAborted(); throw new Error('Expected abort'); }) as typeof fetch;
  await assert.rejects(api.localImageEditStatus('project', controller.signal), error => error instanceof Error && error.name === 'AbortError');
  await assert.rejects(api.editLocalImage('project', source, options, controller.signal), error => error instanceof Error && error.name === 'AbortError');
});
