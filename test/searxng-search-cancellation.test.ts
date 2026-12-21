import assert from 'node:assert/strict';
import test from 'node:test';
import { searchSearxng, type SearxResearchOptions } from '../src/searxng-research.js';

const options = (fetcher: typeof fetch): SearxResearchOptions => ({ origin: 'http://127.0.0.1:8888',
  projectPrivacy: () => 'cloud-assisted', fetch: fetcher });
const never = () => new Promise<never>(() => {});

test('cancellation settles even if search fetch or response body ignores abort', async () => {
  for (const mode of ['fetch', 'body'] as const) {
    const controller = new AbortController();
    let cancelled = false;
    const fetcher = (async () => mode === 'fetch' ? never() : new Response(new ReadableStream({
      cancel() { cancelled = true; return never(); }
    }), { headers: { 'content-type': 'application/json' } })) as typeof fetch;
    const pending = searchSearxng('p1', 'release', true, options(fetcher), controller.signal);
    await new Promise(resolve => setImmediate(resolve));
    controller.abort(new Error('cancelled'));
    await assert.rejects(pending, /cancelled/u);
    if (mode === 'body') assert.equal(cancelled, true);
  }
});

test('invalid and oversized responses do not wait for an uncooperative cancel', async () => {
  for (const mode of ['invalid', 'declared', 'streamed'] as const) {
    let cancelled = false;
    const body = new ReadableStream({
      start(controller) { if (mode === 'streamed') controller.enqueue(new Uint8Array(512_001)); },
      cancel() { cancelled = true; return never(); }
    });
    const headers = { 'content-type': mode === 'invalid' ? 'text/plain' : 'application/json',
      ...(mode === 'declared' ? { 'content-length': '512001' } : {}) };
    const fetcher = (async () => new Response(body, { headers })) as typeof fetch;
    await assert.rejects(searchSearxng('p1', 'release', true, options(fetcher)),
      mode === 'invalid' ? /SEARCH_UNAVAILABLE/u : /SEARCH_LIMIT/u);
    assert.equal(cancelled, true);
  }
});

test('late fetch responses are discarded after cancellation', async () => {
  const controller = new AbortController();
  let complete!: (response: Response) => void, cancelled = false;
  const fetcher = (() => new Promise<Response>(resolve => { complete = resolve; })) as typeof fetch;
  const pending = searchSearxng('p1', 'release', true, options(fetcher), controller.signal);
  controller.abort(new Error('cancelled'));
  await assert.rejects(pending, /cancelled/u);
  complete(new Response(new ReadableStream({ cancel() { cancelled = true; } })));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(cancelled, true);
});
