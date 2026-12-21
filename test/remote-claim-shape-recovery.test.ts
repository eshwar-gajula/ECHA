import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { runRemoteWorker } from '../src/remote-worker-client.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';

test('a damaged nested claim recovers its committed lease with the same nonce', { timeout: 10_000 }, async () => {
  const store = new Store(':memory:'), api = createApi(store, randomBytes(32).toString('hex'));
  const stop = new AbortController();
  try {
    const project = store.createProject('Claim recovery'), workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 120);
    const job = workers.enqueue(project.id, 'Report.', 'first');
    const requests: string[] = []; let executions = 0;
    const transport = (async (url, init) => {
      const response = await api.request(new Request(url, init));
      if (String(url).endsWith('/claim')) {
        requests.push(String(init?.body));
        if (requests.length === 1) {
          const body = await response.json() as { job: Record<string, unknown> };
          return Response.json({ job: { ...body.job, lease: 'damaged' } });
        }
      }
      return response;
    }) as typeof fetch;
    await runRemoteWorker('http://127.0.0.1:8767', worker.token, stop.signal, transport, true, {
      process: async () => { executions++; return 'Summary.'; }
    });
    assert.equal(requests.length, 2); assert.equal(requests[0], requests[1]); assert.equal(executions, 1);
    assert.equal(workers.jobs(project.id).find(item => item.id === job.id)?.state, 'completed');
  } finally { await api.dispose(); store.close(); }
});

test('repeated malformed successful claims fail closed after one recovery attempt', { timeout: 10_000 }, async () => {
  const bodies: string[] = [];
  const transport = (async (_url, init) => {
    bodies.push(String(init?.body));
    return Response.json({ job: { id: 'damaged' } });
  }) as typeof fetch;
  await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', 'x'.repeat(43), new AbortController().signal, transport),
    /INVALID_WORKER_RESPONSE/u);
  assert.equal(bodies.length, 2); assert.equal(bodies[0], bodies[1]);
});
