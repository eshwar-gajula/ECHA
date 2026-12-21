import test from 'node:test';
import assert from 'node:assert/strict';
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
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'echa-model-coordination-'));
  const path = join(dir, 'leases.sqlite');
  // These tests explicitly revoke ownership in SQLite. A realistic lease keeps
  // slow Windows CI scheduling from impersonating an expired owner.
  const options = { databasePath: path, leaseMs: 30_000, waitTimeoutMs: 15_000, pollMs: 10 };
  const a = new LocalInferenceCoordinator(options), b = new LocalInferenceCoordinator(options);
  const admissions = [new InferenceAdmission({ minimumFreeBytes: 0 }), new InferenceAdmission({ minimumFreeBytes: 0 })];
  return { path, a, b, admissions, cleanup() { a.close(); b.close(); admissions.forEach(x => x.dispose()); rmSync(dir, { recursive: true, force: true }); } };
}

test('canonical service origin groups aliases and rejects remote or credentialed URLs', () => {
  assert.equal(localInferenceResource('http://localhost:11434/v1'), localInferenceResource(config.baseUrl));
  assert.notEqual(localInferenceResource('http://[::1]:11434/v1'), localInferenceResource(config.baseUrl));
  for (const url of ['https://example.com/v1', 'http://user@127.0.0.1/v1', 'http://127.0.0.1/v1?q=secret']) {
    assert.throws(() => localInferenceResource(url), /INVALID_LOCAL_INFERENCE_ORIGIN/);
  }
});

test('stream holds cross-process lease until cancellation, and lease loss aborts the provider', async () => {
  const f = fixture();
  const raw = new DatabaseSync(f.path);
  let aborted = false, cancelled = false;
  const fetcher: typeof fetch = async (input, init) => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'model' }] });
    init?.signal?.addEventListener('abort', () => { aborted = true; }, { once: true });
    return new Response(new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(new TextEncoder().encode('data: partial\n\n')); }, cancel() { cancelled = true; }
    }), { headers: { 'content-type': 'text/event-stream' } });
  };
  const registry = new ModelRegistry([config], fetcher, { localCoordinator: f.a, admission: f.admissions[0] });
  try {
    const response = await registry.streamChat('local-only', messages, 'model');
    const reader = response.body!.getReader();
    assert.match(new TextDecoder().decode((await reader.read()).value), /partial/);
    let acquired = false;
    const waiting = f.b.acquire(localInferenceResource(config.baseUrl)).then(lease => { acquired = true; return lease; });
    await tick(50); assert.equal(acquired, false);
    await reader.cancel();
    const replacement = await waiting; replacement.release(); assert.equal(cancelled, true);
    const next = await registry.streamChat('local-only', messages, 'model');
    const nextReader = next.body!.getReader(); await nextReader.read();
    raw.exec('UPDATE inference_leases SET expires_ms=0');
    await assert.rejects(nextReader.read(), /LEASE_LOST/);
    assert.equal(aborted, true);
    // The stream reports the abort immediately; cancellation releases its
    // admission lease after the underlying provider has settled.
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(f.admissions[0]?.snapshot().local?.active, 0);
  } finally { raw.close(); f.cleanup(); }
});

test('stream cancellation retains the lease until the provider cancellation settles', async () => {
  const f = fixture();
  let cancellationStarted!: () => void, finishCancellation!: () => void;
  const started = new Promise<void>(resolve => { cancellationStarted = resolve; });
  const finish = new Promise<void>(resolve => { finishCancellation = resolve; });
  const fetcher: typeof fetch = async input => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'model' }] });
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode('data: partial\n\n')); },
      cancel() { cancellationStarted(); return finish; }
    }), { headers: { 'content-type': 'text/event-stream' } });
  };
  const registry = new ModelRegistry([config], fetcher, { localCoordinator: f.a, admission: f.admissions[0] });
  try {
    const response = await registry.streamChat('local-only', messages, 'model');
    const reader = response.body!.getReader();
    await reader.read();
    const cancelled = reader.cancel();
    await started;
    assert.equal(f.admissions[0]?.snapshot().local?.active, 1);
    let granted = false;
    const waiting = f.b.acquire(localInferenceResource(config.baseUrl)).then(lease => { granted = true; return lease; });
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(granted, false);
    finishCancellation();
    await cancelled;
    const replacement = await waiting; replacement.release();
    assert.equal(f.admissions[0]?.snapshot().local?.active, 0);
  } finally { finishCancellation(); f.cleanup(); }
});

test('caller abort is reported promptly while provider cancellation retains admission', async () => {
  const f = fixture();
  const caller = new AbortController();
  let cancellationStarted!: () => void, finishCancellation!: () => void;
  const started = new Promise<void>(resolve => { cancellationStarted = resolve; });
  const finish = new Promise<void>(resolve => { finishCancellation = resolve; });
  const fetcher: typeof fetch = async input => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'model' }] });
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode('data: partial\n\n')); },
      cancel() { cancellationStarted(); return finish; }
    }), { headers: { 'content-type': 'text/event-stream' } });
  };
  const registry = new ModelRegistry([config], fetcher, { localCoordinator: f.a, admission: f.admissions[0] });
  try {
    const response = await registry.streamChat('local-only', messages, 'model', caller.signal);
    const reader = response.body!.getReader();
    await reader.read();
    caller.abort(new Error('USER_STOPPED'));
    await assert.rejects(reader.read(), /USER_STOPPED/);
    await started;
    assert.equal(f.admissions[0]?.snapshot().local?.active, 1);
    finishCancellation();
    const replacement = await f.b.acquire(localInferenceResource(config.baseUrl));
    replacement.release();
    assert.equal(f.admissions[0]?.snapshot().local?.active, 0);
  } finally { finishCancellation(); f.cleanup(); }
});

test('lease loss aborts nonstream provider work without publishing or replaying', async () => {
  const f = fixture(); const raw = new DatabaseSync(f.path);
  let started!: () => void, aborted = false, calls = 0;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const fetcher: typeof fetch = async (input, init) => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'model' }] });
    calls++; started();
    return new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => { aborted = true; reject(init.signal?.reason); }, { once: true }));
  };
  const registry = new ModelRegistry([config], fetcher, { localCoordinator: f.a, admission: f.admissions[0] });
  try {
    const pending = registry.chat('local-only', messages, 'model');
    await ready; raw.exec('UPDATE inference_leases SET expires_ms=0');
    await assert.rejects(pending, /LEASE_LOST/);
    assert.equal(aborted, true); assert.equal(calls, 1);
    assert.equal(f.admissions[0]?.snapshot().local?.active, 0);
  } finally { raw.close(); f.cleanup(); }
});

test('vision inference shares the same service lease as text and aborts on ownership loss', async () => {
  const f = fixture(); const raw = new DatabaseSync(f.path);
  let started!: () => void, aborted = false;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const image = { mediaType: 'image/png' as const, bytes: Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) };
  const fetcher: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === '/api/tags') return Response.json({ models: [{ name: 'vision' }] });
    if (path === '/api/show') return Response.json({ capabilities: ['vision'] });
    started();
    return new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => { aborted = true; reject(init.signal?.reason); }, { once: true }));
  };
  const registry = new ModelRegistry([config], fetcher, { localCoordinator: f.a, admission: f.admissions[0] });
  try {
    const pending = registry.chatWithVision('local-only', messages, [image], 'vision');
    await ready;
    let granted = false;
    const waiting = f.b.acquire(localInferenceResource(config.baseUrl)).then(lease => { granted = true; return lease; });
    await tick(35); assert.equal(granted, false);
    raw.exec('UPDATE inference_leases SET expires_ms=0');
    await assert.rejects(pending, /LEASE_LOST/);
    assert.equal(aborted, true);
    (await waiting).release();
  } finally { raw.close(); f.cleanup(); }
});
