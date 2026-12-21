import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { runRemoteWorker } from '../src/remote-worker-client.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';

test('multiple lost committed claim responses recover the same lease without a busy collision', { timeout: 15_000 }, async () => {
  const store = new Store(':memory:');
  const api = createApi(store, randomBytes(32).toString('hex'));
  try {
    const project = store.createProject('Claim recovery');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 120);
    const first = workers.enqueue(project.id, 'First report.', 'first');
    const second = workers.enqueue(project.id, 'Second report.', 'second');
    store.db.prepare('UPDATE remote_jobs SET created_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z', first.id);
    const requests: string[] = [], executions: string[] = [];
    const controller = new AbortController();
    const transport: typeof fetch = async (url, init) => {
      const response = await api.request(new Request(url, init));
      if (String(url).endsWith('/claim')) {
        assert.equal(response.status, 200);
        requests.push(String(init?.body));
        if (requests.length <= 2) throw new Error('response lost after claim committed');
      }
      if (String(url).includes(`/jobs/${second.id}/complete`) && response.ok) {
        // Let the completion acknowledgment reach the worker before stopping.
        setImmediate(() => controller.abort(new Error('fixture complete')));
      }
      return response;
    };
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, controller.signal, transport, false, {
      process: async input => { executions.push(input); return 'Summary.'; }
    }), { name: 'AbortError' });
    assert.equal(new Set(requests.slice(0, 3)).size, 1);
    assert.deepEqual(executions, ['First report.', 'Second report.']);
    const jobs = workers.jobs(project.id);
    assert.equal(jobs.find(job => job.id === first.id)?.state, 'completed');
    assert.equal(jobs.find(job => job.id === second.id)?.state, 'completed');
    assert.equal(store.events(project.id).filter(event => event.type === 'remote.leased').length, 2);
  } finally { await api.dispose(); store.close(); }
});
