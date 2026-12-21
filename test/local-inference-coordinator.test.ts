import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { LocalInferenceCoordinator } from '../src/local-inference-coordinator.js';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'echa-inference-'));
  const path = join(dir, 'leases.sqlite');
  // Ordinary ownership tests must survive heavily loaded Windows CI scheduling.
  // Expiry-specific tests set their own short leases explicitly.
  const options = { databasePath: path, leaseMs: 30_000, waitTimeoutMs: 15_000, pollMs: 10 };
  return { path, options, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('independent connections serialize ownership and release immediately', async () => {
  const f = fixture();
  const a = new LocalInferenceCoordinator(f.options), b = new LocalInferenceCoordinator(f.options);
  try {
    const first = await a.acquire('model');
    first.assertOwned();
    let granted = false;
    const waiting = b.acquire('model').then(lease => { granted = true; return lease; });
    await new Promise(resolve => setTimeout(resolve, 35));
    assert.equal(granted, false);
    const independent = await b.acquire('other-model');
    independent.release(); first.release();
    const second = await waiting;
    second.assertOwned(); second.release();
    assert.equal(first.signal.aborted, true);
    assert.throws(() => first.assertOwned(), /RELEASED/);
  } finally { a.close(); b.close(); f.cleanup(); }
});

test('waiting cancellation and timeout leave the existing owner intact', async () => {
  const f = fixture();
  const a = new LocalInferenceCoordinator(f.options);
  const b = new LocalInferenceCoordinator({ ...f.options, waitTimeoutMs: 100 });
  try {
    const lease = await a.acquire('model');
    const controller = new AbortController();
    const pending = b.acquire('model', controller.signal);
    controller.abort();
    await assert.rejects(pending, /CANCELLED/);
    await assert.rejects(b.acquire('model'), /TIMEOUT/);
    lease.assertOwned(); lease.release();
  } finally { a.close(); b.close(); f.cleanup(); }
});

test('lost ownership aborts inference and a stale release cannot delete the replacement', async () => {
  const f = fixture();
  const a = new LocalInferenceCoordinator(f.options), b = new LocalInferenceCoordinator(f.options);
  const raw = new DatabaseSync(f.path);
  try {
    const old = await a.acquire('model');
    raw.exec('UPDATE inference_leases SET expires_ms=0');
    const replacement = await b.acquire('model');
    assert.throws(() => old.assertOwned(), /LEASE_LOST/);
    assert.equal(old.signal.aborted, true);
    old.release();
    replacement.assertOwned(); replacement.release();
  } finally { raw.close(); a.close(); b.close(); f.cleanup(); }
});

test('resource capacity disagreement fails closed and close aborts active and waiting work', async () => {
  const f = fixture();
  const a = new LocalInferenceCoordinator(f.options);
  const b = new LocalInferenceCoordinator({ ...f.options, concurrency: 2 });
  const c = new LocalInferenceCoordinator(f.options);
  try {
    const lease = await a.acquire('model');
    await assert.rejects(b.acquire('model'), /CAPACITY_MISMATCH/);
    const waiting = a.acquire('model');
    a.close();
    assert.equal(lease.signal.aborted, true);
    await assert.rejects(waiting, /CLOSED/);
    await assert.rejects(a.acquire('model'), /CLOSED/);
    const raw = new DatabaseSync(f.path);
    try { raw.exec('UPDATE inference_leases SET expires_ms=0'); } finally { raw.close(); }
    const replacement = await c.acquire('model');
    replacement.release();
  } finally { a.close(); b.close(); c.close(); f.cleanup(); }
});

test('closing an owner retains its slot until expiry while provider cancellation settles', async () => {
  const f = fixture();
  const owner = new LocalInferenceCoordinator(f.options);
  const contender = new LocalInferenceCoordinator({ ...f.options, waitTimeoutMs: 100 });
  const raw = new DatabaseSync(f.path);
  try {
    const lease = await owner.acquire('model');
    owner.close();
    assert.equal(lease.signal.aborted, true);
    assert.match(String(lease.signal.reason), /CLOSED/);
    assert.equal((raw.prepare('SELECT count(*) AS n FROM inference_leases').get() as { n: number }).n, 1);
    // A late release cannot use the closed connection to remove the slot.
    lease.release();
    await assert.rejects(contender.acquire('model'), /TIMEOUT/);
    // Simulate the passage of the lease deadline without relying on CI timing.
    raw.exec('UPDATE inference_leases SET expires_ms=0');
    // Wait for the persisted lease to expire using a longer acquisition budget.
    const replacementOwner = new LocalInferenceCoordinator(f.options);
    try {
      const replacement = await replacementOwner.acquire('model');
      replacement.assertOwned(); replacement.release();
    } finally { replacementOwner.close(); }
  } finally { raw.close(); owner.close(); contender.close(); f.cleanup(); }
});

test('renewal keeps a live lease while ownership loss aborts automatically', async () => {
  const f = fixture();
  const a = new LocalInferenceCoordinator({ ...f.options, leaseMs: 3000 });
  const raw = new DatabaseSync(f.path);
  try {
    const lease = await a.acquire('model');
    // Wait for a database-confirmed renewal rather than assuming a timer ran.
    const initial = (raw.prepare('SELECT expires_ms FROM inference_leases').get() as { expires_ms: number }).expires_ms;
    const deadline = Date.now() + 5000;
    while ((raw.prepare('SELECT expires_ms FROM inference_leases').get() as { expires_ms: number }).expires_ms <= initial) {
      if (Date.now() >= deadline) throw new Error('Lease did not renew');
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    lease.assertOwned();
    raw.exec('UPDATE inference_leases SET expires_ms=0');
    await once(lease.signal, 'abort', { signal: AbortSignal.timeout(2000) });
    assert.match(String(lease.signal.reason), /LEASE_LOST/);
    lease.release();
  } finally { raw.close(); a.close(); f.cleanup(); }
});

test('temporary SQLite locks are retried without extending an unproven lease', async () => {
  const f = fixture();
  const a = new LocalInferenceCoordinator({ ...f.options, leaseMs: 3000 });
  const raw = new DatabaseSync(f.path);
  let locked = false;
  try {
    const lease = await a.acquire('model');
    raw.exec('BEGIN EXCLUSIVE'); locked = true;
    assert.throws(() => lease.assertOwned(), /UNAVAILABLE/);
    await new Promise(resolve => setTimeout(resolve, 1200));
    assert.equal(lease.signal.aborted, false, 'A transient lock must not abort a still-valid lease');
    raw.exec('ROLLBACK'); locked = false;
    lease.assertOwned();
    lease.release();
  } finally {
    if (locked) raw.exec('ROLLBACK');
    raw.close(); a.close(); f.cleanup();
  }
});

test('a lock lasting beyond the confirmed expiry aborts the lease', async () => {
  const f = fixture();
  const a = new LocalInferenceCoordinator({ ...f.options, leaseMs: 600 });
  const raw = new DatabaseSync(f.path);
  let locked = false;
  try {
    const lease = await a.acquire('model');
    raw.exec('BEGIN EXCLUSIVE'); locked = true;
    await once(lease.signal, 'abort', { signal: AbortSignal.timeout(5000) });
    assert.match(String(lease.signal.reason), /LEASE_LOST/);
    raw.exec('ROLLBACK'); locked = false;
    assert.throws(() => lease.assertOwned(), /LEASE_LOST/);
    lease.release();
  } finally {
    if (locked) raw.exec('ROLLBACK');
    raw.close(); a.close(); f.cleanup();
  }
});

test('invalid resources and options are rejected without creating leases', async () => {
  const f = fixture();
  const a = new LocalInferenceCoordinator(f.options);
  try {
    assert.throws(() => new LocalInferenceCoordinator({ ...f.options, concurrency: 5 }), /INVALID/);
    await assert.rejects(a.acquire(''), /INVALID/);
    await assert.rejects(a.acquire('a\nb'), /INVALID/);
    const raw = new DatabaseSync(f.path);
    try { assert.equal((raw.prepare('SELECT count(*) AS n FROM inference_leases').get() as { n: number }).n, 0); }
    finally { raw.close(); }
  } finally { a.close(); f.cleanup(); }
});

function worker(path: string, mode: string) {
  const child = spawn(process.execPath, ['--import', 'tsx', 'test/fixtures/inference-coordinator-worker.ts', path, mode],
    { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  return child;
}
function workerMessage(child: ReturnType<typeof worker>, stream: 'stdout' | 'stderr', expected: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let output = '', diagnostics = '';
    const onDiagnostic = (data: Buffer) => { diagnostics = (diagnostics + data.toString()).slice(-2000); };
    child.stderr.on('data', onDiagnostic);
    const timer = setTimeout(() => finish(new Error(`Worker did not report ${expected} before the deadline`)), 120_000);
    const finish = (error?: Error) => {
      clearTimeout(timer);
      child[stream].removeListener('data', onData);
      child.stderr.removeListener('data', onDiagnostic);
      child.removeListener('close', onExit);
      child.removeListener('error', onError);
      if (error) reject(error); else resolve();
    };
    const onData = (data: Buffer) => {
      output = (output + data.toString()).slice(-4096);
      if (output.split(/\r?\n/u).includes(expected)) finish();
    };
    const onExit = (code: number | null, signal: NodeJS.Signals | null) =>
      finish(new Error(`Worker exited before reporting ${expected} (code ${code}, signal ${signal}): ${diagnostics}`));
    const onError = (error: Error) => finish(error);
    child[stream].on('data', onData);
    child.once('close', onExit);
    child.once('error', onError);
  });
}

test('independent processes contend and an abandoned lease expires after process exit', { timeout: 240_000 }, async () => {
  const f = fixture();
  // Hosted Windows runners can suspend a process for tens of seconds under load.
  // Keep the held lease and acquisition budget longer than the worker's startup budget.
  const parent = new LocalInferenceCoordinator({ ...f.options, leaseMs: 120_000, waitTimeoutMs: 90_000 });
  const child = worker(f.path, 'crash');
  const childClosed = once(child, 'close');
  void childClosed.catch(() => {});
  try {
    await workerMessage(child, 'stdout', 'acquired');
    const [code] = await childClosed;
    assert.equal(code, 0);
    const lease = await parent.acquire('shared-model');
    lease.assertOwned(); lease.release();
    const held = await parent.acquire('shared-model');
    const contender = worker(f.path, 'hold');
    const contenderExit = once(contender, 'close');
    void contenderExit.catch(() => {});
    // Attach before awaiting readiness so a fast child cannot emit its
    // acquisition message before the listener exists.
    let contenderAcquired = false;
    const got = workerMessage(contender, 'stdout', 'acquired').then(() => { contenderAcquired = true; });
    void got.catch(() => {});
    const ready = workerMessage(contender, 'stderr', 'ready');
    void ready.catch(() => {});
    try {
      await ready;
      await new Promise(resolve => setTimeout(resolve, 150));
      assert.equal(contenderAcquired, false, 'The other process must wait for the current owner');
      held.assertOwned();
      held.release();
      await got;
      contender.stdin.end('release');
      const [exitCode] = await contenderExit;
      assert.equal(exitCode, 0);
    } finally {
      if (contender.exitCode === null && contender.signalCode === null) contender.kill();
      await contenderExit.catch(() => {});
      held.release();
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await childClosed.catch(() => {});
    parent.close(); f.cleanup();
  }
});
