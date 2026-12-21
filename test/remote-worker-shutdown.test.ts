import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { runRemoteWorker } from '../src/remote-worker-client.js';

test('worker shutdown waits for cooperative processing before releasing its lease to review', async () => {
  const store = new Store(':memory:'), api = createApi(store, randomBytes(32).toString('hex'));
  const controller = new AbortController();
  try {
    const project = store.createProject('Shutdown'), workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 60);
    workers.enqueue(project.id, 'A report.', 'one');
    let stopped = false, abandoned = 0;
    const transport: typeof fetch = async (url, init) => {
      if (String(url).endsWith('/abandon')) { assert.equal(stopped, true); abandoned++; }
      return api.request(new Request(url, init));
    };
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, controller.signal, transport, true, {
      process: async (_input, signal) => {
        controller.abort(new Error('shutdown'));
        await new Promise<void>(resolve => setImmediate(resolve));
        stopped = signal.aborted;
        throw signal.reason;
      }
    }), /shutdown/u);
    assert.equal(abandoned, 1);
    assert.equal((workers.jobs(project.id)[0] as { state: string }).state, 'review');
  } finally { api.dispose(); store.close(); }
});

test('unresponsive processing during shutdown is never abandoned early', { timeout: 5000 }, async () => {
  const store = new Store(':memory:'), api = createApi(store, randomBytes(32).toString('hex'));
  const controller = new AbortController();
  try {
    const project = store.createProject('Unresponsive shutdown'), workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 60);
    workers.enqueue(project.id, 'A report.', 'one');
    let abandoned = 0;
    const transport: typeof fetch = async (url, init) => {
      if (String(url).endsWith('/abandon')) abandoned++;
      return api.request(new Request(url, init));
    };
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, controller.signal, transport, true, {
      process: async () => { controller.abort(new Error('shutdown')); return await new Promise<string>(() => {}); }
    }), /WORKER_PROCESSOR_UNRESPONSIVE/u);
    assert.equal(abandoned, 0);
    assert.equal((workers.jobs(project.id)[0] as { state: string }).state, 'leased');
  } finally { api.dispose(); store.close(); }
});
