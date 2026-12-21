import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApi } from '../src/api';
import { watchMcpSubscription } from '../src/mcp-subscription-stream';
import { McpResourceSubscription } from '../src/ui/mcp-resource-subscription';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('resource watch exposes explicit selection and does not start automatically', () => {
  const html = renderToStaticMarkup(createElement(McpResourceSubscription, {
    projectId: 'project', client: createApi('fixture'), resources: [{ uri: 'memory://project/guide', name: 'Guide' }],
    onRead() {}, busy: false
  }));
  assert.match(html, /Resource to watch/u); assert.match(html, /Watch resource/u);
  assert.match(html, /role="status"/u); assert.match(html, /disabled=""/u);
  assert.doesNotMatch(html, /fixture/u);
});

test('watch stream authenticates and handles split frames', async () => {
  let path = '', options: RequestInit = {}, updates = 0;
  const encoder = new TextEncoder();
  globalThis.fetch = (async (input, init) => {
    path = String(input); options = init ?? {};
    return new Response(new ReadableStream({ start(controller) {
      for (const chunk of ['event: connected\ndata: {}\n\n', 'event: resource-', 'updated\r\ndata: {}\r\n\r\n']) controller.enqueue(encoder.encode(chunk));
      controller.close();
    } }), { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch;
  const signal = new AbortController().signal;
  await assert.rejects(watchMcpSubscription('fixture', 'a/b', 'id', () => updates++, signal), /STREAM_CLOSED/u);
  assert.equal(path, '/v1/projects/a%2Fb/mcp/subscriptions/id/events');
  assert.equal(new Headers(options.headers).get('authorization'), 'Bearer fixture');
  assert.equal(options.signal, signal); assert.equal(options.cache, 'no-store'); assert.equal(updates, 1);
});

test('watch rejects ambiguous or corrupted frames before notifying the interface', async () => {
  for (const frame of ['event: connected\nevent: resource-updated\ndata: {}\n\n',
    'event: resource-updated\ndata: {"unexpected":true}\n\n', 'event: ignored\ndata: {}\n\n',
    'event: resource-updated\ndata: {}\n\n',
    'event: connected\ndata: {}\n\nevent: connected\ndata: {}\n\n']) {
    globalThis.fetch = (async () => new Response(frame, { headers: { 'content-type': 'text/event-stream' } })) as typeof fetch;
    await assert.rejects(watchMcpSubscription('fixture', 'p', 'id', () => assert.fail('invalid update'),
      new AbortController().signal), /STREAM_INVALID/u);
  }
  globalThis.fetch = (async () => new Response(new Uint8Array([0xc3, 0x28]),
    { headers: { 'content-type': 'text/event-stream' } })) as typeof fetch;
  await assert.rejects(watchMcpSubscription('fixture', 'p', 'id', () => assert.fail('invalid update'),
    new AbortController().signal), /STREAM_INVALID/u);
});

test('watch rejects oversized frames and invalid content types', async () => {
  globalThis.fetch = (async () => new Response('x'.repeat(1025), { headers: { 'content-type': 'text/event-stream' } })) as typeof fetch;
  await assert.rejects(watchMcpSubscription('fixture', 'p', 'id', () => {}, new AbortController().signal), /STREAM_INVALID/u);
  globalThis.fetch = (async () => Response.json({})) as typeof fetch;
  await assert.rejects(watchMcpSubscription('fixture', 'p', 'id', () => {}, new AbortController().signal), /STREAM_UNAVAILABLE/u);
});

test('watch recovery does not wait for a stalled transport cancellation', async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new TextEncoder().encode('x'.repeat(1025))); },
    cancel() { cancelled = true; return new Promise<void>(() => {}); }
  });
  globalThis.fetch = (async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } })) as typeof fetch;
  await assert.rejects(watchMcpSubscription('fixture', 'p', 'id', () => {}, new AbortController().signal), /STREAM_INVALID/u);
  assert.equal(cancelled, true);
  assert.equal(body.locked, false);
});

test('subscription creation validates IDs and deletion accepts 204', async () => {
  const calls: RequestInit[] = [];
  globalThis.fetch = (async (_input, init) => {
    calls.push(init ?? {});
    return init?.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({ id: '12345678-1234-1234-1234-123456789abc' });
  }) as typeof fetch;
  const client = createApi('fixture');
  const id = await client.subscribeMcpResource('p', 'memory://project/guide');
  assert.equal(await client.unsubscribeMcpResource('p', id), null);
  assert.equal(calls[1]?.method, 'DELETE');
  globalThis.fetch = (async () => Response.json({ id: 'invalid' })) as typeof fetch;
  await assert.rejects(client.subscribeMcpResource('p', 'memory://project/guide'),
    (error: unknown) => error instanceof Error && 'code' in error && error.code === 'MCP_SUBSCRIPTION_RESPONSE_INVALID');
});
