import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, createApi } from '../src/api.js';

test('event stream admission exposes only bounded numeric retry delays', async () => {
  const originalFetch = globalThis.fetch;
  const client = createApi('event-client-fixture'), signal = new AbortController().signal;
  try {
    for (const [header, expected] of [['3', 3000], ['60', 60000], ['61', undefined], ['-1', undefined], ['1.5', undefined], ['tomorrow', undefined]] as const) {
      globalThis.fetch = (async () => new Response(null, { status: 429, headers: { 'retry-after': header } })) as typeof fetch;
      await assert.rejects(client.events('project', 0, signal, () => {}), error =>
        error instanceof ApiError && error.status === 429 && error.retryAfterMs === expected);
    }
    globalThis.fetch = (async () => new Response(null, { status: 503, headers: { 'retry-after': '3' } })) as typeof fetch;
    await assert.rejects(client.events('project', 0, signal, () => {}), error =>
      error instanceof ApiError && error.status === 503 && error.retryAfterMs === undefined);
  } finally { globalThis.fetch = originalFetch; }
});
