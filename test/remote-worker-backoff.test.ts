import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { runRemoteWorker, workerClaimBackoff, workerRetryAfter } from '../src/remote-worker-client.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';

test('claim backoff is bounded and spreads retries while respecting valid Retry-After', () => {
  const now = Date.parse('2026-12-19T12:00:00.000Z');
  assert.equal(workerRetryAfter('2', now), 2000);
  assert.equal(workerRetryAfter('Sat, 19 Dec 2026 12:00:04 GMT', now), 4000);
  assert.equal(workerRetryAfter('9999999999', now), 30_000);
  assert.equal(workerRetryAfter('Sat, 19 Dec 2026 11:00:00 GMT', now), 0);
  for (const bad of [null, '-1', '1.5', 'tomorrow', 'Wed, 19 Dec 2026 12:00:04 GMT', '1'.repeat(65)]) {
    assert.equal(workerRetryAfter(bad, now), undefined);
  }
  assert.equal(workerClaimBackoff(0, undefined, 0), 500);
  assert.equal(workerClaimBackoff(0, undefined, 1), 1000);
  assert.equal(workerClaimBackoff(2, 8000, 0), 8000);
  assert.equal(workerClaimBackoff(100, 100_000, 1), 30_000);
});

test('worker honors gateway retry delay, resumes actual claim and stops on cancellation', { timeout: 12_000 }, async () => {
  const store = new Store(':memory:');
  const api = createApi(store, randomBytes(32).toString('hex'));
  const controller = new AbortController();
  try {
    const project = store.createProject('Retry fixture');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Fixture', 60);
    const times: number[] = [];
    const fetcher = (async (url, init) => {
      times.push(Date.now());
      if (times.length === 1) return new Response(null, { status: 429, headers: { 'retry-after': '2' } });
      const response = await api.request(new Request(url, init));
      controller.abort(new Error('fixture complete'));
      return response;
    }) as typeof fetch;
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, controller.signal, fetcher), /fixture complete/u);
    assert.equal(times.length, 2);
    assert.ok(times[1]! - times[0]! >= 1900, 'Retry-After must delay a retry');
  } finally { await api.dispose(); store.close(); }
});

test('authentication failures terminate polling without retry', async () => {
  let requests = 0;
  const fetcher = (async () => { requests++; return new Response(null, { status: 401, headers: { 'retry-after': '5' } }); }) as typeof fetch;
  await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', 'x'.repeat(43), new AbortController().signal, fetcher), /WORKER_UNAUTHORIZED/u);
  assert.equal(requests, 1);
});
