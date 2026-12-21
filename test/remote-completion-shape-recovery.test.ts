import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { runRemoteWorker } from '../src/remote-worker-client.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';

test('damaged completion acknowledgments recover the durable receipt without reprocessing', { timeout: 10_000 }, async () => {
  for (const damaged of ['json', 'shape'] as const) {
    const store = new Store(':memory:'), api = createApi(store, randomBytes(32).toString('hex'));
    try {
      const project = store.createProject('Completion recovery'), workers = new RemoteWorkers(store);
      const worker = workers.register(project.id, 'Worker', 120);
      const job = workers.enqueue(project.id, 'Report.', 'first');
      const completions: string[] = []; let executions = 0;
      const transport = (async (url, init) => {
        const response = await api.request(new Request(url, init));
        if (String(url).endsWith('/complete')) {
          completions.push(String(init?.body));
          if (completions.length === 1) return damaged === 'json' ? new Response('{') : Response.json({ state: 'completed' });
        }
        return response;
      }) as typeof fetch;
      await runRemoteWorker('http://127.0.0.1:8767', worker.token, new AbortController().signal, transport, true, {
        process: async () => { executions++; return 'Summary.'; }
      });
      assert.equal(completions.length, 2); assert.equal(completions[0], completions[1]); assert.equal(executions, 1);
      assert.equal(workers.jobs(project.id).find(row => row.id === job.id)?.state, 'completed');
      assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM events WHERE scope_id=? AND type='remote.completed'").get(project.id)?.n, 1);
    } finally { await api.dispose(); store.close(); }
  }
});

test('a rejected completion is never retried as an uncertain acknowledgment', async () => {
  const store = new Store(':memory:'), api = createApi(store, randomBytes(32).toString('hex'));
  try {
    const project = store.createProject('Rejected completion'), workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 120);
    workers.enqueue(project.id, 'Report.', 'first');
    let completions = 0;
    const transport = (async (url, init) => {
      if (String(url).endsWith('/complete')) { completions++; return new Response('', { status: 403 }); }
      return api.request(new Request(url, init));
    }) as typeof fetch;
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, new AbortController().signal, transport, true),
      /WORKER_COMPLETION_UNCERTAIN/u);
    assert.equal(completions, 1);
  } finally { await api.dispose(); store.close(); }
});
