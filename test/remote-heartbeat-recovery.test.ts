import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createApi } from '../src/api.js';
import { runRemoteWorker } from '../src/remote-worker-client.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';

test('lost heartbeat response is retried within the acknowledged lease without restarting work', { timeout: 10_000 }, async () => {
  const store = new Store(':memory:'), api = createApi(store, randomBytes(32).toString('hex'));
  try {
    const project = store.createProject('Heartbeat recovery'), workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 120);
    const job = workers.enqueue(project.id, 'Report.', 'first');
    const renewals: string[] = []; let executions = 0;
    let recovered!: () => void;
    const recovery = new Promise<void>(resolve => { recovered = resolve; });
    const transport = (async (url, init) => {
      const response = await api.request(new Request(url, init));
      if (String(url).endsWith('/heartbeat')) {
        renewals.push(String(init?.body));
        if (renewals.length === 1) throw new Error('lost after renewal');
        recovered();
      }
      return response;
    }) as typeof fetch;
    await runRemoteWorker('http://127.0.0.1:8767', worker.token, new AbortController().signal, transport, true, {
      heartbeatMs: 5, executionTimeoutMs: 3000,
      process: async (_input, signal) => {
        executions++;
        await Promise.race([recovery, new Promise<never>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        })]);
        return 'Summary.';
      }
    });
    assert.ok(renewals.length >= 2); assert.equal(renewals[0], renewals[1]); assert.equal(executions, 1);
    assert.equal(workers.jobs(project.id).find(row => row.id === job.id)?.state, 'completed');
  } finally { await api.dispose(); store.close(); }
});

test('heartbeat retry never extends the last acknowledged local deadline', { timeout: 5000 }, async () => {
  const store = new Store(':memory:'), api = createApi(store, randomBytes(32).toString('hex'));
  try {
    const project = store.createProject('Deadline'), workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 120);
    workers.enqueue(project.id, 'Report.', 'first');
    let heartbeats = 0, completions = 0, stopped = false;
    const transport = (async (url, init) => {
      const response = await api.request(new Request(url, init));
      if (String(url).endsWith('/claim')) {
        const data = await response.json() as { job: { expiresAt: string } };
        data.job.expiresAt = new Date(Date.now() + 80).toISOString(); return Response.json(data);
      }
      if (String(url).endsWith('/heartbeat')) { heartbeats++; throw new Error('lost renewal'); }
      if (String(url).endsWith('/complete')) completions++;
      return response;
    }) as typeof fetch;
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, new AbortController().signal, transport, true, {
      heartbeatMs: 5, executionTimeoutMs: 2000,
      process: async (_input, signal) => { try { await delay(3000, undefined, { signal }); return 'late'; } finally { stopped = signal.aborted; } }
    }), /WORKER_LEASE_LOST/u);
    assert.equal(heartbeats, 1); assert.equal(completions, 0); assert.equal(stopped, true);
  } finally { await api.dispose(); store.close(); }
});
