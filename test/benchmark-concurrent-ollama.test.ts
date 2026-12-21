import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseConcurrentOllama, requestLocalOllama, validateOllama, verifyLocalOllama } from '../scripts/benchmark-concurrent-ollama.js';

const config = { origin: 'http://127.0.0.1:11411', model: 'qwen2.5:1.5b', timeoutMs: 5000 };
const digest = 'a'.repeat(64);

test('live inference requires explicit consent and literal loopback with a bounded local model', () => {
  assert.deepEqual(parseConcurrentOllama(['--iterations', '5']), { args: ['--iterations', '5'] });
  assert.deepEqual(parseConcurrentOllama(['--run-local-inference', '--ollama-model', config.model, '--ollama-origin', config.origin]).ollama,
    { ...config, timeoutMs: 60_000 });
  assert.throws(() => parseConcurrentOllama(['--ollama-model', config.model]), /CONSENT_REQUIRED/u);
  assert.throws(() => parseConcurrentOllama(['--run-local-inference']), /INVALID_CONCURRENT_OLLAMA_OPTIONS/u);
  for (const origin of ['http://localhost:11411', 'http://127.0.0.1.evil.test', 'https://127.0.0.1', 'http://user@127.0.0.1', 'http://127.0.0.1/path', 'http://127.0.0.1?token=x']) {
    assert.throws(() => validateOllama({ ...config, origin }));
  }
  for (const model of ['qwen:cloud', 'qwen-cloud:1b', '', '../bad', 'a?secret']) assert.throws(() => validateOllama({ ...config, model }));
});

test('catalog verification rejects remote models and does not follow redirects', async () => {
  const calls: string[] = [];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push(String(url)); assert.equal(init?.redirect, 'error');
    return Response.json(String(url).endsWith('/tags') ? { models: [{ name: config.model, digest }] } : { details: {} });
  }) as typeof fetch;
  assert.equal(await verifyLocalOllama(config, fetcher), digest);
  assert.deepEqual(calls, [`${config.origin}/api/tags`, `${config.origin}/api/show`]);
  const remote = (async () => Response.json({ models: [{ name: config.model, digest, remote_host: 'hidden' }] })) as typeof fetch;
  await assert.rejects(verifyLocalOllama(config, remote), /NOT_LOCAL/u);
  const remoteShow = (async (url: string | URL | Request) => Response.json(String(url).endsWith('/tags')
    ? { models: [{ name: config.model, digest }] } : { remote_model: 'remote' })) as typeof fetch;
  await assert.rejects(verifyLocalOllama(config, remoteShow), /NOT_LOCAL/u);
});

test('stream measures complete output without retaining text and cancels after first content', async () => {
  let aborted = false;
  const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
    init?.signal?.addEventListener('abort', () => { aborted = true; });
    return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode('{"message":{"content":"private"},"done":false}\n{"done":true}\n'));
      controller.close();
    } }));
  }) as typeof fetch;
  const result = await requestLocalOllama(config, new AbortController().signal, undefined, false, fetcher);
  assert.ok(result.firstMs >= 0 && result.totalMs >= result.firstMs);
  assert.doesNotMatch(JSON.stringify(result), /private/u);
  const cancelled = await requestLocalOllama(config, new AbortController().signal, undefined, true, fetcher);
  assert.equal(aborted, true); assert.ok(cancelled.cancellationMs !== undefined);
});

test('incomplete and malformed streams cannot count as inference', async () => {
  for (const body of ['{"message":{"content":"partial"},"done":false}\n', 'invalid\n', '{"error":"private"}\n']) {
    await assert.rejects(requestLocalOllama(config, new AbortController().signal, undefined, false,
      (async () => new Response(body)) as typeof fetch), /CONCURRENT_OLLAMA_/u);
  }
});
