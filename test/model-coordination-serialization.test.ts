import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ModelRegistry, localInferenceResource } from '../src/models.js';
import { InferenceAdmission } from '../src/inference-admission.js';
import { LocalInferenceCoordinator } from '../src/local-inference-coordinator.js';

const config = { id: 'local', kind: 'local' as const, baseUrl: 'http://127.0.0.1:11434/v1' };
const messages = [{ role: 'user', content: 'hello' }];
const tick = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
function fixture(overrides: Partial<{ leaseMs: number; waitTimeoutMs: number }> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'echa-model-coordination-'));
  const path = join(dir, 'leases.sqlite');
  const options = { databasePath: path, leaseMs: 600, waitTimeoutMs: 2000, pollMs: 10, ...overrides };
  const a = new LocalInferenceCoordinator(options), b = new LocalInferenceCoordinator(options);
  const admissions = [new InferenceAdmission({ minimumFreeBytes: 0 }), new InferenceAdmission({ minimumFreeBytes: 0 })];
  return { path, a, b, admissions, cleanup() { a.close(); b.close(); admissions.forEach(x => x.dispose()); rmSync(dir, { recursive: true, force: true }); } };
}

test('independent registries serialize requests to the same service and do not coordinate cloud', async () => {
  // The host can pause a busy test process for longer than a short lease.
  // This test checks serialization, while separate tests exercise lease loss.
  const f = fixture({ leaseMs: 120_000, waitTimeoutMs: 60_000 });
  let calls = 0;
  let completeFirst!: () => void;
  const started = new Promise<void>(resolve => { completeFirst = resolve; });
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const fetcher: typeof fetch = async input => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'model' }] });
    if (++calls === 1) { completeFirst(); await gate; }
    return Response.json({ choices: [{ message: { content: 'ok' } }] });
  };
  const a = new ModelRegistry([config], fetcher, { localCoordinator: f.a, admission: f.admissions[0] });
  const b = new ModelRegistry([{ ...config, id: 'alias', baseUrl: 'http://localhost:11434/v1' }], fetcher,
    { localCoordinator: f.b, admission: f.admissions[1] });
  let acquisitionStarted!: () => void;
  const acquiring = new Promise<void>(resolve => { acquisitionStarted = resolve; });
  const acquire = f.b.acquire.bind(f.b);
  f.b.acquire = (...args) => {
    const pending = acquire(...args);
    acquisitionStarted();
    return pending;
  };
  const startedWork: Promise<unknown>[] = [];
  const track = <T>(promise: Promise<T>) => {
    startedWork.push(promise);
    // Observe rejection immediately, even if an earlier assertion fails.
    void promise.catch(() => {});
    return promise;
  };
  try {
    const first = track(a.chat('local-only', messages, 'model'));
    await Promise.race([started, first.then(() => { throw new Error('First request completed before release'); })]);
    const second = track(b.chat('local-only', messages, 'model'));
    await Promise.race([acquiring, second.then(() => { throw new Error('Second request completed before acquisition'); })]);
    // Flush promise continuations without relying on a wall-clock sleep.
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(calls, 1, 'the second request waits while the first owns the service lease');
    finish(); await Promise.all([first, second]); assert.equal(calls, 2);
    const cloud = new ModelRegistry([{ id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://example.com/v1', apiKey: randomBytes(32).toString('hex') }], fetcher,
      { localCoordinator: f.a, admission: f.admissions[0] });
    const held = await f.a.acquire(localInferenceResource(config.baseUrl));
    try { await cloud.chat('cloud-assisted', messages, 'model'); assert.equal(calls, 3); }
    finally { held.release(); }
  } finally {
    finish();
    await Promise.allSettled(startedWork);
    f.cleanup();
  }
});
