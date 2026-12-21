import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { runRemoteWorker } from '../src/remote-worker-client.js';
import { Store } from '../src/storage.js';

test('damaged successful claim bodies recover the already leased job with the original nonce', async t => {
  const corruptions: Array<[string, () => Response]> = [
    ['missing body', () => new Response(null, { status: 204 })],
    ['oversized declared body', () => new Response('ignored', { headers: { 'content-length': '128001' } })],
    ['invalid length header', () => new Response('ignored', { headers: { 'content-length': 'invalid' } })],
    ['oversized streamed body', () => new Response('x'.repeat(128001))]
  ];
  await Promise.all(corruptions.map(([name, corrupt]) => t.test(name, async () => {
    const store = new Store(':memory:');
    const api = createApi(store, randomBytes(32).toString('hex'));
    try {
      const project = store.createProject('Claim recovery');
      const workers = new RemoteWorkers(store);
      const worker = workers.register(project.id, 'Worker', 60);
      const job = workers.enqueue(project.id, 'A bounded report.', 'claim-recovery');
      const nonces: string[] = [];
      let executions = 0;
      const fetcher = (async (url, init) => {
        const request = new Request(url, init);
        if (String(url).endsWith('/claim')) {
          const body = await request.clone().json() as { nonce: string };
          nonces.push(body.nonce);
          const response = await api.request(request);
          if (nonces.length === 1) {
            assert.equal(response.status, 200);
            assert.ok((await response.json() as { job: unknown }).job);
            return corrupt();
          }
          return response;
        }
        return api.request(request);
      }) as typeof fetch;
      await runRemoteWorker('http://127.0.0.1:8767', worker.token, AbortSignal.timeout(10000), fetcher, true, {
        process: async input => { executions++; return input; }
      });
      assert.equal(nonces.length, 2);
      assert.equal(nonces[0], nonces[1]);
      assert.equal(executions, 1);
      assert.equal((workers.jobs(project.id).find(row => row.id === job.id))?.state, 'completed');
    } finally { api.dispose(); store.close(); }
  })));
});
