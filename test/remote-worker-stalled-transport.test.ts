import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { randomBytes } from 'node:crypto';
import { createApi } from '../src/api.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { runRemoteWorker } from '../src/remote-worker-client.js';
import { Store } from '../src/storage.js';

test('a non-cooperative heartbeat transport cannot keep processing alive after cancellation', async () => {
  const store = new Store(':memory:');
  const api = createApi(store, randomBytes(32).toString('hex'));
  const controller = new AbortController();
  let heartbeats = 0, completions = 0, abandonments = 0, stopped = false;
  try {
    const project = store.createProject('Stalled transport');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 60);
    workers.enqueue(project.id, 'A bounded report.', 'one');
    const fetcher = (async (url, init) => {
      if (String(url).endsWith('/heartbeat')) {
        heartbeats++;
        // Deliberately ignore the supplied signal, as a broken adapter might.
        controller.abort(new Error('test cancellation'));
        return new Promise<Response>(() => {});
      }
      if (String(url).endsWith('/complete')) completions++;
      if (String(url).endsWith('/abandon')) { assert.equal(stopped, true); abandonments++; }
      return api.request(new Request(url, init));
    }) as typeof fetch;
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, controller.signal, fetcher, true, {
      heartbeatMs: 5, executionTimeoutMs: 2000,
      process: async (_input, signal) => {
        try { await delay(5000, undefined, { signal }); return 'late'; }
        finally { stopped = signal.aborted; }
      }
    }), /test cancellation/u);
    assert.equal(heartbeats, 1);
    assert.equal(completions, 0);
    assert.equal(stopped, true);
    assert.equal(abandonments, 1);
    assert.equal((workers.jobs(project.id)[0] as { state: string }).state, 'review');
  } finally { api.dispose(); store.close(); }
});

test('a stalled response body cannot block worker shutdown', async () => {
  const controller = new AbortController();
  let cancelled = false;
  const fetcher = (async () => {
    const stream = new ReadableStream<Uint8Array>({
      pull() { controller.abort(new Error('stop reading')); return new Promise<void>(() => {}); },
      cancel() { cancelled = true; }
    });
    return new Response(stream);
  }) as typeof fetch;
  await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', 'x'.repeat(43), controller.signal, fetcher, true), /stop reading/u);
  assert.equal(cancelled, true);
});
