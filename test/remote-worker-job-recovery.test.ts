import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { createApi } from '../src/api.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { runRemoteWorker, type WorkerJobFailure } from '../src/remote-worker-client.js';
import { Store } from '../src/storage.js';

test('a failed processor does not stop the worker or replay its expired job', async () => {
  const store = new Store(':memory:');
  const api = createApi(store, randomBytes(32).toString('hex'));
  const controller = new AbortController();
  let now = Date.now();
  const workers = new RemoteWorkers(store, () => now);
  try {
    const project = store.createProject('Recovery');
    const worker = workers.register(project.id, 'Worker', 120);
    const first = workers.enqueue(project.id, 'First report.', 'first');
    now++;
    const second = workers.enqueue(project.id, 'Second report.', 'second');
    const executions: string[] = [], failures: WorkerJobFailure[] = [], failureStates: string[] = [];
    const fetcher = (async (url, init) => {
      const response = await api.request(new Request(url, init));
      if (String(url).endsWith('/complete') && response.ok) controller.abort();
      return response;
    }) as typeof fetch;
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, controller.signal, fetcher, false, {
      process: async input => {
        executions.push(input);
        if (input === 'First report.') throw new Error('private processor detail');
        return 'Second summary.';
      },
      onJobFailure: code => {
        failures.push(code);
        const failed = workers.jobs(project.id).find(job => (job as { id: string }).id === first.id) as { state: string };
        failureStates.push(failed.state);
      }
    }), { name: 'AbortError' });
    assert.deepEqual(executions, ['First report.', 'Second report.']);
    assert.deepEqual(failures, ['WORKER_PROCESSING_FAILED']);
    assert.deepEqual(failureStates, ['review'], 'failure releases the lease immediately without waiting for expiry');
    const jobs = workers.jobs(project.id) as Array<{ id: string; state: string }>;
    assert.equal(jobs.find(job => job.id === first.id)?.state, 'review');
    assert.equal(jobs.find(job => job.id === second.id)?.state, 'completed');
  } finally { await api.dispose(); store.close(); }
});

test('abandon requires the exact live worker lease and cannot alter completed or foreign jobs', async () => {
  const store = new Store(':memory:');
  const api = createApi(store, randomBytes(32).toString('hex'));
  let now = Date.now();
  const workers = new RemoteWorkers(store, () => now);
  try {
    const project = store.createProject('Lease release');
    const other = store.createProject('Other project');
    const worker = workers.register(project.id, 'Owner', 120);
    const foreign = workers.register(other.id, 'Other', 120);
    const job = workers.enqueue(project.id, 'First report.', 'first');
    const lease = workers.claim(worker.token)!;
    const post = (token: string, body: object) => api.request(`/worker/v1/jobs/${job.id}/abandon`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body)
    });
    assert.equal((await post('invalid', { lease: lease.lease })).status, 401);
    assert.equal((await post(foreign.token, { lease: lease.lease })).status, 409);
    assert.equal((await post(worker.token, { lease: randomBytes(32).toString('base64url') })).status, 409);
    assert.equal((await post(worker.token, { lease: lease.lease, result: 'Forged' })).status, 400);
    const released = await post(worker.token, { lease: lease.lease });
    assert.equal(released.status, 200);
    assert.equal(released.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await released.json(), { id: job.id, state: 'review' });
    assert.equal((await post(worker.token, { lease: lease.lease })).status, 409);
    assert.throws(() => workers.complete(worker.token, job.id, lease.lease, 'Late result.'), /REMOTE_LEASE_INVALID/u);
    assert.equal(store.events(project.id).filter(event => event.type === 'remote.review').length, 1);
    const next = workers.enqueue(project.id, 'Second report.', 'second');
    const secondLease = workers.claim(worker.token)!;
    assert.equal(secondLease.id, next.id);
    workers.complete(worker.token, next.id, secondLease.lease, 'Result.');
    assert.throws(() => workers.abandon(worker.token, next.id, secondLease.lease), /REMOTE_LEASE_INVALID/u);
    const third = workers.enqueue(project.id, 'Third report.', 'third');
    const thirdLease = workers.claim(worker.token)!;
    now += 31_000;
    assert.throws(() => workers.abandon(worker.token, third.id, thirdLease.lease), /REMOTE_LEASE_INVALID/u);
    workers.reconcileExpired();
    assert.equal((workers.jobs(project.id).find(item => (item as { id: string }).id === third.id) as { state: string }).state, 'review');
  } finally { api.dispose(); store.close(); }
});

test('a lost completion acknowledgment does not rerun processing and later work proceeds', async () => {
  const store = new Store(':memory:');
  const api = createApi(store, randomBytes(32).toString('hex'));
  const controller = new AbortController();
  try {
    const project = store.createProject('Completion recovery');
    let now = Date.now();
    const workers = new RemoteWorkers(store, () => now);
    const worker = workers.register(project.id, 'Worker', 120);
    const first = workers.enqueue(project.id, 'First report.', 'first');
    now++;
    const second = workers.enqueue(project.id, 'Second report.', 'second');
    const executions: string[] = [], failures: WorkerJobFailure[] = [];
    const fetcher = (async (url, init) => {
      const response = await api.request(new Request(url, init));
      if (String(url).includes(`/jobs/${first.id}/complete`)) throw new Error('lost response');
      if (String(url).includes(`/jobs/${second.id}/complete`) && response.ok) controller.abort();
      return response;
    }) as typeof fetch;
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, controller.signal, fetcher, false, {
      process: async input => { executions.push(input); return 'Summary.'; },
      onJobFailure: code => failures.push(code)
    }), { name: 'AbortError' });
    assert.equal(executions.filter(input => input === 'First report.').length, 1);
    assert.equal(executions.filter(input => input === 'Second report.').length, 1);
    assert.deepEqual(failures, ['WORKER_COMPLETION_UNCERTAIN']);
    assert.ok((workers.jobs(project.id) as Array<{ state: string }>).every(job => job.state === 'completed'));
  } finally { await api.dispose(); store.close(); }
});
