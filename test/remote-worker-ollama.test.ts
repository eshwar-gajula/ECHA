import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRemoteOllamaProcessor, remoteWorkerProcessorFromEnvironment, validateRemoteOllamaConfig } from '../src/remote-worker-ollama.js';

const config = { origin: 'http://127.0.0.1:11434', model: 'qwen2.5:1.5b' };
const installed = { name: config.model, model: config.model, size: 100, digest: 'a'.repeat(64) };
const answer = { model: config.model, done: true, done_reason: 'stop',
  message: { role: 'assistant', content: '{"summary":"A concise summary."}' } };

function fixture(overrides: Record<string, unknown> = {}) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const responses: Record<string, unknown> = {
    '/api/status': { cloud: { disabled: true } }, '/api/tags': { models: [installed] },
    '/api/show': { capabilities: ['completion'] }, '/api/chat': answer, ...overrides
  };
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return Response.json(responses[new URL(String(url)).pathname]);
  }) as typeof fetch;
  return { calls, process: createRemoteOllamaProcessor(config, fetcher) };
}

test('worker defaults to extractive and rejects unsafe or incomplete Ollama configuration', () => {
  assert.equal(remoteWorkerProcessorFromEnvironment({}), undefined);
  assert.equal(remoteWorkerProcessorFromEnvironment({ ECHA_WORKER_PROCESSOR: 'extractive' }), undefined);
  assert.throws(() => remoteWorkerProcessorFromEnvironment({ ECHA_WORKER_PROCESSOR: 'ollama' }), /CONFIGURATION/u);
  assert.throws(() => remoteWorkerProcessorFromEnvironment({ ECHA_WORKER_PROCESSOR: 'other' }), /CONFIGURATION/u);
  for (const origin of ['https://127.0.0.1:11434', 'http://localhost:11434', 'http://example.com',
    'http://127.0.0.1:11434@evil.example', 'http://127.0.0.1:11434/path', 'http://127.0.0.1:11434/?q=1']) {
    assert.throws(() => validateRemoteOllamaConfig({ ...config, origin }), /CONFIGURATION/u);
  }
  for (const model of ['gpt-oss:120b-cloud', 'x:cloud', '../model', 'model/name', 'x\n']) {
    assert.throws(() => validateRemoteOllamaConfig({ ...config, model }), /CONFIGURATION/u);
  }
  assert.equal(validateRemoteOllamaConfig({ ...config, origin: 'http://[::1]:11434' }).origin, 'http://[::1]:11434');
});

test('only verified local model receives text, without tools, credentials, redirects or retries', async () => {
  const { calls, process } = fixture();
  assert.equal(await process('Private job text.', new AbortController().signal), 'A concise summary.');
  assert.deepEqual(calls.map(call => new URL(call.url).pathname), ['/api/status', '/api/tags', '/api/show', '/api/chat', '/api/status', '/api/tags', '/api/show']);
  assert.ok(calls.every(call => new URL(call.url).origin === config.origin && call.init?.redirect === 'error' &&
    call.init.credentials === 'omit' && !new Headers(call.init.headers).has('authorization')));
  const chat = JSON.parse(String(calls[3]!.init!.body));
  assert.equal(chat.model, config.model);
  assert.equal(chat.stream, false);
  assert.equal(chat.keep_alive, undefined);
  assert.equal(chat.messages[1].content, 'Private job text.');
  assert.equal(chat.tools, undefined);
  assert.ok(!String(calls[2]!.init!.body).includes('Private job text.'));
});

test('cloud, unknown status, missing or remote models fail before sending job text', async () => {
  for (const overrides of [
    { '/api/status': { cloud: { disabled: false } } }, { '/api/status': {} },
    { '/api/tags': { models: [] } }, { '/api/tags': { models: [{ ...installed, remote_host: 'https://cloud.example' }] } },
    { '/api/tags': { models: [{ ...installed, size: 0 }] } }, { '/api/show': { remote_model: 'remote', capabilities: ['completion'] } },
    { '/api/show': { capabilities: ['embedding'] } }
  ]) {
    const { calls, process } = fixture(overrides);
    await assert.rejects(process('Private job text.', new AbortController().signal), /WORKER_OLLAMA|INVALID_WORKER_OLLAMA/u);
    assert.ok(calls.every(call => !call.url.endsWith('/api/chat')));
    assert.ok(calls.every(call => !String(call.init?.body).includes('Private job text.')));
  }
});

test('rejects malformed, truncated, remote, tool-bearing and oversized summaries', async () => {
  for (const result of [
    { ...answer, done: false }, { ...answer, remote_host: 'https://cloud.example' }, { ...answer, model: 'other' },
    { ...answer, done_reason: 'length' }, { ...answer, message: { ...answer.message, tool_calls: [] } },
    { ...answer, message: { ...answer.message, content: 'not json' } },
    { ...answer, message: { ...answer.message, content: '{"summary":"ok","extra":1}' } },
    { ...answer, message: { ...answer.message, content: JSON.stringify({ summary: 'x'.repeat(4001) }) } },
    { ...answer, message: { ...answer.message, content: JSON.stringify({ summary: 'bad\u0001' }) } }
  ]) {
    const { process } = fixture({ '/api/chat': result });
    await assert.rejects(process('text', new AbortController().signal), /INVALID_WORKER_OLLAMA_RESPONSE/u);
  }
  const large = createRemoteOllamaProcessor(config, (async () => new Response('x'.repeat(128001))) as typeof fetch);
  await assert.rejects(large('text', new AbortController().signal), /INVALID_WORKER_OLLAMA_RESPONSE/u);
});

test('cancellation and invalid input prevent requests, and errors never disclose provider or input text', async () => {
  const { calls, process } = fixture();
  const controller = new AbortController(); controller.abort();
  await assert.rejects(process('private', controller.signal), { name: 'AbortError' });
  await assert.rejects(process('x'.repeat(20001), new AbortController().signal), /INVALID_WORKER_OLLAMA_INPUT/u);
  await assert.rejects(process('bad\u0000', new AbortController().signal), /INVALID_WORKER_OLLAMA_INPUT/u);
  assert.equal(calls.length, 0);
  const failing = createRemoteOllamaProcessor(config, (async () => { throw new Error('private secret'); }) as typeof fetch);
  await assert.rejects(failing('private secret', new AbortController().signal), { message: 'WORKER_OLLAMA_UNAVAILABLE' });
});

test('abort during inference propagates to the request and never returns a result', async () => {
  const controller = new AbortController();
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    if (path === '/api/status') return Response.json({ cloud: { disabled: true } });
    if (path === '/api/tags') return Response.json({ models: [installed] });
    if (path === '/api/show') return Response.json({ capabilities: ['completion'] });
    controller.abort();
    init?.signal?.throwIfAborted();
    throw new Error('unreachable');
  }) as typeof fetch;
  await assert.rejects(createRemoteOllamaProcessor(config, fetcher)('private', controller.signal), { name: 'AbortError' });
});

test('postflight rejects retagging and cloud changes before returning a summary', async () => {
  for (const change of ['digest', 'cloud', 'remote'] as const) {
    let inferred = false;
    const fetcher = (async (url: string | URL | Request) => {
      const path = new URL(String(url)).pathname;
      if (path === '/api/chat') { inferred = true; return Response.json(answer); }
      if (path === '/api/status') return Response.json({ cloud: { disabled: !(inferred && change === 'cloud') } });
      if (path === '/api/tags') return Response.json({ models: [{ ...installed,
        ...(inferred && change === 'digest' ? { digest: 'b'.repeat(64) } : {}),
        ...(inferred && change === 'remote' ? { remote_host: 'https://example.com' } : {}) }] });
      return Response.json({ capabilities: ['completion'] });
    }) as typeof fetch;
    await assert.rejects(createRemoteOllamaProcessor(config, fetcher)('Untrusted text', new AbortController().signal),
      /WORKER_OLLAMA_(?:MODEL_CHANGED|CLOUD_NOT_DISABLED|MODEL_NOT_LOCAL)/u);
    assert.equal(inferred, true);
  }
});

test('rejects redirected and non-JSON responses, secret-shaped input and output', async () => {
  const redirected = (async () => {
    const response = Response.json({ cloud: { disabled: true } });
    Object.defineProperty(response, 'redirected', { value: true });
    return response;
  }) as typeof fetch;
  await assert.rejects(createRemoteOllamaProcessor(config, redirected)('text', new AbortController().signal), /INVALID_WORKER_OLLAMA_RESPONSE/u);
  const plain = (async () => new Response('{"cloud":{"disabled":true}}')) as typeof fetch;
  await assert.rejects(createRemoteOllamaProcessor(config, plain)('text', new AbortController().signal), /INVALID_WORKER_OLLAMA_RESPONSE/u);
  const f = fixture();
  await assert.rejects(f.process('password=example-secret', new AbortController().signal), /INVALID_WORKER_OLLAMA_INPUT/u);
  assert.equal(f.calls.length, 0);
  const unsafe = fixture({ '/api/chat': { ...answer, message: { ...answer.message,
    content: JSON.stringify({ summary: 'password=example-secret' }) } } });
  await assert.rejects(unsafe.process('text', new AbortController().signal), /INVALID_WORKER_OLLAMA_RESPONSE/u);
});

test('cancellation during postflight never returns the generated output', async () => {
  const controller = new AbortController();
  let inferred = false;
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    if (path === '/api/chat') { inferred = true; return Response.json(answer); }
    if (inferred) { controller.abort(); init?.signal?.throwIfAborted(); }
    if (path === '/api/status') return Response.json({ cloud: { disabled: true } });
    if (path === '/api/tags') return Response.json({ models: [installed] });
    return Response.json({ capabilities: ['completion'] });
  }) as typeof fetch;
  await assert.rejects(createRemoteOllamaProcessor(config, fetcher)('text', controller.signal), { name: 'AbortError' });
});
