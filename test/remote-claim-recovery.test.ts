import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createApi } from '../src/api.js';
import { recoverDatabase } from '../src/database-recovery.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { runRemoteWorker } from '../src/remote-worker-client.js';
import { Store } from '../src/storage.js';
import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';

const nonce = (now: number) => `${now}.${randomBytes(32).toString('base64url')}`;

test('a lost claim response recovers the exact lease after restart and never claims a different job', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-claim-receipt-'));
  const path = join(directory, 'echa.db');
  let store = new Store(path), now = Date.now();
  try {
    const project = store.createProject('Claim owner'), other = store.createProject('Other');
    let workers = new RemoteWorkers(store, () => now);
    const worker = workers.register(project.id, 'Worker', 600);
    const colleague = workers.register(project.id, 'Colleague', 600);
    const outsider = workers.register(other.id, 'Outsider', 600);
    const first = workers.enqueue(project.id, 'First report.', 'first');
    now++;
    const second = workers.enqueue(project.id, 'Second report.', 'second');
    const key = nonce(now), claim = workers.claim(worker.token, key)!;
    assert.equal(claim.id, first.id);
    const row = store.db.prepare('SELECT * FROM remote_claim_receipts WHERE job_id=?').get(first.id)!;
    assert.ok(!JSON.stringify(row).includes(claim.lease));
    assert.throws(() => store.db.prepare('UPDATE remote_claim_receipts SET job_id=? WHERE job_id=?').run(second.id, first.id), /IMMUTABLE/u);
    store.close(); store = new Store(path); workers = new RemoteWorkers(store, () => now);
    assert.deepEqual(workers.claim(worker.token, key), claim);
    assert.throws(() => workers.claim(worker.token, nonce(now)), /WORKER_BUSY/u);
    // A nonce is scoped to its authenticated worker and project.
    assert.equal(workers.claim(outsider.token, key), null);
    const separate = workers.claim(colleague.token, key)!;
    assert.equal(separate.id, second.id);
    assert.notEqual(separate.lease, claim.lease);
    workers.complete(worker.token, first.id, claim.lease, 'Summary.');
    assert.throws(() => workers.claim(worker.token, key), /REMOTE_CLAIM_STALE/u);
    now += 31_000;
    assert.throws(() => workers.claim(colleague.token, key), /REMOTE_CLAIM_STALE/u);
    now += 90_000;
    assert.throws(() => workers.claim(worker.token, key), /REMOTE_CLAIM_STALE/u);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('worker retries a lost claim response without invoking its processor twice', { timeout: 12_000 }, async () => {
  const store = new Store(':memory:'), api = createApi(store, randomBytes(32).toString('hex'));
  const controller = new AbortController();
  try {
    const project = store.createProject('Lost response'), workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 120);
    const job = workers.enqueue(project.id, 'Report.', 'job');
    const claimBodies: string[] = [], processed: string[] = [];
    const fetcher = (async (url, init) => {
      const response = await api.request(new Request(url, init));
      if (String(url).endsWith('/claim')) {
        claimBodies.push(String(init?.body));
        if (claimBodies.length === 1) throw new Error('response lost after commit');
      }
      if (String(url).endsWith('/complete') && response.ok) controller.abort();
      return response;
    }) as typeof fetch;
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, controller.signal, fetcher, false, {
      process: async input => { processed.push(input); return 'Summary.'; }
    }), { name: 'AbortError' });
    assert.equal(claimBodies.length, 2);
    assert.equal(claimBodies[0], claimBodies[1]);
    assert.deepEqual(processed, ['Report.']);
    assert.equal(workers.jobs(project.id).find(row => row.id === job.id)?.state, 'completed');
  } finally { await api.dispose(); store.close(); }
});

test('claim input is validated and backup retains the receipt schema and immutable trigger', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-claim-backup-')), path = join(directory, 'echa.db');
  const store = new Store(path), token = randomBytes(32).toString('hex'), api = createApi(store, token);
  try {
    const project = store.createProject('Backup'), workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 120);
    const job = workers.enqueue(project.id, 'Report.', 'job');
    const key = nonce(Date.now());
    const post = (body: string) => api.request('/worker/v1/claim', { method: 'POST', headers: { authorization: `Bearer ${worker.token}` }, body });
    for (const body of ['null', '{', '{"nonce":"bad"}', JSON.stringify({ nonce: key, extra: true })]) assert.equal((await post(body)).status, 400);
    const claimed = await (await post(JSON.stringify({ nonce: key }))).json() as { job: { id: string; lease: string } };
    assert.equal(claimed.job.id, job.id);
    const backup = await recoverDatabase(path, join(directory, 'backup'));
    const restored = new Store(backup);
    try { assert.deepEqual(new RemoteWorkers(restored).claim(worker.token, key), claimed.job); }
    finally { restored.close(); }
  } finally { await api.dispose(); store.close(); rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('schema 84 upgrades without losing jobs and rejects an incompatible receipt table', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-claim-migration-')), path = join(directory, 'echa.db');
  let store: Store | undefined = new Store(path);
  try {
    const project = store.createProject('Existing'), workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 120);
    const job = workers.enqueue(project.id, 'Existing report.', 'existing');
    store.db.exec('DROP TABLE remote_claim_receipts; PRAGMA user_version=84');
    store.close(); store = undefined;
    store = new Store(path);
    assert.equal(Number(store.db.prepare('PRAGMA user_version').get()?.user_version), DATABASE_SCHEMA_VERSION);
    assert.equal(new RemoteWorkers(store).claim(worker.token, nonce(Date.now()))?.id, job.id);
    store.db.exec('DROP TABLE remote_claim_receipts; CREATE TABLE remote_claim_receipts (bad TEXT); PRAGMA user_version=84');
    store.close(); store = undefined;
    assert.throws(() => new Store(path), /INVALID_REMOTE_CLAIM_SCHEMA/u);
    const check = new DatabaseSync(path, { readOnly: true });
    try { assert.equal(Number(check.prepare('PRAGMA user_version').get()?.user_version), 84); }
    finally { check.close(); }
  } finally { store?.close(); rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('backup rejects a modified claim receipt trigger', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-claim-tamper-')), path = join(directory, 'echa.db');
  const store = new Store(path);
  try {
    store.db.exec('DROP TRIGGER remote_claim_receipts_immutable');
    await assert.rejects(recoverDatabase(path, join(directory, 'backup')), /UNSUPPORTED_ECHA_DATABASE/u);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('truncated successful claim response retries the same nonce once', { timeout: 12_000 }, async () => {
  const store = new Store(':memory:'), api = createApi(store, randomBytes(32).toString('hex'));
  const controller = new AbortController();
  try {
    const project = store.createProject('Truncation'), workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 120);
    const job = workers.enqueue(project.id, 'Report.', 'job');
    const bodies: string[] = []; let processed = 0;
    const fetcher = (async (url, init) => {
      const response = await api.request(new Request(url, init));
      if (String(url).endsWith('/claim')) {
        bodies.push(String(init?.body));
        if (bodies.length === 1) return new Response('{"job":');
      }
      if (String(url).endsWith('/complete') && response.ok) controller.abort();
      return response;
    }) as typeof fetch;
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, controller.signal, fetcher, true,
      { process: async () => { processed++; return 'Summary.'; } }), { name: 'AbortError' });
    assert.equal(bodies.length, 2); assert.equal(bodies[0], bodies[1]); assert.equal(processed, 1);
    assert.equal(workers.jobs(project.id).find(row => row.id === job.id)?.state, 'completed');
  } finally { await api.dispose(); store.close(); }
});

test('clock skew fails closed without polling or acquiring work', async () => {
  const store = new Store(':memory:'), api = createApi(store, randomBytes(32).toString('hex'));
  try {
    const project = store.createProject('Clock'), workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 120);
    const job = workers.enqueue(project.id, 'Report.', 'job');
    let requests = 0;
    const fetcher = (async (url, init) => {
      requests++;
      return api.request(new Request(url, { ...init, body: JSON.stringify({ nonce: nonce(Date.now() + 60_000) }) }));
    }) as typeof fetch;
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, new AbortController().signal, fetcher),
      /WORKER_CLAIM_CLOCK_OR_NONCE_STALE/u);
    assert.equal(requests, 1); assert.equal(workers.jobs(project.id).find(row => row.id === job.id)?.state, 'queued');
  } finally { await api.dispose(); store.close(); }
});

test('a different live claim stops the worker instead of polling another process lease', async () => {
  const store = new Store(':memory:'), api = createApi(store, randomBytes(32).toString('hex'));
  try {
    const project = store.createProject('Busy'), workers = new RemoteWorkers(store);
    const worker = workers.register(project.id, 'Worker', 120);
    const job = workers.enqueue(project.id, 'Report.', 'job');
    workers.claim(worker.token, nonce(Date.now()));
    let requests = 0;
    const fetcher = (async (url, init) => { requests++; return api.request(new Request(url, init)); }) as typeof fetch;
    await assert.rejects(runRemoteWorker('http://127.0.0.1:8767', worker.token, new AbortController().signal, fetcher), /WORKER_CLAIM_BUSY/u);
    assert.equal(requests, 1); assert.equal(workers.jobs(project.id).find(row => row.id === job.id)?.state, 'leased');
  } finally { await api.dispose(); store.close(); }
});

test('migration rejects a no-op trigger and altered foreign keys atomically', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-claim-tamper-')), path = join(directory, 'echa.db');
  let store: Store | undefined = new Store(path);
  try {
    store.db.exec(`DROP TRIGGER remote_claim_receipts_immutable;
      CREATE TRIGGER remote_claim_receipts_immutable BEFORE UPDATE ON remote_claim_receipts BEGIN SELECT 1; END;
      PRAGMA user_version=84`);
    store.close(); store = undefined;
    assert.throws(() => new Store(path), /INVALID_REMOTE_CLAIM_SCHEMA/u);
    let raw = new DatabaseSync(path);
    try {
      assert.equal(Number(raw.prepare('PRAGMA user_version').get()?.user_version), 84);
      raw.exec(`DROP TABLE remote_claim_receipts; CREATE TABLE remote_claim_receipts (
        project_id TEXT NOT NULL, worker_id TEXT NOT NULL, nonce TEXT NOT NULL,
        job_id TEXT NOT NULL, expires_at INTEGER NOT NULL, PRIMARY KEY(project_id,worker_id,nonce));`);
    } finally { raw.close(); }
    assert.throws(() => new Store(path), /INVALID_REMOTE_CLAIM_SCHEMA/u);
    raw = new DatabaseSync(path, { readOnly: true });
    try { assert.equal(Number(raw.prepare('PRAGMA user_version').get()?.user_version), 84); }
    finally { raw.close(); }
  } finally { store?.close(); rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
