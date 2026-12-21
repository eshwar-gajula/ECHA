import assert from 'node:assert/strict';
import test from 'node:test';
import { OllamaEmbeddings } from '../src/ollama-embeddings.js';

const digest = 'a'.repeat(64), model = 'nomic-embed-text:latest';
function fixture(embedding: unknown = { model, embeddings: [[1, 0], [0, 1]] }, digests = [digest, digest]) {
  let tags = 0;
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetcher = (async (input, init) => {
    const url = String(input); calls.push({ url, ...(init ? { init } : {}) });
    if (url.endsWith('/api/tags')) return Response.json({ models: [{ name: model, model, digest: digests[Math.min(tags++, digests.length - 1)] }] });
    if (url.endsWith('/api/show')) return Response.json({ capabilities: ['embedding'] });
    return Response.json(embedding);
  }) as typeof fetch;
  return { client: new OllamaEmbeddings({ endpoint: 'http://127.0.0.1:11411', model, fetcher }), calls };
}

test('local embedding requests resolve exact digest and disable truncation and redirects', async () => {
  const { client, calls } = fixture();
  assert.deepEqual(await client.embed(['one', 'two']), { identity: { model, digest }, dimensions: 2, vectors: [[1, 0], [0, 1]] });
  assert.deepEqual(calls.map(call => call.url), ['http://127.0.0.1:11411/api/tags', 'http://127.0.0.1:11411/api/show', 'http://127.0.0.1:11411/api/embed', 'http://127.0.0.1:11411/api/tags']);
  assert.ok(calls.every(call => call.init?.redirect === 'error'));
  assert.deepEqual(JSON.parse(String(calls[2]?.init?.body)), { model, input: ['one', 'two'], truncate: false });
  assert.equal(new Headers(calls[1]?.init?.headers).has('authorization'), false);
});

test('remote Ollama embedding aliases, tags and show metadata never receive input', async () => {
  assert.throws(() => new OllamaEmbeddings({ endpoint: 'http://127.0.0.1:11411', model: 'embed:cloud' }), /INVALID_OLLAMA_MODEL/u);
  for (const stage of ['tags', 'show']) {
    const calls: string[] = [];
    const fetcher: typeof fetch = async input => {
      const path = new URL(String(input)).pathname; calls.push(path);
      if (path === '/api/tags') return Response.json({ models: [{ name: model, model, digest, ...(stage === 'tags' ? { remote_host: 'https://example.org' } : {}) }] });
      if (path === '/api/show') return Response.json({ capabilities: ['embedding'], remote_model: 'remote' });
      throw new Error('Unexpected embedding request');
    };
    const client = new OllamaEmbeddings({ endpoint: 'http://127.0.0.1:11411', model, fetcher });
    await assert.rejects(client.embed(['private']), /OLLAMA_REMOTE_MODEL_DENIED/u);
    assert.equal(calls.includes('/api/embed'), false);
  }
});

test('endpoint, model, input and timeout bounds fail closed before network access', async () => {
  for (const endpoint of ['http://localhost:11411', 'http://127.0.0.2:11411', 'https://127.0.0.1:11411', 'http://user:pass@127.0.0.1:11411', 'http://127.0.0.1:11411/path', 'http://127.0.0.1:11411/?x=1']) {
    assert.throws(() => new OllamaEmbeddings({ endpoint, model }), /INVALID_OLLAMA_ENDPOINT/u);
  }
  assert.throws(() => new OllamaEmbeddings({ endpoint: 'http://127.0.0.1:11411', model: '../bad' }), /INVALID_OLLAMA_MODEL/u);
  assert.throws(() => new OllamaEmbeddings({ endpoint: 'http://127.0.0.1:11411', model, timeoutMs: 1 }), /INVALID_OLLAMA_TIMEOUT/u);
  const { client, calls } = fixture();
  for (const input of [[], [''], ['\0'], ['x'.repeat(65537)], Array(17).fill('x') as string[], ['🌍'.repeat(16385)]]) {
    await assert.rejects(client.embed(input), /INVALID_OLLAMA_INPUT/u);
  }
  assert.equal(calls.length, 0);
});

test('invalid vectors, mismatched model, and changed tags are rejected', async () => {
  for (const value of [{ model: 'other:latest', embeddings: [[1], [2]] }, { model, embeddings: [[1]] },
    { model, embeddings: [[0, 0], [1, 1]] }, { model, embeddings: [[1], [1, 2]] },
    { model, embeddings: [[1, null], [1, 2]] }, { model, embeddings: [[1, 2], Array(8193).fill(1)] }]) {
    await assert.rejects(fixture(value).client.embed(['one', 'two']), /INVALID_OLLAMA_RESPONSE/u);
  }
  await assert.rejects(fixture(undefined, [digest, 'b'.repeat(64)]).client.embed(['one', 'two']), /OLLAMA_MODEL_CHANGED/u);
});

test('tag ambiguity, malformed response, network errors and cancellation are sanitized', async () => {
  const make = (fetcher: typeof fetch, timeoutMs = 1000) => new OllamaEmbeddings({ endpoint: 'http://127.0.0.1:11411', model, fetcher, timeoutMs });
  await assert.rejects(make((async () => Response.json({ models: [{ name: model, digest }, { name: model, digest }] })) as typeof fetch).resolveIdentity(), /OLLAMA_MODEL_NOT_FOUND/u);
  await assert.rejects(make((async () => Response.json({ models: [{ name: model, digest: 'bad' }] })) as typeof fetch).resolveIdentity(), /INVALID_OLLAMA_RESPONSE/u);
  await assert.rejects(make((async () => new Response('secret details', { status: 500 })) as typeof fetch).resolveIdentity(), /^Error: OLLAMA_EMBED_HTTP_ERROR$/u);
  await assert.rejects(make((async () => new Response('secret details', { headers: { 'content-type': 'application/json' } })) as typeof fetch).resolveIdentity(), /^Error: INVALID_OLLAMA_RESPONSE$/u);
  await assert.rejects(make((async () => { throw new Error('secret details'); }) as typeof fetch).resolveIdentity(), /^Error: OLLAMA_EMBED_UNAVAILABLE$/u);
  const abort = new AbortController(); abort.abort(new Error('cancelled'));
  await assert.rejects(fixture().client.resolveIdentity(abort.signal), /cancelled/u);
  const timeout = make((async (_input, init) => new Promise<Response>((_resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout test failed')), 2000);
    init?.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('aborted')); }, { once: true });
  })) as typeof fetch, 100);
  await assert.rejects(timeout.resolveIdentity(), /OLLAMA_EMBED_TIMEOUT/u);
});

test('stalled fetch, response body and cancellation cannot retain embedding operations', { timeout: 4000 }, async () => {
  let finishFetch!: (response: Response) => void, lateCancelled = false;
  const stalled = new OllamaEmbeddings({ endpoint: 'http://127.0.0.1:11411', model, timeoutMs: 100,
    fetcher: (async () => new Promise<Response>(resolve => { finishFetch = resolve; })) as typeof fetch });
  const keepAlive = setTimeout(() => {}, 3000);
  try {
    await assert.rejects(stalled.resolveIdentity(), /OLLAMA_EMBED_TIMEOUT/u);
    finishFetch(new Response(new ReadableStream({ cancel() { lateCancelled = true; } })));
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(lateCancelled, true);
    const controller = new AbortController();
    let cancelled = false;
    const body = new ReadableStream({
      pull() { controller.abort(new Error('caller stopped')); return new Promise<void>(() => {}); },
      cancel() { cancelled = true; return new Promise<void>(() => {}); }
    });
    const reader = new OllamaEmbeddings({ endpoint: 'http://127.0.0.1:11411', model,
      fetcher: (async () => new Response(body, { headers: { 'content-type': 'application/json' } })) as typeof fetch });
    await assert.rejects(reader.resolveIdentity(controller.signal), /caller stopped/u);
    assert.equal(cancelled, true);
    const rejected = new OllamaEmbeddings({ endpoint: 'http://127.0.0.1:11411', model,
      fetcher: (async () => new Response(new ReadableStream({ cancel() { return new Promise<void>(() => {}); } }), { status: 503 })) as typeof fetch });
    await assert.rejects(rejected.resolveIdentity(), /OLLAMA_EMBED_HTTP_ERROR/u);
  } finally { clearTimeout(keepAlive); }
});
