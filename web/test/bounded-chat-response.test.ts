import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createApi } from '../src/api';
import { MAX_CHAT_RESPONSE_CHARACTERS } from '../src/lib/bounded-sse';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function responseFor(parts: string[], onCancel = () => {}) {
  const encoder = new TextEncoder();
  const frames = parts.map(content => encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`));
  frames.push(encoder.encode('data: [DONE]\n\n'));
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) { const frame = frames.shift(); if (frame) controller.enqueue(frame); else controller.close(); },
    cancel: onCancel
  }), { headers: { 'content-type': 'text/event-stream' } });
}

test('chat accepts the response limit and returns its final snapshot', async () => {
  const content = 'a'.repeat(MAX_CHAT_RESPONSE_CHARACTERS);
  globalThis.fetch = (async () => responseFor([content.slice(0, 50_000), content.slice(50_000)])) as typeof fetch;
  const snapshots: string[] = [];
  const result = await createApi('test-token').streamChat([{ role: 'user', content: 'Hello' }], 'local-only', text => snapshots.push(text));
  assert.equal(result.content, content);
  assert.equal(snapshots.at(-1), content);
});

test('chat cancels the stream before publishing a response above the limit', async () => {
  let cancelled = false;
  globalThis.fetch = (async () => responseFor(['a'.repeat(MAX_CHAT_RESPONSE_CHARACTERS), 'b'], () => { cancelled = true; })) as typeof fetch;
  const snapshots: number[] = [];
  await assert.rejects(createApi('test-token').streamChat([{ role: 'user', content: 'Hello' }], 'local-only',
    text => snapshots.push(text.length)), /response exceeded the size limit/u);
  assert.deepEqual(snapshots, [MAX_CHAT_RESPONSE_CHARACTERS]);
  assert.equal(cancelled, true);
});
