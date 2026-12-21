import assert from 'node:assert/strict';
import { test } from 'node:test';

const { inspectProviderStream, verifyProviderStream } = await import('../scripts/provider-stream-probe.mjs');
const frame = (content: string) => JSON.stringify({ choices: [{ delta: { content } }] });
const response = (chunks: Uint8Array[], type = 'text/event-stream') => new Response(new ReadableStream({
  start(controller) { for (const chunk of chunks) controller.enqueue(chunk); controller.close(); }
}), { headers: { 'content-type': type } });
const encode = (s: string) => new TextEncoder().encode(s);

test('stream probe accepts fragmented UTF-8, CRLF, comments and multiline data', async () => {
  const wire = encode(`: keepalive\r\ndata: ${frame('ST')}\r\n\r\ndata: {"choices":\r\ndata: [{"delta":{"content":"REAMé"}}]}\r\n\r\ndata: [DONE]\r\n\r\n`);
  assert.equal(await verifyProviderStream(response([...wire].map(byte => Uint8Array.of(byte)))), true);
});

test('stream probe rejects buffered, incomplete, malformed and oversized responses', async () => {
  for (const wire of [
    `data: ${frame('STREAM')}\n\ndata: [DONE]\n\n`,
    `data: ${frame('ST')}\n\ndata: ${frame('REAM')}\n\n`,
    'data: invalid\n\ndata: [DONE]\n\n',
    `:${'x'.repeat(65536)}\n\n`
  ]) assert.equal(await verifyProviderStream(response([encode(wire)])), false);
  assert.equal(await verifyProviderStream(response([encode('irrelevant')], 'application/json')), false);
  assert.equal(await verifyProviderStream(response([Uint8Array.of(0xff)])), false);
});

test('stream probe reports protocol evidence without exposing generated text', async () => {
  const wire = `data: ${frame('ST')}\n\ndata: ${frame('REAM')}\n\ndata: {"choices":[{"finish_reason":"stop"}]}\n\n`;
  const summary = await inspectProviderStream(response([encode(wire)]));
  assert.deepEqual(summary, { status: 'passed', contentEvents: 2, chunks: 1, terminal: 'finish', matched: true });
  assert.doesNotMatch(JSON.stringify(summary), /STREAM|STRE/u);
});
