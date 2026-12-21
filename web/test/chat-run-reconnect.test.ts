import assert from 'node:assert/strict';
import test from 'node:test';
import { createApi } from '../src/api';

const scope = { projectId: 'p', conversationId: 'c', userMessageId: 'u' };
const event = (id: number, data: string, name = '') => `id: ${id}\n${name ? 'event: ' + name + '\n' : ''}data: ${data}\n\n`;
const delta = (content: string) => JSON.stringify({ choices: [{ index: 0, delta: { content } }] });
const sse = (body: string) => new Response(body, { headers: { 'content-type': 'text/event-stream' } });

test('discovers a scoped run and replays with GET only before idempotent finalization', async () => {
  const original = globalThis.fetch, runId = '123e4567-e89b-42d3-a456-426614174000';
  const calls: Array<[string, string]> = [];
  globalThis.fetch = (async (input, init) => {
    const path = String(input); calls.push([path, init?.method ?? 'GET']);
    if (path.includes('/by-message/')) return Response.json({ id: runId, state: 'complete' });
    if (path.includes('/finalize?')) return Response.json({ id: 'assistant', conversationId: 'c', role: 'assistant', content: 'Hello' });
    return sse(event(1, delta('Hello')) + event(2, '[DONE]'));
  }) as typeof fetch;
  try {
    const api = createApi('fixture'), run = await api.findChatRun(scope, 'local-only');
    assert.equal(run?.id, runId);
    const result = await api.streamChat([], 'local-only', () => {}, undefined, undefined, undefined, scope, undefined, false, runId);
    assert.equal(result.content, 'Hello'); assert.equal(result.runId, runId);
    await api.finalizeChatRun(scope, 'local-only', runId);
    assert.deepEqual(calls.map(call => call[1]), ['GET', 'GET', 'POST']);
    assert.match(calls[0]![0], /by-message\/u\?privacy=local-only$/u);
    assert.match(calls[1]![0], /privacy=local-only&after=0$/u);
  } finally { globalThis.fetch = original; }
});

test('detaching a replay subscriber leaves the server run alive', async () => {
  const original = globalThis.fetch, controller = new AbortController();
  const calls: string[] = [];
  globalThis.fetch = (async (_input, init) => {
    calls.push(init?.method ?? 'GET');
    controller.abort(new DOMException('Detached', 'ChatDisconnected'));
    throw controller.signal.reason;
  }) as typeof fetch;
  try {
    await assert.rejects(createApi('fixture').streamChat([], 'local-only', () => {}, undefined, undefined,
      controller.signal, scope, undefined, false, '123e4567-e89b-42d3-a456-426614174000'));
    assert.deepEqual(calls, ['GET']);
  } finally { globalThis.fetch = original; }
});

test('reconnects after a truncated stream using the last complete cursor and preserves text', async () => {
  const original = globalThis.fetch;
  const calls: string[] = [], updates: string[] = [];
  globalThis.fetch = (async (input, init) => {
    const path = String(input); calls.push(path);
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture');
    if (init?.method === 'POST') return sse(event(1, delta('Hello ')) + 'id: 2\ndata: incomplete');
    assert.match(path, /privacy=local-only&after=1$/u);
    return sse(event(2, delta('world')) + event(3, '[DONE]'));
  }) as typeof fetch;
  try {
    const result = await createApi('fixture').streamChat([{ role: 'user', content: 'Hi' }], 'local-only',
      text => updates.push(text), undefined, undefined, undefined, scope);
    assert.equal(result.content, 'Hello world'); assert.deepEqual(updates, ['Hello ', 'Hello world']);
    assert.equal(calls.length, 2); assert.equal(calls[0], calls[1]!.split('?')[0]);
  } finally { globalThis.fetch = original; }
});

test('rejects cursor gaps without retrying inference and uses the legacy stream for temporary chats', async () => {
  const original = globalThis.fetch; let calls = 0;
  globalThis.fetch = (async (input) => { calls++; assert.match(String(input), /chat-runs/u); return sse(event(2, delta('bad'))); }) as typeof fetch;
  try {
    await assert.rejects(createApi('fixture').streamChat([{ role: 'user', content: 'Hi' }], 'local-only', () => {},
      undefined, undefined, undefined, scope), /cursor/u);
    assert.equal(calls, 1);
    globalThis.fetch = (async input => { assert.equal(input, '/v1/chat/stream'); return sse('data: ' + delta('ok') + '\n\ndata: [DONE]\n\n'); }) as typeof fetch;
    assert.equal((await createApi('fixture').streamChat([{ role: 'user', content: 'Hi' }], 'local-only', () => {},
      undefined, undefined, undefined, scope, undefined, true)).content, 'ok');
  } finally { globalThis.fetch = original; }
});

test('aborting a durable run sends a scoped cancellation without retrying', async () => {
  const original = globalThis.fetch, controller = new AbortController();
  const methods: string[] = [];
  globalThis.fetch = (async (_input, init) => {
    methods.push(init?.method ?? 'GET');
    if (init?.method === 'DELETE') return Response.json({ cancelled: true });
    return new Response(new ReadableStream<Uint8Array>({ start(stream) {
      stream.enqueue(new TextEncoder().encode(event(1, delta('partial'))));
      controller.abort(); stream.close();
    } }), { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch;
  try {
    await assert.rejects(createApi('fixture').streamChat([{ role: 'user', content: 'Hi' }], 'local-only', () => {},
      undefined, undefined, controller.signal, scope));
    assert.deepEqual(methods, ['POST', 'DELETE']);
  } finally { globalThis.fetch = original; }
});
