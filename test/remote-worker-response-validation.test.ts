import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { runRemoteWorker } from '../src/remote-worker-client.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';

const testCredential = () => randomBytes(32).toString('hex');
const syntheticPrivateText = () => ['password', 'synthetic-sensitive-value'].join('=');

test('queue rejects credential formats recognized by the worker before persisting or disclosing', async () => {
  const store = new Store(':memory:');
  const api = createApi(store, testCredential());
  try {
    const project = store.createProject('Queue privacy');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 60);
    // This format is recognized by the shared redactor even without an
    // Authorization header or a named credential assignment.
    const privateInput = ['Basic', randomBytes(24).toString('base64')].join(' ');
    assert.throws(() => workers.enqueue(project.id, privateInput, 'private'), /INVALID_REMOTE_JOB/u);
    const privateKey = ['ghp_', randomBytes(20).toString('hex')].join('');
    assert.throws(() => workers.enqueue(project.id, 'A normal report.', privateKey), /INVALID_REMOTE_JOB/u);
    assert.equal(workers.jobs(project.id).length, 0);
    const claim = await api.request('/worker/v1/claim', { method: 'POST', headers: { authorization: `Bearer ${worker.token}` } });
    assert.equal(claim.status, 200);
    assert.deepEqual(await claim.json(), { job: null });
    const normal = workers.enqueue(project.id, 'A normal report.', 'normal');
    assert.equal(workers.claim(worker.token)?.id, normal.id);
  } finally { api.dispose(); store.close(); }
});

test('worker rejects altered authenticated claim responses before invoking a processor', async () => {
  const store = new Store(':memory:');
  const api = createApi(store, testCredential());
  try {
    const project = store.createProject('Protocol validation');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 60);
    workers.enqueue(project.id, 'A normal report.', 'one');
    let processed = 0;
    const fetcher = (async (url, init) => {
      const response = await api.request(new Request(url, init));
      if (String(url).endsWith('/claim')) {
        const body = await response.json() as { job: Record<string, unknown> };
        body.job.input = syntheticPrivateText();
        return Response.json(body);
      }
      return response;
    }) as typeof fetch;
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, AbortSignal.timeout(5000), fetcher, true,
      { process: async () => { processed++; return 'unexpected'; } }), /INVALID_WORKER_JOB/u);
    assert.equal(processed, 0);
    assert.equal((workers.jobs(project.id)[0] as { state: string }).state, 'leased');
  } finally { api.dispose(); store.close(); }
});

test('worker rejects extra protocol fields and malformed completion acknowledgments', async () => {
  const store = new Store(':memory:');
  const api = createApi(store, testCredential());
  try {
    const project = store.createProject('Protocol validation');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 60);
    let claims = 0;
    const badClaim = (async (url, init) => {
      claims++;
      const response = await api.request(new Request(url, init));
      return Response.json({ ...await response.json() as object, unexpected: true });
    }) as typeof fetch;
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, AbortSignal.timeout(5000), badClaim, true),
      /INVALID_WORKER_RESPONSE/u);
    assert.equal(claims, 2, 'an invalid successful claim is retried once with the same nonce');
    workers.enqueue(project.id, 'A normal report.', 'one');
    let executions = 0;
    const badReceipt = (async (url, init) => {
      const response = await api.request(new Request(url, init));
      return String(url).endsWith('/complete') ? Response.json({ ...await response.json() as object, unexpected: true }) : response;
    }) as typeof fetch;
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, AbortSignal.timeout(5000), badReceipt, true,
      { process: async input => { executions++; return input; } }), /WORKER_COMPLETION_UNCERTAIN/u);
    assert.equal(executions, 1);
    assert.equal((workers.jobs(project.id)[0] as { state: string }).state, 'completed');
  } finally { api.dispose(); store.close(); }
});

test('worker rejects secret-shaped processor output before submission', async () => {
  const store = new Store(':memory:');
  const api = createApi(store, testCredential());
  try {
    const project = store.createProject('Output privacy');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 60);
    workers.enqueue(project.id, 'A normal report.', 'one');
    let completions = 0;
    const fetcher = (async (url, init) => {
      if (String(url).endsWith('/complete')) completions++;
      return api.request(new Request(url, init));
    }) as typeof fetch;
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, AbortSignal.timeout(5000), fetcher, true,
      { process: async () => syntheticPrivateText() }), /INVALID_REMOTE_RESULT/u);
    assert.equal(completions, 0);
  } finally { api.dispose(); store.close(); }
});
