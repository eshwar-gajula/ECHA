import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRemoteOllamaProcessor } from '../src/remote-worker-ollama.js';

const config = { origin: 'http://127.0.0.1:11434', model: 'qwen2.5:1.5b' };

test('a stalled Ollama transport cannot hold cancellation or publish a late response', { timeout: 2000 }, async () => {
  const controller = new AbortController();
  let release!: (response: Response) => void;
  let cancelled = false;
  const fetcher = (async () => new Promise<Response>(resolve => { release = resolve; })) as typeof fetch;
  const pending = createRemoteOllamaProcessor(config, fetcher)('Private input', controller.signal);
  controller.abort(new Error('stop'));
  await assert.rejects(pending, /stop/u);
  release(new Response(new ReadableStream({ cancel() { cancelled = true; } })));
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(cancelled, true);
});

test('stalled response reads and cancellation cleanup cannot retain the worker', { timeout: 2000 }, async () => {
  const controller = new AbortController();
  let cancelled = false;
  let requests = 0;
  const fetcher = (async () => {
    requests++;
    return new Response(new ReadableStream<Uint8Array>({
      pull() { controller.abort(new Error('stop reading')); return new Promise<void>(() => {}); },
      cancel() { cancelled = true; return new Promise<void>(() => {}); }
    }), { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  await assert.rejects(createRemoteOllamaProcessor(config, fetcher)('Private input', controller.signal), /stop reading/u);
  assert.equal(requests, 1);
  assert.equal(cancelled, true);
});

test('a rejected response cannot block on a non-cooperative body cancellation', { timeout: 2000 }, async () => {
  let cancelled = false;
  const fetcher = (async () => new Response(new ReadableStream({
    cancel() { cancelled = true; return new Promise<void>(() => {}); }
  }), { status: 503 })) as typeof fetch;
  await assert.rejects(createRemoteOllamaProcessor(config, fetcher)('Private input', new AbortController().signal),
    /WORKER_OLLAMA_UNAVAILABLE/u);
  assert.equal(cancelled, true);
});
