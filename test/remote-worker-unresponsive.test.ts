import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { runRemoteWorker, type WorkerJobFailure } from '../src/remote-worker-client.js';
import { Store } from '../src/storage.js';

test('an unresponsive aborted processor stops polling before another job can be claimed', { timeout: 5000 }, async () => {
  const store = new Store(':memory:'), api = createApi(store, randomBytes(32).toString('hex'));
  try {
    const project = store.createProject('Unresponsive worker'), workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 60);
    const first = workers.enqueue(project.id, 'First report.', 'first');
    const second = workers.enqueue(project.id, 'Second report.', 'second');
    store.db.prepare('UPDATE remote_jobs SET created_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z', first.id);
    let claims = 0, executions = 0, completions = 0, processorSignal: AbortSignal | undefined;
    const failures: WorkerJobFailure[] = [];
    const transport: typeof fetch = async (url, init) => {
      if (String(url).endsWith('/claim')) claims++;
      if (String(url).endsWith('/complete')) completions++;
      return api.request(new Request(url, init));
    };
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, new AbortController().signal, transport, false, {
      executionTimeoutMs: 20, onJobFailure: failure => failures.push(failure),
      process: async (_input, signal) => { executions++; processorSignal = signal; return await new Promise<string>(() => {}); }
    }), /WORKER_PROCESSOR_UNRESPONSIVE/u);
    assert.equal(processorSignal?.aborted, true);
    assert.equal(claims, 1); assert.equal(executions, 1); assert.equal(completions, 0);
    assert.deepEqual(failures, ['WORKER_PROCESSOR_UNRESPONSIVE']);
    const jobs = workers.jobs(project.id) as Array<{ id: string; state: string }>;
    assert.equal(jobs.find(job => job.id === first.id)?.state, 'leased', 'a still-running processor retains its fence');
    assert.equal(jobs.find(job => job.id === second.id)?.state, 'queued');
    store.db.prepare('UPDATE remote_jobs SET lease_expires_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z', first.id);
    workers.reconcileExpired();
    assert.equal(workers.jobs(project.id).find(job => job.id === first.id)?.state, 'review');
  } finally { api.dispose(); store.close(); }
});
