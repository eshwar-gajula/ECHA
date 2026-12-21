import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { createApi } from '../src/api.js';
import { RemoteWorkers, parseRemoteJobPageQuery } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';

test('older review jobs remain reachable after more than 100 newer completed jobs', () => {
  const store = new Store(':memory:');
  let now = Date.now();
  try {
    const project = store.createProject('Paging'), other = store.createProject('Other');
    const workers = new RemoteWorkers(store, () => now);
    const worker = workers.register(project.id, 'Worker', 3600);
    const old = workers.enqueue(project.id, 'Older review', 'older');
    const lease = workers.claim(worker.token)!;
    workers.abandon(worker.token, old.id, lease.lease);
    for (let i = 0; i < 105; i++) {
      now++;
      const job = workers.enqueue(project.id, 'Synthetic report ' + i, 'job-' + i);
      const claimed = workers.claim(worker.token)!;
      workers.complete(worker.token, job.id, claimed.lease, 'Summary ' + i);
    }
    const foreign = workers.enqueue(other.id, 'Other project', 'foreign');
    assert.ok(!workers.jobs(project.id).some(job => job.id === old.id), 'legacy recent list is bounded');
    assert.deepEqual(workers.jobPage(project.id, { state: 'review', limit: 50 }).jobs.map(job => job.id), [old.id]);
    const seen: string[] = [];
    let before: string | undefined;
    do {
      const page = workers.jobPage(project.id, { state: 'completed', limit: 17, ...(before ? { before } : {}) });
      seen.push(...page.jobs.map(job => job.id));
      before = page.nextBefore ?? undefined;
    } while (before);
    assert.equal(seen.length, 105); assert.equal(new Set(seen).size, 105);
    assert.throws(() => workers.jobPage(project.id, { state: 'review', limit: 1, before: foreign.id }), /INVALID_REMOTE_JOB_CURSOR/u);
    assert.throws(() => workers.jobPage(project.id, { state: 'review', limit: 1, before: seen[0]! }), /INVALID_REMOTE_JOB_CURSOR/u,
      'a cursor cannot silently cross state filters');
  } finally { store.close(); }
});

test('authenticated pagination rejects ambiguous queries and foreign cursors, with no-store responses', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const api = createApi(store, token);
  try {
    const project = store.createProject('Owner'), other = store.createProject('Other');
    const workers = new RemoteWorkers(store);
    const first = workers.enqueue(project.id, 'First', 'first'), second = workers.enqueue(project.id, 'Second', 'second');
    const foreign = workers.enqueue(other.id, 'Foreign', 'foreign');
    const path = `/v1/projects/${project.id}/remote-jobs`;
    const get = (query: string) => api.request(path + query, { headers: { authorization: `Bearer ${token}` } });
    assert.equal((await api.request(path)).status, 401);
    for (const query of ['?state=other', '?state=review&state=queued', '?limit=0', '?limit=101', '?limit=01', '?before=bad', '?extra=1', `?before=${foreign.id}`]) {
      assert.equal((await get(query)).status, 400, query);
    }
    assert.deepEqual(parseRemoteJobPageQuery(new URLSearchParams()), { state: 'review', limit: 50 });
    const response = await get('?state=queued&limit=1');
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
    const page = await response.json() as { jobs: Array<{ id: string }>; nextBefore: string };
    assert.equal(page.jobs.length, 1); assert.equal(page.nextBefore, page.jobs[0]?.id);
    const next = await (await get(`?state=queued&limit=1&before=${page.nextBefore}`)).json() as { jobs: Array<{ id: string }>; nextBefore: string | null };
    assert.deepEqual(new Set([page.jobs[0]?.id, next.jobs[0]?.id]), new Set([first.id, second.id]));
    assert.equal(next.nextBefore, null);
  } finally { api.dispose(); store.close(); }
});
