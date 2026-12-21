import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseLocalInferenceBenchmark, runLocalInferenceBenchmark } from '../scripts/benchmark-local-inference.js';

const args = ['--run-local-inference', '--model', 'test:1b', '--iterations', '2', '--warmup', '1'];

test('local inference benchmark requires explicit consent, a literal loopback URL and bounded options', async () => {
  assert.throws(() => parseLocalInferenceBenchmark([]), /LOCAL_INFERENCE_CONSENT_REQUIRED/u);
  for (const url of ['https://example.com/v1', 'http://localhost:11434/v1', 'http://127.0.0.1:11434/v1?key=x',
    'http://user:pass@127.0.0.1/v1', 'http://127.0.0.1/admin']) {
    assert.throws(() => parseLocalInferenceBenchmark([...args, '--base-url', url]), /INVALID_LOCAL_BENCHMARK_URL/u);
  }
  for (const extra of [['--iterations', '21'], ['--warmup', '4'], ['--timeout-ms', '0'], ['--model', 'duplicate']]) {
    assert.throws(() => parseLocalInferenceBenchmark([...args, ...extra]), /INVALID_LOCAL_BENCHMARK_ARGUMENTS/u);
  }
  let calls = 0;
  const fetcher = (async () => { calls++; return new Response(); }) as typeof fetch;
  await assert.rejects(runLocalInferenceBenchmark(parseLocalInferenceBenchmark(args), false, fetcher), /CONSENT_REQUIRED/u);
  await assert.rejects(runLocalInferenceBenchmark({ ...parseLocalInferenceBenchmark(args), baseUrl: 'http://example.com/v1' }, true, fetcher));
  assert.equal(calls, 0);
});

test('benchmark measures split SSE content, excludes warmups and never returns generated text', async () => {
  let calls = 0, clock = 0;
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    calls++;
    assert.equal(String(input), 'http://127.0.0.1:11434/v1/chat/completions');
    assert.equal(init?.redirect, 'error');
    const body = JSON.parse(String(init?.body)) as { stream: boolean; max_tokens: number; model: string };
    assert.deepEqual([body.stream, body.max_tokens, body.model], [true, 16, 'test:1b']);
    const encoder = new TextEncoder();
    const chunks = ['data: {"choices":[{"delta":{"con', 'tent":"PRIVATE OUTPUT"}}]}\r\n\r\n', 'data: [DONE]\n\n'];
    return new Response(new ReadableStream({ start(controller) { for (const chunk of chunks) controller.enqueue(encoder.encode(chunk)); controller.close(); } }),
      { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch;
  const report = await runLocalInferenceBenchmark(parseLocalInferenceBenchmark(args), true, fetcher, () => ++clock);
  assert.equal(calls, 3);
  assert.equal(report.metrics.timeToFirstContent.count, 2);
  assert.equal(report.metrics.totalInference.p95Ms, 2);
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE OUTPUT/u);
});

test('benchmark rejects incomplete, malformed and non-stream responses', async () => {
  for (const response of [new Response('not streaming'),
    new Response('data: invalid\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }),
    new Response('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n', { headers: { 'content-type': 'text/event-stream' } })]) {
    await assert.rejects(runLocalInferenceBenchmark(parseLocalInferenceBenchmark(args), true, (async () => response) as typeof fetch), /LOCAL_BENCHMARK_/u);
  }
});
