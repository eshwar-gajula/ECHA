import assert from 'node:assert/strict';
import { test } from 'node:test';
import { serve } from '@hono/node-server';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApi } from '../src/api.js';
import { runRemoteWorker } from '../src/remote-worker-client.js';
import { computeRemoteNumericStats, parseRemoteNumbers } from '../src/remote-numeric-stats.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';
import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';

test('numeric statistics are bounded and deterministic', () => {
  assert.deepEqual(JSON.parse(computeRemoteNumericStats('[1,2,3]')), { count: 3, min: 1, max: 3, mean: 2, variance: 2 / 3 });
  for (const input of ['[]', '[null]', '[1e999]', '[1000000000001]', JSON.stringify(Array(1001).fill(0)), '{}']) {
    assert.equal(parseRemoteNumbers(input), null);
    assert.throws(() => computeRemoteNumericStats(input), /INVALID_REMOTE_NUMBERS/u);
  }
});

test('schema 85 migration retains existing text workers and jobs', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-worker-migration-')), path = join(directory, 'test.db');
  let store = new Store(path);
  try {
    const project = store.createProject('Migration');
    store.setProjectPrivacyPolicy(project.id, 0, 'cloud-assisted');
    const workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Existing', 3600);
    const job = workers.enqueue(project.id, 'Existing text', 'old');
    store.db.exec(`DROP INDEX remote_jobs_capability_queue;
      ALTER TABLE remote_workers DROP COLUMN work_type; ALTER TABLE remote_jobs DROP COLUMN work_type;
      PRAGMA user_version=85`);
    store.close(); store = new Store(path);
    assert.equal(Number(store.db.prepare('PRAGMA user_version').get()?.user_version), DATABASE_SCHEMA_VERSION);
    const reopened = new RemoteWorkers(store);
    assert.equal(reopened.claim(worker.token)?.id, job.id);
    assert.equal((reopened.list(project.id)[0] as { capability: string }).capability, 'text-summary');
  } finally { store.close(); rmSync(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }); }
});

test('real loopback numeric worker claims only its registered capability and completes via API', async () => {
  const store = new Store(':memory:');
  const token = randomBytes(32).toString('hex'), app = createApi(store, token);
  const server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  try {
    if (!server.address()) await once(server, 'listening');
    const address = server.address(); assert.ok(address && typeof address !== 'string');
    const project = store.createProject('HTTP numeric');
    store.setProjectPrivacyPolicy(project.id, 0, 'cloud-assisted');
    const post = (path: string, body: object) => app.request(`/v1/projects/${project.id}/${path}`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body)
    });
    const registration = await post('remote-workers', { name: 'Numeric', ttlSeconds: 3600, capability: 'numeric-stats' });
    assert.equal(registration.status, 201);
    const worker = await registration.json() as { token: string };
    assert.equal((await post('remote-jobs', { input: '[1,2,3]', key: 'stats', capability: 'numeric-stats' })).status, 201);
    await runRemoteWorker(`http://127.0.0.1:${address.port}`, worker.token, new AbortController().signal, fetch, true, { capability: 'numeric-stats' });
    const page = new RemoteWorkers(store).jobPage(project.id, { state: 'completed', limit: 50 });
    assert.equal(page.jobs[0]?.result, computeRemoteNumericStats('[1,2,3]'));
  } finally {
    if ('closeAllConnections' in server) server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve())); app.dispose(); store.close();
  }
});

test('capability matching fences jobs, validates result and preserves capability on reviewed retry', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Numeric');
    store.setProjectPrivacyPolicy(project.id, 0, 'cloud-assisted');
    const workers = new RemoteWorkers(store);
    const text = workers.register(project.id, 'Text', 3600);
    const numbers = workers.register(project.id, 'Numbers', 3600, 20000, 'numeric-stats');
    const job = workers.enqueue(project.id, '[1,2,3]', 'numbers', 'numeric-stats');
    assert.throws(() => workers.enqueue(project.id, '[1,2,3]', 'numbers', 'text-summary'), /REMOTE_JOB_CONFLICT/u);
    assert.equal(workers.claim(text.token), null);
    const claim = workers.claim(numbers.token); assert.ok(claim); assert.equal(claim.capability, 'numeric-stats');
    assert.throws(() => workers.complete(numbers.token, job.id, claim.lease, '{"count":3}'), /INVALID_REMOTE_RESULT/u);
    workers.abandon(numbers.token, job.id, claim.lease);
    const retry = workers.retryReviewed(project.id, job.id);
    const next = workers.claim(numbers.token); assert.ok(next); assert.equal(next.id, retry.id);
    workers.complete(numbers.token, next.id, next.lease, computeRemoteNumericStats(next.input));
    assert.equal(workers.jobPage(project.id, { state: 'completed', limit: 50 }).jobs[0]?.capability, 'numeric-stats');
  } finally { store.close(); }
});
