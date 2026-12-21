import assert from 'node:assert/strict';
import { test } from 'node:test';
import { transformCitationSseStream } from '../src/chat-citations.js';

test('citation stream rejects oversized answers and excessive choice indices before issuing a receipt', async () => {
  const frame = (index: number, content: string) => `data: ${JSON.stringify({ choices: [{ index, delta: { content } }] })}\n\n`;
  for (const input of [frame(0, 'x'.repeat(100_001)), frame(16, 'x')]) {
    let cancelled = false, completed = false;
    const upstream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode(input)); },
      cancel() { cancelled = true; }
    });
    const result = transformCitationSseStream(upstream, new Map(), () => {
      completed = true; return { citations: [], citationReceipt: null };
    });
    await assert.rejects(new Response(result).text(), /PROVIDER_(CHAT_RESPONSE_TOO_LARGE|SSE_INVALID_CHOICES)/u);
    assert.equal(cancelled, true);
    assert.equal(completed, false);
  }
});

test('citation stream limits total upstream bytes even for frames without content', async () => {
  let cancelled = false;
  const upstream = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array(16_000_001)); },
    cancel() { cancelled = true; }
  });
  const result = transformCitationSseStream(upstream, new Map(), () => ({ citations: [], citationReceipt: null }));
  await assert.rejects(new Response(result).text(), /PROVIDER_SSE_STREAM_TOO_LARGE/u);
  assert.equal(cancelled, true);
});

test('provider cleanup cannot indefinitely delay completion or client cancellation', async () => {
  for (const finish of [true, false]) {
    let cancelled = false;
    const upstream = new ReadableStream<Uint8Array>({
      start(controller) { if (finish) controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n')); },
      cancel() { cancelled = true; return new Promise<void>(() => {}); }
    });
    const transformed = transformCitationSseStream(upstream, new Map(), () => ({ citations: [], citationReceipt: null }));
    const operation = finish ? new Response(transformed).text() : transformed.cancel('client left');
    const result = await Promise.race([operation, new Promise<never>((_, reject) => {
      const timer = setTimeout(() => reject(new Error('provider cleanup blocked stream')), 1000);
      timer.unref();
    })]);
    if (finish) assert.match(String(result), /data: \[DONE\]/u);
    assert.equal(cancelled, true);
  }
});
