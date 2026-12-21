import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { runRemoteWorker } from '../src/remote-worker-client.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';

test('long-running worker renews its real database lease before completion', async () => {
  const store = new Store(':memory:');
  const api = createApi(store, 'worker-execution-test-token-012345678901234');
  try {
    const project = store.createProject('Worker execution');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 60);
    const job = workers.enqueue(project.id, 'A release report.', 'one');
    let heartbeats = 0;
    const fetcher = (async (url, init) => {
      if (String(url).endsWith('/heartbeat')) heartbeats++;
      return api.request(new Request(url, init));
    }) as typeof fetch;
    await runRemoteWorker('http://127.0.0.1:8767', worker.token, new AbortController().signal, fetcher, true, {
      heartbeatMs: 5, executionTimeoutMs: 2000,
      process: async (input, signal) => { await delay(35, undefined, { signal }); return input.toUpperCase(); }
    });
    assert.ok(heartbeats > 0);
    const result = workers.jobs(project.id).find(row => (row as { id: string }).id === job.id) as { state: string; result: string };
    assert.equal(result.state, 'completed');
    assert.equal(result.result, 'A RELEASE REPORT.');
  } finally { api.dispose(); store.close(); }
});

test('lease loss cancels processing without submitting or replaying work', async () => {
  const store = new Store(':memory:');
  const api = createApi(store, 'worker-execution-test-token-012345678901234');
  try {
    const project = store.createProject('Revocation');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 60);
    const job = workers.enqueue(project.id, 'Report.', 'one');
    let completed = 0, stopped = false;
    let signalStopped!: () => void;
    const stoppedProcessing = new Promise<void>(resolve => { signalStopped = resolve; });
    const fetcher = (async (url, init) => {
      if (String(url).endsWith('/heartbeat')) workers.revoke(project.id, worker.id);
      if (String(url).endsWith('/complete')) completed++;
      return api.request(new Request(url, init));
    }) as typeof fetch;
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, new AbortController().signal, fetcher, true, {
      heartbeatMs: 5, executionTimeoutMs: 2000,
      process: async (_input, signal) => {
        try { await delay(1000, undefined, { signal }); return 'late'; }
        finally { stopped = signal.aborted; signalStopped(); }
      }
    }), /WORKER_LEASE_LOST/u);
    await stoppedProcessing;
    assert.equal(stopped, true);
    assert.equal(completed, 0);
    assert.equal((workers.jobs(project.id).find(row => (row as { id: string }).id === job.id) as { state: string }).state, 'review');
  } finally { api.dispose(); store.close(); }
});

test('lost completion acknowledgement is recovered without repeating processing', async () => {
  const store = new Store(':memory:');
  const api = createApi(store, 'worker-execution-test-token-012345678901234');
  try {
    const project = store.createProject('Lost acknowledgement');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 60);
    workers.enqueue(project.id, 'Report.', 'one');
    let completions = 0, executions = 0;
    const fetcher = (async (url, init) => {
      const response = await api.request(new Request(url, init));
      if (String(url).endsWith('/complete') && ++completions === 1) throw new Error('connection lost');
      return response;
    }) as typeof fetch;
    await runRemoteWorker('http://127.0.0.1:8767', worker.token, new AbortController().signal, fetcher, true, {
      process: async input => { executions++; return input; }
    });
    assert.equal(completions, 2);
    assert.equal(executions, 1);
    assert.equal((workers.jobs(project.id)[0] as { state: string }).state, 'completed');
  } finally { api.dispose(); store.close(); }
});

test('long-running worker recovers transient claim failure and stops promptly during backoff', async () => {
  const controller = new AbortController();
  let claims = 0;
  const fetcher = (async () => {
    claims++;
    if (claims === 1) throw new Error('private transport details');
    controller.abort();
    return Response.json({ job: null });
  }) as typeof fetch;
  await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', 'x'.repeat(43), controller.signal, fetcher), { name: 'AbortError' });
  assert.equal(claims, 2);
  const stopping = new AbortController();
  const pending = runRemoteWorker('http://127.0.0.1:8767', 'x'.repeat(43), stopping.signal,
    (async () => new Response('unavailable', { status: 503 })) as typeof fetch);
  setTimeout(() => stopping.abort(), 10);
  await assert.rejects(pending, { name: 'AbortError' });
});

test('lost claim acknowledgement recovers the same lease without duplicate execution', async () => {
  const store = new Store(':memory:');
  const api = createApi(store, 'worker-execution-test-token-012345678901234');
  const controller = new AbortController();
  try {
    const project = store.createProject('Lost claim');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 60);
    const job = workers.enqueue(project.id, 'Report.', 'one');
    let claims = 0, executions = 0;
    const bodies: string[] = [], statuses: number[] = [];
    const fetcher = (async (url, init) => {
      const response = await api.request(new Request(url, init));
      if (String(url).endsWith('/claim')) {
        claims++;
        bodies.push(String(init?.body));
        statuses.push(response.status);
        if (claims === 1) throw new Error('lost acknowledgement');
      }
      if (String(url).endsWith('/complete') && response.ok) controller.abort();
      return response;
    }) as typeof fetch;
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, controller.signal, fetcher, false, {
      process: async () => { executions++; return 'Summary.'; }
    }), { name: 'AbortError' });
    assert.equal(claims, 2);
    assert.equal(bodies[0], bodies[1]);
    assert.deepEqual(statuses, [200, 200]);
    assert.equal(executions, 1);
    assert.equal(workers.jobs(project.id).find(row => row.id === job.id)?.state, 'completed');
  } finally { api.dispose(); store.close(); }
});

test('authorization failures and single-run claims are never retried', async () => {
  for (const status of [401, 403, 503]) {
    let calls = 0;
    const fetcher = (async () => { calls++; return new Response('private error', { status }); }) as typeof fetch;
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', 'x'.repeat(43), new AbortController().signal, fetcher, true),
      error => error instanceof Error && !error.message.includes('private error'));
    assert.equal(calls, 1);
  }
});

test('a stalled heartbeat cannot extend local work past the last acknowledged lease', async () => {
  const store = new Store(':memory:');
  const api = createApi(store, 'worker-execution-test-token-012345678901234');
  try {
    const project = store.createProject('Stalled heartbeat');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 60);
    workers.enqueue(project.id, 'Report.', 'one');
    let completions = 0, stopped = false;
    const fetcher = (async (url, init) => {
      if (String(url).endsWith('/heartbeat')) {
        await delay(5000, undefined, { signal: init?.signal ?? undefined });
        throw new Error('unexpected');
      }
      if (String(url).endsWith('/complete')) completions++;
      const response = await api.request(new Request(url, init));
      if (String(url).endsWith('/claim')) {
        const data = await response.json() as { job: { expiresAt: string } };
        data.job.expiresAt = new Date(Date.now() + 300).toISOString();
        return Response.json(data);
      }
      return response;
    }) as typeof fetch;
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, new AbortController().signal, fetcher, true, {
      heartbeatMs: 5, executionTimeoutMs: 3000,
      process: async (_input, signal) => {
        try { await delay(5000, undefined, { signal }); return 'late'; }
        finally { stopped = signal.aborted; }
      }
    }), /WORKER_LEASE_LOST/u);
    assert.equal(stopped, true);
    assert.equal(completions, 0);
    assert.equal((workers.jobs(project.id)[0] as { state: string }).state, 'review');
  } finally { api.dispose(); store.close(); }
});

test('malformed heartbeat acknowledgements stop processing without submitting results', async () => {
  const store = new Store(':memory:');
  const api = createApi(store, 'worker-execution-test-token-012345678901234');
  try {
    const project = store.createProject('Malformed renewal');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 60);
    workers.enqueue(project.id, 'Report.', 'one');
    let completions = 0, heartbeats = 0;
    const fetcher = (async (url, init) => {
      if (String(url).endsWith('/complete')) completions++;
      if (String(url).endsWith('/heartbeat')) { heartbeats++; return Response.json({ expiresAt: 'invalid' }); }
      return api.request(new Request(url, init));
    }) as typeof fetch;
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, new AbortController().signal, fetcher, true, {
      heartbeatMs: 5, executionTimeoutMs: 3000,
      process: async (_input, signal) => { await delay(5000, undefined, { signal }); return 'late'; }
    }), /WORKER_LEASE_LOST/u);
    assert.equal(heartbeats, 1);
    assert.equal(completions, 0);
  } finally { api.dispose(); store.close(); }
});

test('expired claim acknowledgements never start a processor', async () => {
  const store = new Store(':memory:');
  const api = createApi(store, 'worker-execution-test-token-012345678901234');
  try {
    const project = store.createProject('Expired claim');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 60);
    workers.enqueue(project.id, 'Report.', 'one');
    let executions = 0;
    const fetcher = (async (url, init) => {
      const response = await api.request(new Request(url, init));
      const data = await response.json() as { job: { expiresAt: string } };
      data.job.expiresAt = '2000-01-01T00:00:00.000Z';
      return Response.json(data);
    }) as typeof fetch;
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, new AbortController().signal, fetcher, true, {
      process: async () => { executions++; return 'unexpected'; }
    }), /WORKER_LEASE_LOST/u);
    assert.equal(executions, 0);
  } finally { api.dispose(); store.close(); }
});

test('an acknowledged renewal extends the local deadline and permits completion', async () => {
  const store = new Store(':memory:');
  const api = createApi(store, 'worker-execution-test-token-012345678901234');
  try {
    const project = store.createProject('Renewed deadline');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 60);
    workers.enqueue(project.id, 'Report.', 'one');
    let heartbeats = 0;
    const fetcher = (async (url, init) => {
      const response = await api.request(new Request(url, init));
      if (String(url).endsWith('/claim')) {
        const data = await response.json() as { job: { expiresAt: string } };
        data.job.expiresAt = new Date(Date.now() + 300).toISOString();
        return Response.json(data);
      }
      if (String(url).endsWith('/heartbeat')) heartbeats++;
      return response;
    }) as typeof fetch;
    await runRemoteWorker('http://127.0.0.1:8767', worker.token, new AbortController().signal, fetcher, true, {
      heartbeatMs: 5, executionTimeoutMs: 3000,
      process: async (_input, signal) => { await delay(450, undefined, { signal }); return 'Summary'; }
    });
    assert.ok(heartbeats > 0);
    assert.equal((workers.jobs(project.id)[0] as { state: string }).state, 'completed');
  } finally { api.dispose(); store.close(); }
});
