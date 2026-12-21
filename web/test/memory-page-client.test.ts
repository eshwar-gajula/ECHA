import assert from 'node:assert/strict';
import test from 'node:test';
import { createApi } from '../src/api';

test('memory pagination encodes scope and cursor and forwards cancellation', async () => {
  const original = globalThis.fetch, calls: Array<{ url: string; options: RequestInit }> = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return Response.json({ memories: [], nextCursor: null });
  };
  try {
    const signal = new AbortController().signal;
    await createApi('fixture').memoryPage('a/b', 'a & b', 'cursor_1', signal);
    assert.equal(calls[0]?.url, '/v1/projects/a%2Fb/memories?page=1&q=a%20%26%20b&cursor=cursor_1');
    assert.equal(calls[0]?.options.signal, signal);
    assert.equal(new Headers(calls[0]?.options.headers).get('authorization'), 'Bearer fixture');
  } finally { globalThis.fetch = original; }
});
