import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { createApi } from '../src/api.js';
import { ChatStreamJournal } from '../src/chat-stream-journal.js';
import type { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

const frame = (content: string) => 'data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content } }] }) + '\n\n';
const headers = { authorization: 'Bearer ' + ['fixture', 'gateway', 'access', 'credential'].join('-'), 'content-type': 'application/json' };
const token = headers.authorization.slice(7);

test('cancelled journal releases a pending provider opening and a stalled read', async () => {
  const store = new Store(':memory:');
  const journal = new ChatStreamJournal(store.db);
  const bounded = async (operation: Promise<void>) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try { await Promise.race([operation, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('JOURNAL_STALLED')), 1000);
    })]); } finally { clearTimeout(timer); }
  };
  try {
    const opening = randomUUID(); journal.open('scope', opening, {});
    let resolve!: (response: Response) => void, cancelled = 0;
    const pending = new Promise<Response>(ok => { resolve = ok; });
    const recording = journal.record('scope', opening, pending);
    journal.cancel('scope', opening);
    await bounded(recording);
    resolve(new Response(new ReadableStream({ cancel() { cancelled++; return new Promise<void>(() => {}); } })));
    await delay(0);
    assert.equal(cancelled, 1, 'late provider response is discarded');

    const reading = randomUUID(); journal.open('scope', reading, {});
    const stalled = new Response(new ReadableStream({ cancel() { cancelled++; return new Promise<void>(() => {}); } }));
    const read = journal.record('scope', reading, Promise.resolve(stalled));
    await delay(0);
    journal.cancel('scope', reading);
    await bounded(read);
    assert.equal(cancelled, 2);
    assert.match(await new Response(journal.subscribe('scope', reading, 0)).text(), /cancelled/u);

    const failed = randomUUID(); journal.open('scope', failed, {});
    const error = new Response(new ReadableStream({ cancel() { cancelled++; return new Promise<void>(() => {}); } }), { status: 503 });
    await bounded(journal.record('scope', failed, Promise.resolve(error)));
    assert.equal(cancelled, 3);
    assert.match(await new Response(journal.subscribe('scope', failed, 0)).text(), /failed/u);
  } finally { journal.dispose(); store.close(); }
});

test('discovers and finalizes a scoped saved turn once across tabs without another inference', async () => {
  const store = new Store(':memory:'); let calls = 0;
  const registry = { streamChat: async () => {
    calls++;
    return new Response(frame('A verified answer') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  } } as unknown as ModelRegistry;
  const app = createApi(store, token, registry);
  try {
    const project = store.createProject('Recovery'), conversation = store.createConversation(project.id, 'Chat');
    const user = store.addMessage(project.id, conversation.id, 'user', 'Question');
    const base = `/v1/projects/${project.id}/conversations/${conversation.id}/chat-runs`;
    const id = randomUUID(), body = JSON.stringify({ privacy: 'local-only', userMessageId: user.id, messages: [{ role: 'user', content: 'Question' }] });
    const started = await app.request(`${base}/${id}`, { method: 'POST', headers, body });
    assert.match(await started.text(), /A verified answer/u);
    const lookup = `${base}/by-message/${user.id}?privacy=local-only`;
    assert.deepEqual(await (await app.request(lookup, { headers })).json(), { id, state: 'complete' });
    assert.equal((await app.request(lookup.replace('local-only', 'cloud-assisted'), { headers })).status, 404);
    const second = await app.request(`${base}/${randomUUID()}`, { method: 'POST', headers, body });
    assert.equal(second.status, 409);
    const finalize = () => app.request(`${base}/${id}/finalize?privacy=local-only`, { method: 'POST', headers });
    const [a, b] = await Promise.all([finalize(), finalize()]);
    assert.equal(a.status, 200); assert.equal(b.status, 200);
    const first = await a.json() as { id: string; content: string }, other = await b.json() as { id: string };
    assert.equal(first.id, other.id); assert.equal(first.content, 'A verified answer'); assert.equal(calls, 1);
    assert.equal(Number(store.db.prepare("SELECT count(*) AS n FROM messages WHERE conversation_id=? AND role='assistant'").get(conversation.id)?.n), 1);
  } finally { await app.dispose(); store.close(); }
});

test('stopping a completed but unfinalized run prevents saving its reply', async () => {
  const store = new Store(':memory:');
  const registry = { streamChat: async () => new Response(frame('Answer') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }) } as unknown as ModelRegistry;
  const app = createApi(store, token, registry);
  try {
    const project = store.createProject('Stop'), conversation = store.createConversation(project.id, 'Chat');
    const user = store.addMessage(project.id, conversation.id, 'user', 'Question');
    const path = `/v1/projects/${project.id}/conversations/${conversation.id}/chat-runs/${randomUUID()}`;
    const started = await app.request(path, { method: 'POST', headers, body: JSON.stringify({ privacy: 'local-only', userMessageId: user.id, messages: [{ role: 'user', content: 'Question' }] }) });
    await started.text();
    assert.equal((await app.request(path + '?privacy=local-only', { method: 'DELETE', headers })).status, 200);
    assert.equal((await app.request(path + '/finalize?privacy=local-only', { method: 'POST', headers })).status, 409);
  } finally { await app.dispose(); store.close(); }
});

test('a newer turn prevents a stale reply from being appended', async () => {
  const store = new Store(':memory:');
  const registry = { streamChat: async () => new Response(frame('Answer') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }) } as unknown as ModelRegistry;
  const app = createApi(store, token, registry);
  try {
    const project = store.createProject('Superseded'), conversation = store.createConversation(project.id, 'Chat');
    const user = store.addMessage(project.id, conversation.id, 'user', 'First');
    const path = `/v1/projects/${project.id}/conversations/${conversation.id}/chat-runs/${randomUUID()}`;
    const started = await app.request(path, { method: 'POST', headers, body: JSON.stringify({ privacy: 'local-only', userMessageId: user.id, messages: [{ role: 'user', content: 'First' }] }) });
    await started.text();
    store.addMessage(project.id, conversation.id, 'user', 'Second');
    const response = await app.request(path + '/finalize?privacy=local-only', { method: 'POST', headers });
    assert.equal(response.status, 409); assert.deepEqual(await response.json(), { error: 'CHAT_RUN_SUPERSEDED' });
  } finally { await app.dispose(); store.close(); }
});

test('durable chat reconnect replays from cursor without a second provider call and isolates scope', async () => {
  const store = new Store(':memory:');
  let calls = 0;
  let upstream!: ReadableStreamDefaultController<Uint8Array>;
  const registry = { streamChat: async () => {
    calls++;
    return new Response(new ReadableStream<Uint8Array>({ start(controller) { upstream = controller; } }),
      { headers: { 'content-type': 'text/event-stream' } });
  } } as unknown as ModelRegistry;
  const app = createApi(store, token, registry);
  try {
    const project = store.createProject('Journal'), other = store.createProject('Other');
    const conversation = store.createConversation(project.id, 'Chat');
    const otherConversation = store.createConversation(other.id, 'Other');
    const run = randomUUID(), path = `/v1/projects/${project.id}/conversations/${conversation.id}/chat-runs/${run}`;
    const body = JSON.stringify({ privacy: 'local-only', messages: [{ role: 'user', content: 'Hello' }] });
    const responsePromise = app.request(path, { method: 'POST', headers, body });
    const response = await responsePromise;
    assert.equal(response.status, 200);
    for (let i = 0; !upstream && i < 100; i++) await delay(10);
    assert.ok(upstream);
    const encoder = new TextEncoder();
    upstream.enqueue(encoder.encode(frame('First')));
    const reader = response.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    assert.match(first, /id: 1\n/u);
    await reader.cancel();
    assert.equal((await app.request(path.replace(project.id, other.id).replace(conversation.id, otherConversation.id) +
      '?privacy=local-only', { headers })).status, 404);
    const conflict = await app.request(path, { method: 'POST', headers, body: JSON.stringify({
      privacy: 'local-only', messages: [{ role: 'user', content: 'Different' }] }) });
    assert.equal(conflict.status, 409);
    upstream.enqueue(encoder.encode(frame('Second') + 'data: [DONE]\n\n')); upstream.close();
    const resumed = await app.request(path + '?privacy=local-only&after=1', { headers });
    const text = await resumed.text();
    assert.doesNotMatch(text, /id: 1\n/u);
    assert.match(text, /Second/u); assert.match(text, /\[DONE\]/u); assert.equal(calls, 1);
    assert.equal((await app.request(path + '?privacy=local-only&after=999999', { headers })).status, 404);
  } finally { await app.dispose(); store.close(); }
});

test('explicit cancellation aborts the run and does not permit another provider invocation', async () => {
  const store = new Store(':memory:');
  let calls = 0, aborted = false;
  const registry = { streamChat: async (_privacy: unknown, _messages: unknown, _model: unknown, signal: AbortSignal) => {
    calls++;
    signal.addEventListener('abort', () => { aborted = true; }, { once: true });
    return new Response(new ReadableStream<Uint8Array>({ start() {} }), { headers: { 'content-type': 'text/event-stream' } });
  } } as unknown as ModelRegistry;
  const app = createApi(store, token, registry);
  try {
    const project = store.createProject('Cancel'), conversation = store.createConversation(project.id, 'Chat');
    const path = `/v1/projects/${project.id}/conversations/${conversation.id}/chat-runs/${randomUUID()}`;
    const body = JSON.stringify({ privacy: 'local-only', messages: [{ role: 'user', content: 'Hello' }] });
    const response = await app.request(path, { method: 'POST', headers, body });
    for (let i = 0; !calls && i < 100; i++) await delay(10);
    assert.equal(calls, 1);
    assert.equal((await app.request(path + '?privacy=local-only', { method: 'DELETE', headers })).status, 200);
    assert.ok(aborted);
    await response.body?.cancel();
    const replay = await app.request(path, { method: 'POST', headers, body });
    assert.equal(replay.status, 200);
    assert.match(await replay.text(), /echa.stream-error/u); assert.equal(calls, 1);
  } finally { await app.dispose(); store.close(); }
});

test('journal bounds retention, rejects conflicting keys and marks interrupted runs failed on restart', async () => {
  const store = new Store(':memory:'); let now = 1000;
  let journal = new ChatStreamJournal(store.db, () => now);
  try {
    const id = randomUUID();
    assert.equal(journal.open('scope', id, { a: 1 }).owner, true);
    assert.equal(journal.open('scope', id, { a: 1 }).owner, false);
    assert.throws(() => journal.open('scope', id, { a: 2 }), /CHAT_RUN_CONFLICT/u);
    journal.dispose(); journal = new ChatStreamJournal(store.db, () => now);
    const text = await new Response(journal.subscribe('scope', id, 0)).text();
    assert.match(text, /failed/u);
    now += 16 * 60_000;
    assert.equal(journal.subscribe('scope', id, 0), undefined);
    assert.equal(journal.open('scope', id, { a: 2 }).owner, true);
  } finally { journal.dispose(); store.close(); }
});

test('permanent conversation deletion removes journal data and prevents replay', async () => {
  const store = new Store(':memory:');
  const registry = { streamChat: async () => new Response(frame('Private answer') + 'data: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } }) } as unknown as ModelRegistry;
  const app = createApi(store, token, registry);
  try {
    const project = store.createProject('Purge'), conversation = store.createConversation(project.id, 'Chat');
    const path = `/v1/projects/${project.id}/conversations/${conversation.id}/chat-runs/${randomUUID()}`;
    const response = await app.request(path, { method: 'POST', headers, body: JSON.stringify({
      privacy: 'local-only', messages: [{ role: 'user', content: 'Hello' }] }) });
    assert.match(await response.text(), /Private answer/u);
    store.deleteConversation(project.id, conversation.id);
    assert.equal(store.permanentlyDeleteConversation(project.id, conversation.id, conversation.id), 'purged');
    assert.equal(Number(store.db.prepare('SELECT count(*) AS n FROM chat_stream_frames').get()?.n), 0);
    assert.equal((await app.request(path + '?privacy=local-only', { headers })).status, 404);
  } finally { await app.dispose(); store.close(); }
});

test('trash removes replay frames immediately and aborts only matching active runs', async () => {
  const store = new Store(':memory:');
  const journal = new ChatStreamJournal(store.db);
  try {
    const project = store.createProject('Private'), other = store.createProject('Other');
    const chat = store.createConversation(project.id, 'Private chat'), foreign = store.createConversation(other.id, 'Other chat');
    const scope = (p: string, c: string, privacy: string) => JSON.stringify([p, c, privacy]);
    const local = scope(project.id, chat.id, 'local-only'), cloud = scope(project.id, chat.id, 'cloud-assisted');
    const outside = scope(other.id, foreign.id, 'local-only');
    const completed = randomUUID(), active = randomUUID(), unrelated = randomUUID();
    journal.open(local, completed, {});
    await journal.record(local, completed, Promise.resolve(new Response(frame('Private replay') + 'data: [DONE]\n\n')));
    const activeRun = journal.open(cloud, active, {}), otherRun = journal.open(outside, unrelated, {});
    assert.ok(journal.completedFrames(local, completed)?.length);
    store.deleteConversation(project.id, chat.id);
    assert.equal(journal.completedFrames(local, completed), undefined);
    assert.equal(Number(store.db.prepare('SELECT count(*) AS n FROM chat_stream_frames WHERE scope=?').get(local)?.n), 0);
    journal.abortRemovedRuns();
    assert.equal(activeRun.signal?.aborted, true);
    assert.equal(otherRun.signal?.aborted, false);
    store.undeleteConversation(project.id, chat.id);
    assert.equal(journal.completedFrames(local, completed), undefined, 'restoring chat does not restore replay data');
    assert.equal(journal.open(outside, unrelated, {}).owner, false);
  } finally { journal.dispose(); store.close(); }
});

test('gateway trash cancels an in-flight durable provider stream without touching another conversation', async () => {
  const store = new Store(':memory:');
  let upstream: ReadableStreamDefaultController<Uint8Array> | undefined;
  let cancelled = false;
  const registry = { streamChat: async () => new Response(new ReadableStream<Uint8Array>({
    start(controller) { upstream = controller; }, cancel() { cancelled = true; }
  }), { headers: { 'content-type': 'text/event-stream' } }) } as unknown as ModelRegistry;
  const app = createApi(store, token, registry);
  try {
    const project = store.createProject('Private'), chat = store.createConversation(project.id, 'Chat');
    const path = `/v1/projects/${project.id}/conversations/${chat.id}`;
    const run = await app.request(`${path}/chat-runs/${randomUUID()}`, { method: 'POST', headers,
      body: JSON.stringify({ privacy: 'local-only', messages: [{ role: 'user', content: 'Private question' }] }) });
    for (let i = 0; !upstream && i < 100; i++) await delay(10);
    assert.ok(upstream);
    upstream.enqueue(new TextEncoder().encode(frame('Private answer')));
    const reader = run.body!.getReader();
    assert.equal((await reader.read()).done, false);
    assert.equal((await app.request(path, { method: 'DELETE', headers })).status, 200);
    for (let i = 0; !cancelled && i < 100; i++) await delay(10);
    assert.equal(cancelled, true);
    assert.equal(Number(store.db.prepare('SELECT count(*) AS n FROM chat_stream_runs').get()?.n), 0);
    assert.equal(Number(store.db.prepare('SELECT count(*) AS n FROM chat_stream_frames').get()?.n), 0);
    await reader.cancel();
  } finally { await app.dispose(); store.close(); }
});

test('buffer pressure retains idempotency tombstones while freeing completed replay storage', async () => {
  const store = new Store(':memory:');
  let now = 1000;
  const journal = new ChatStreamJournal(store.db, () => now++);
  try {
    const first = randomUUID();
    for (let i = 0; i < 32; i++) {
      const id = i === 0 ? first : randomUUID();
      assert.equal(journal.open('scope', id, { i }).owner, true);
      journal.finish('scope', id, 'complete');
    }
    assert.equal(journal.open('scope', randomUUID(), {}).owner, true);
    const expired = store.db.prepare("SELECT id FROM chat_stream_runs WHERE state='expired'").get() as { id: string };
    assert.ok(expired);
    const original = expired.id === first ? { i: 0 } : undefined;
    assert.ok(original, 'oldest insertion is evicted first');
    assert.equal(journal.open('scope', first, original).owner, false);
    assert.match(await new Response(journal.subscribe('scope', first, 0)).text(), /expired/u);
  } finally { journal.dispose(); store.close(); }
});

test('archiving removes replay data even if the conversation is restored before reconciliation', async () => {
  const store = new Store(':memory:');
  const journal = new ChatStreamJournal(store.db);
  try {
    const project = store.createProject('Archive privacy'), chat = store.createConversation(project.id, 'Private');
    const other = store.createConversation(project.id, 'Unrelated');
    const scope = JSON.stringify([project.id, chat.id, 'local-only']);
    const cloud = JSON.stringify([project.id, chat.id, 'cloud-assisted']);
    const outside = JSON.stringify([project.id, other.id, 'local-only']);
    const completed = randomUUID(), active = randomUUID(), unrelated = randomUUID();
    journal.open(scope, completed, {});
    await journal.record(scope, completed, Promise.resolve(new Response(frame('Private replay') + 'data: [DONE]\n\n')));
    const activeRun = journal.open(cloud, active, {}), otherRun = journal.open(outside, unrelated, {});
    store.setConversationArchived(project.id, chat.id, true);
    store.setConversationArchived(project.id, chat.id, false);
    assert.equal(journal.completedFrames(scope, completed), undefined);
    assert.equal(journal.subscribe(scope, completed, 0), undefined);
    assert.equal(Number(store.db.prepare('SELECT count(*) AS n FROM chat_stream_frames WHERE scope=?').get(scope)?.n), 0);
    journal.abortRemovedRuns();
    assert.equal(activeRun.signal?.aborted, true);
    assert.equal(otherRun.signal?.aborted, false);
    assert.equal(journal.open(outside, unrelated, {}).owner, false);
  } finally { journal.dispose(); store.close(); }
});

test('independent journals preserve live owners, propagate cancellation and recover expired leases', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-journal-owners-'));
  const path = join(dir, 'store.db');
  const first = new Store(path), second = new Store(path);
  let now = 1000;
  const a = new ChatStreamJournal(first.db, () => now);
  const b = new ChatStreamJournal(second.db, () => now);
  let c: ChatStreamJournal | undefined;
  try {
    const id = randomUUID(), other = randomUUID();
    const owned = a.open('scope', id, {});
    assert.equal(b.open('scope', id, {}).owner, false);
    const separate = b.open('scope', other, {});
    b.dispose();
    assert.equal(owned.signal?.aborted, false);
    assert.equal(separate.signal?.aborted, true);
    assert.equal(a.open('scope', id, {}).owner, false);
    c = new ChatStreamJournal(second.db, () => now);
    assert.equal(c.open('scope', id, {}).owner, false);
    assert.equal(c.cancel('scope', id), true);
    a.abortRemovedRuns();
    assert.equal(owned.signal?.aborted, true);
    const expired = randomUUID();
    const stale = a.open('scope', expired, {});
    now += 91_000;
    const d = new ChatStreamJournal(second.db, () => now);
    try {
      assert.match(await new Response(d.subscribe('scope', expired, 0)).text(), /failed/u);
      a.abortRemovedRuns();
      assert.equal(stale.signal?.aborted, true);
    } finally { d.dispose(); }
  } finally { a.dispose(); b.dispose(); c?.dispose(); first.close(); second.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('concurrent workers acquire a single run and do not collide on a saved turn', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-journal-race-'));
  const path = join(dir, 'store.db');
  const store = new Store(path);
  const init = new ChatStreamJournal(store.db); init.dispose();
  const barrier = new Int32Array(new SharedArrayBuffer(4));
  const id = randomUUID(), message = randomUUID();
  const modulePath = fileURLToPath(new URL('../src/chat-stream-journal.ts', import.meta.url));
  const source = `
    const { parentPort, workerData } = require('node:worker_threads');
    (async () => {
      const { DatabaseSync } = require('node:sqlite');
      require('tsx/cjs');
      const { ChatStreamJournal } = require(workerData.modulePath);
      const db = new DatabaseSync(workerData.path); db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
      const journal = new ChatStreamJournal(db);
      parentPort.postMessage({ ready: true });
      Atomics.wait(new Int32Array(workerData.barrier), 0, 0);
      try { const result = journal.open('scope', workerData.id, {}, workerData.message); parentPort.postMessage({ owner: result.owner }); }
      catch (error) { parentPort.postMessage({ error: error.message }); }
      parentPort.on('message', () => { journal.dispose(); db.close(); parentPort.close(); });
    })().catch(error => { parentPort.postMessage({ fatal: error.message }); });`;
  const workers: Worker[] = [];
  try {
    const ready: Promise<void>[] = [], results: Promise<{ owner?: boolean; error?: string }>[] = [];
    for (let n = 0; n < 2; n++) {
      const worker = new Worker(source, { eval: true, execArgv: [], workerData: {
        path, modulePath, id, message, barrier: barrier.buffer
      } });
      workers.push(worker);
      let signalReady!: () => void, signalResult!: (value: { owner?: boolean; error?: string }) => void;
      let rejectReady!: (error: Error) => void, rejectResult!: (error: Error) => void;
      ready.push(new Promise((resolve, reject) => { signalReady = resolve; rejectReady = reject; }));
      results.push(new Promise((resolve, reject) => { signalResult = resolve; rejectResult = reject; }));
      worker.on('message', (value: { ready?: boolean; owner?: boolean; error?: string; fatal?: string }) => {
        if (value.fatal) { const error = new Error(value.fatal); rejectReady(error); rejectResult(error); }
        else if (value.ready) signalReady();
        else signalResult(value);
      });
      worker.on('error', error => { rejectReady(error); rejectResult(error); });
    }
    await Promise.all(ready);
    Atomics.store(barrier, 0, 1); Atomics.notify(barrier, 0);
    const acquired = await Promise.all(results);
    assert.deepEqual(acquired.map(result => result.owner).sort(), [false, true]);
    assert.equal(Number(store.db.prepare('SELECT count(*) AS n FROM chat_stream_runs').get()?.n), 1);
    const observer = new ChatStreamJournal(store.db);
    try { assert.throws(() => observer.open('scope', randomUUID(), {}, message), /CHAT_RUN_CONFLICT/u); }
    finally { observer.dispose(); }
  } finally {
    for (const worker of workers) await worker.terminate();
    store.close(); rmSync(dir, { recursive: true, force: true });
  }
});
