import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InferenceAdmission, localInferenceConcurrencyFromEnvironment } from '../src/inference-admission.js';
import { ModelRegistry } from '../src/models.js';

const local = { privacy: 'local-only', kind: 'local' } as const;
const cloud = { privacy: 'cloud-assisted', kind: 'cloud-gateway' } as const;
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

test('admission enforces privacy before granting and isolates provider capacity', async () => {
  const admission = new InferenceAdmission({ freeBytes: () => 1024, minimumFreeBytes: 1 });
  try {
    await assert.rejects(admission.acquire({ privacy: 'local-only', kind: 'cloud-gateway' }), /PRIVACY_DENIED/u);
    const first = await admission.acquire(local);
    const second = admission.acquire(local);
    const remote = await admission.acquire(cloud);
    assert.equal(admission.snapshot().local?.queued, 1);
    assert.equal(admission.snapshot()['cloud-gateway']?.active, 1);
    first.release(); first.release();
    const next = await second;
    assert.equal(admission.snapshot().local?.active, 1);
    next.release(); remote.release();
    assert.equal(admission.snapshot().local?.active, 0);
  } finally { admission.dispose(); }
});

test('interactive work is prioritized while queued background work receives a bounded turn', async () => {
  const admission = new InferenceAdmission({ minimumFreeBytes: 0 });
  try {
    const held = await admission.acquire(local);
    const order: string[] = [];
    const bg = admission.acquire({ ...local, priority: 'background' }).then(lease => { order.push('background'); return lease; });
    const interactive = Array.from({ length: 5 }, (_, index) => admission.acquire(local).then(lease => { order.push(`interactive-${index}`); return lease; }));
    held.release();
    for (let n = 0; n < 6; n++) {
      await tick();
      const current = order[n];
      const lease = current === 'background' ? await bg : await interactive[Number(current?.split('-')[1])]!;
      lease.release();
    }
    assert.deepEqual(order, ['interactive-0', 'interactive-1', 'background', 'interactive-2', 'interactive-3', 'interactive-4']);
    assert.equal(admission.snapshot().local?.active, 0);
  } finally { admission.dispose(); }
});

test('cancelled queued work, full queues and disposal remove all waiters', async () => {
  const admission = new InferenceAdmission({ maxQueued: 1, minimumFreeBytes: 0 });
  const held = await admission.acquire(local);
  const controller = new AbortController();
  const pending = admission.acquire({ ...local, signal: controller.signal });
  const cancelled = assert.rejects(pending, /CANCELLED/u);
  await assert.rejects(admission.acquire(local), /QUEUE_FULL/u);
  controller.abort();
  await cancelled;
  const waiting = admission.acquire(local);
  const closed = assert.rejects(waiting, /CLOSED/u);
  admission.dispose();
  await closed;
  held.release();
  assert.equal(admission.snapshot().local?.queued, 0);
  assert.equal(admission.snapshot().local?.active, 0);
  await assert.rejects(admission.acquire(local), /CLOSED/u);
});

test('memory pressure blocks local work, permits cloud and times out without leaking', async () => {
  let free = 0;
  const admission = new InferenceAdmission({ freeBytes: () => free, minimumFreeBytes: 100, waitTimeoutMs: 100 });
  try {
    const pending = admission.acquire(local);
    const timeout = assert.rejects(pending, /QUEUE_TIMEOUT/u);
    const remote = await admission.acquire(cloud);
    remote.release();
    await timeout;
    assert.equal(admission.snapshot().local?.queued, 0);
    free = 200;
    const lease = await admission.acquire(local);
    lease.release();
  } finally { admission.dispose(); }
});

test('invalid limits and already aborted work fail without consuming capacity', async () => {
  assert.throws(() => new InferenceAdmission({ localConcurrency: 0 }), /INVALID/u);
  const admission = new InferenceAdmission({ minimumFreeBytes: 0 });
  const controller = new AbortController(); controller.abort();
  try {
    await assert.rejects(admission.acquire({ ...local, signal: controller.signal }), /CANCELLED/u);
    assert.equal(admission.snapshot().local?.active, 0);
  } finally { admission.dispose(); }
});

test('registry holds streaming admission until cancellation and releases after provider failure', async () => {
  const admission = new InferenceAdmission({ minimumFreeBytes: 0 });
  let completions = 0, cancelled = false;
  const fetcher: typeof fetch = async input => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture' }] });
    completions++;
    if (completions === 1) return new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode('data: {"choices":[]}\n\n')); },
      cancel() { cancelled = true; }
    }), { headers: { 'content-type': 'text/event-stream' } });
    if (completions === 2) return new Response('', { status: 503 });
    return Response.json({ choices: [{ message: { content: 'ok' } }] });
  };
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }], fetcher,
    { admission, maxRoutes: 1, retryDelayMs: 0, requestTimeoutMs: 5000 });
  try {
    const response = await registry.streamChat('local-only', [{ role: 'user', content: 'test' }], 'fixture', undefined, 'local');
    assert.equal(admission.snapshot().local?.active, 1);
    const queued = registry.chat('local-only', [{ role: 'user', content: 'test' }], 'fixture', 'local');
    await tick();
    assert.equal(admission.snapshot().local?.queued, 1);
    assert.equal(completions, 1);
    await response.body!.cancel();
    await queued;
    assert.equal(cancelled, true);
    assert.equal(admission.snapshot().local?.active, 0);
    assert.ok(completions >= 2);
  } finally { admission.dispose(); }
});

test('aborting an unconsumed registry stream releases the lease', async () => {
  const admission = new InferenceAdmission({ minimumFreeBytes: 0 });
  const fetcher: typeof fetch = async input => String(input).endsWith('/models') ? Response.json({ data: [{ id: 'fixture' }] }) :
    new Response(new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new TextEncoder().encode('data: {}\n\n')); } }),
      { headers: { 'content-type': 'text/event-stream' } });
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }], fetcher, { admission });
  const controller = new AbortController();
  try {
    const response = await registry.streamChat('local-only', [{ role: 'user', content: 'test' }], 'fixture', controller.signal, 'local');
    assert.equal(admission.snapshot().local?.active, 1);
    controller.abort();
    await tick();
    assert.equal(admission.snapshot().local?.active, 0);
    await response.body?.cancel().catch(() => {});
  } finally { admission.dispose(); }
});

test('async background priority remains scoped and a concurrent workload drains without leaks', async () => {
  const admission = new InferenceAdmission({ minimumFreeBytes: 0, maxQueued: 128 });
  try {
    const held = await admission.acquire(local);
    const order: string[] = [];
    const jobs = Array.from({ length: 60 }, (_, index) => {
      const work = async () => {
        await tick();
        const lease = await admission.acquire(local);
        order.push(index % 2 ? 'interactive' : 'background');
        await tick();
        lease.release();
      };
      return index % 2 ? work() : admission.withPriority('background', work);
    });
    await tick(); await tick();
    assert.equal(admission.snapshot().local?.queued, 60);
    held.release();
    await Promise.all(jobs);
    assert.equal(order.filter(x => x === 'background').length, 30);
    assert.equal(order.filter(x => x === 'interactive').length, 30);
    assert.ok(order.slice(0, 8).includes('background'));
    assert.deepEqual(admission.snapshot().local, { active: 0, queued: 0, limit: 1 });
  } finally { admission.dispose(); }
});

test('local inference concurrency is explicit and bounded', () => {
  for (const raw of [undefined, '', '1', '2', '3', '4']) {
    assert.equal(localInferenceConcurrencyFromEnvironment(raw), raw ? Number(raw) : 1);
  }
  for (const raw of ['0', '5', '-1', '2.0', ' 2', 'all']) {
    assert.throws(() => localInferenceConcurrencyFromEnvironment(raw), /INVALID_LOCAL_INFERENCE_CONCURRENCY/u);
  }
});
