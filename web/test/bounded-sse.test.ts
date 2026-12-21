import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_CHAT_EVENT_CHARACTERS, MAX_CHAT_STREAM_BYTES, readBoundedChatEvents } from '../src/lib/bounded-sse';

const encoder = new TextEncoder();
function stream(chunks: Uint8Array[], cancel: () => void = () => {}) {
  return new ReadableStream<Uint8Array>({ pull(controller) {
    const next = chunks.shift();
    if (next) controller.enqueue(next); else controller.close();
  }, cancel });
}

test('bounded SSE handles split UTF-8, CRLF, multiline data and stops at completion', async () => {
  const bytes = encoder.encode('event: example\r\ndata: café\r\ndata: second\r\n\r\ndata: [DONE]\n\n');
  const events: string[][] = [];
  let cancelled = false;
  await readBoundedChatEvents(stream([...bytes].map(byte => Uint8Array.of(byte)), () => { cancelled = true; }), (name, data) => {
    events.push([name, data]); return data !== '[DONE]';
  });
  assert.deepEqual(events, [['example', 'café\nsecond'], ['', '[DONE]']]);
  assert.equal(cancelled, true);
});

test('bounded SSE rejects oversized lines and accumulated events', async () => {
  for (const content of ['data: ' + 'x'.repeat(MAX_CHAT_EVENT_CHARACTERS + 1),
    ('data: ' + 'x'.repeat(1000) + '\n').repeat(1100)]) {
    await assert.rejects(readBoundedChatEvents(stream([encoder.encode(content)]), () => true), /event limit/u);
  }
});

test('bounded SSE rejects oversized streams and cancels on callback failure', async () => {
  await assert.rejects(readBoundedChatEvents(stream([new Uint8Array(MAX_CHAT_STREAM_BYTES + 1)]), () => true), /size limit/u);
  let cancelled = false;
  await assert.rejects(readBoundedChatEvents(stream([encoder.encode('data: invalid\n\n'), encoder.encode('more')], () => { cancelled = true; }),
    () => { throw new Error('invalid event'); }), /invalid event/u);
  assert.equal(cancelled, true);
});
