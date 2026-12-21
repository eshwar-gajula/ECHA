import test from 'node:test';
import assert from 'node:assert/strict';
import { ModelRegistry, providersFromEnvironment } from '../src/models.js';
import { canRetryOllamaOnCpu, nativeOllamaPayload, normalizeOllamaCompletion, ollamaGenerationEndpoint, ollamaInstalledModelBytes,
  ollamaNdjsonToSse, ollamaOptionsFromEnvironment } from '../src/ollama-generation.js';

const options = { contextTokens: 4096, keepAliveSeconds: 60, maxOutputTokens: 1024, cpuFallback: false };
const config = { id: 'ollama', kind: 'local' as const, baseUrl: 'http://127.0.0.1:11434/v1', ollamaOptions: options };
const completion = { done: true, message: { role: 'assistant', content: 'Hello' }, prompt_eval_count: 8, eval_count: 2 };

test('native options require explicit opt-in and bounded values', () => {
  assert.equal(ollamaOptionsFromEnvironment({}), undefined);
  assert.deepEqual(ollamaOptionsFromEnvironment({ ECHA_OLLAMA_NATIVE_OPTIONS: '1' }), options);
  for (const env of [{ ECHA_OLLAMA_NATIVE_OPTIONS: 'yes' }, { ECHA_OLLAMA_NATIVE_OPTIONS: '1', ECHA_OLLAMA_CONTEXT_TOKENS: '999999' },
    { ECHA_OLLAMA_NATIVE_OPTIONS: '1', ECHA_OLLAMA_KEEP_ALIVE_SECONDS: '-1' }, { ECHA_OLLAMA_NATIVE_OPTIONS: '1', ECHA_OLLAMA_CPU_FALLBACK: 'true' }]) {
    assert.throws(() => ollamaOptionsFromEnvironment(env), /INVALID_OLLAMA_OPTIONS/);
  }
  assert.equal(providersFromEnvironment({ ECHA_OLLAMA_NATIVE_OPTIONS: '1' })[0]?.ollamaOptions?.contextTokens, 4096);
  assert.equal(providersFromEnvironment({ ECHA_OLLAMA_NATIVE_OPTIONS: '1' }).find(p => p.kind === 'cloud-gateway')?.ollamaOptions, undefined);
});

test('native endpoint refuses cloud, credentials, DNS and nonstandard paths', () => {
  assert.equal(ollamaGenerationEndpoint(config.baseUrl), 'http://127.0.0.1:11434/api/chat');
  assert.equal(ollamaGenerationEndpoint('http://[::1]:11434'), 'http://[::1]:11434/api/chat');
  for (const url of ['https://127.0.0.1:11434/v1', 'http://localhost:11434/v1', 'http://10.0.0.1/v1',
    'http://user:pass@127.0.0.1/v1', 'http://127.0.0.1/v1?token=x', 'http://127.0.0.1/other']) {
    assert.throws(() => ollamaGenerationEndpoint(url), /INVALID_OLLAMA_ENDPOINT/);
  }
  assert.throws(() => new ModelRegistry([{ ...config, kind: 'cloud-gateway' }]), /INVALID_OLLAMA_PROVIDER/);
});

test('native payload maps structured output and recorded tool history without changing the input', () => {
  const messages = [{ role: 'assistant', content: JSON.stringify({ content: null, tool_calls: [
    { function: { name: 'read', arguments: '{"path":"a"}' } }
  ] }) }, { role: 'tool', content: 'result' }];
  const payload = nativeOllamaPayload({ model: 'test', messages, stream: false, response_format: { json_schema: { schema: { type: 'object' } } } }, options);
  assert.deepEqual(payload.messages, [{ role: 'assistant', content: '', tool_calls: [{ function: { name: 'read', arguments: { path: 'a' } } }] },
    { role: 'tool', content: 'result', tool_name: 'read' }]);
  assert.deepEqual(payload.options, { num_ctx: 4096, num_predict: 1024 });
  assert.equal(payload.keep_alive, 60);
  assert.deepEqual(payload.format, { type: 'object' });
  assert.throws(() => nativeOllamaPayload({ reasoning_effort: 'high' }, options), /UNSUPPORTED/);
  const normalized = normalizeOllamaCompletion({ ...completion, message: { content: '', tool_calls: [{ function: { name: 'read', arguments: { path: 'a' } } }] } }) as any;
  assert.equal(normalized.choices[0].message.tool_calls[0].function.arguments, '{"path":"a"}');
  assert.deepEqual(normalized.usage, { prompt_tokens: 8, completion_tokens: 2 });
  assert.throws(() => normalizeOllamaCompletion({ done: false }), /INVALID_COMPLETION/);
});

test('native sampling validates temperature and preserves chat defaults', () => {
  const payload = { model: 'test', messages: [{ role: 'user', content: 'Hi' }] };
  assert.deepEqual(nativeOllamaPayload(payload, options).options, { num_ctx: 4096, num_predict: 1024 });
  assert.deepEqual(nativeOllamaPayload({ ...payload, temperature: 0 }, options).options,
    { num_ctx: 4096, num_predict: 1024, temperature: 0 });
  for (const temperature of [-1, 3, NaN, Infinity, '0', null]) {
    assert.throws(() => nativeOllamaPayload({ ...payload, temperature }, options), /INVALID_OLLAMA_TEMPERATURE/u);
  }
});

test('registry requests zero temperature only for local Ollama tool calls', async () => {
  for (const native of [true, false]) {
    const requests: Array<Record<string, any>> = [];
    const fetcher: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith('/models')) return Response.json({ data: [{ id: 'test', capabilities: ['chat', 'tools'] }] });
      if (url.endsWith('/api/show')) return Response.json({ capabilities: ['completion', 'tools'] });
      requests.push(JSON.parse(String(init?.body)) as Record<string, any>);
      return Response.json(native ? completion : { choices: [{ message: { role: 'assistant', content: 'Hello' } }] });
    };
    const registry = new ModelRegistry([{ ...config, ...(native ? {} : { ollamaOptions: undefined }) }], fetcher);
    const messages = [{ role: 'user', content: 'Hi' }];
    await registry.chat('local-only', messages, 'test', 'ollama');
    await registry.chatWithTools('local-only', messages, [{ type: 'function', function: {
      name: 'example', description: 'Example', parameters: { type: 'object', properties: {} }
    } }], 'test', 'ollama');
    assert.equal(native ? requests[0]?.options.temperature : requests[0]?.temperature, undefined);
    assert.equal(native ? requests[1]?.options.temperature : requests[1]?.temperature, 0);
  }
});

test('CPU recovery requires explicit consent, sufficient free memory, bounded context and a GPU allocation error', () => {
  const body = { error: 'CUDA out of memory' };
  const enabled = { ...options, cpuFallback: true };
  const gib = 1024 ** 3;
  assert.equal(canRetryOllamaOnCpu(body, options, gib, 16 * gib), false);
  assert.equal(canRetryOllamaOnCpu(body, enabled, gib, 7 * gib), false);
  assert.equal(canRetryOllamaOnCpu(body, { ...enabled, contextTokens: 16384 }, gib, 16 * gib), false);
  assert.equal(canRetryOllamaOnCpu({ error: 'invalid model' }, enabled, gib, 16 * gib), false);
  assert.equal(canRetryOllamaOnCpu(body, enabled, 8 * gib, 16 * gib), false);
  assert.equal(canRetryOllamaOnCpu(body, enabled, gib, 16 * gib), true);
});

test('CPU recovery requires a unique exact installed model size', () => {
  const catalog = { models: [{ name: 'test:latest', size: 1234 }, { model: 'other', size: 5678 }] };
  assert.equal(ollamaInstalledModelBytes(catalog, 'test:latest'), 1234);
  assert.equal(ollamaInstalledModelBytes(catalog, 'test'), undefined);
  assert.equal(ollamaInstalledModelBytes({ models: [{ name: 'test', size: -1 }] }, 'test'), undefined);
  assert.equal(ollamaInstalledModelBytes({ models: [{ name: 'test', size: 1 }, { model: 'test', size: 2 }] }, 'test'), undefined);
});

test('registry uses native generation only for opted-in local providers', async () => {
  const requests: Array<{ url: string; body?: any }> = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    requests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'test' }] });
    return Response.json(completion);
  };
  const registry = new ModelRegistry([config], fetcher);
  const result = await registry.chat('local-only', [{ role: 'user', content: 'Hi' }], 'test', 'ollama') as any;
  assert.equal(result.choices[0].message.content, 'Hello');
  assert.equal(requests.at(-1)?.url, 'http://127.0.0.1:11434/api/chat');
  assert.deepEqual(requests.at(-1)?.body.options, { num_ctx: 4096, num_predict: 1024 });
});

test('NDJSON stream handles fragmented UTF-8 and requires a terminal frame', async () => {
  const bytes = new TextEncoder().encode('{"message":{"content":"नमस्ते"},"done":false}\n{"message":{"content":""},"done":true}\n');
  const stream = new ReadableStream<Uint8Array>({ start(controller) {
    for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
    controller.close();
  } });
  const text = await ollamaNdjsonToSse(new Response(stream)).text();
  assert.match(text, /नमस्ते/u);
  assert.match(text, /data: \[DONE\]/u);
  await assert.rejects(ollamaNdjsonToSse(new Response('{"message":{"content":"partial"},"done":false}\n')).text(), /OLLAMA_STREAM_INCOMPLETE/);
});

test('native completions reject explicit output truncation before reporting success', async () => {
  const truncated = { done: true, done_reason: 'length', message: { role: 'assistant', content: 'partial' } };
  assert.throws(() => normalizeOllamaCompletion(truncated), /OLLAMA_INVALID_COMPLETION/u);
  assert.doesNotThrow(() => normalizeOllamaCompletion({ ...truncated, done_reason: 'stop' }));
  await assert.rejects(ollamaNdjsonToSse(Response.json(truncated)).text(), /OLLAMA_STREAM_INCOMPLETE/u);
  const stream = ollamaNdjsonToSse(new Response(JSON.stringify({ ...truncated, done_reason: 'stop' }) + '\n'));
  assert.match(await stream.text(), /data: \[DONE\]/u);
});

test('registry converts native streaming and propagates cancellation to the source', async () => {
  let cancelled = false;
  const fetcher: typeof fetch = async (input) => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'test' }] });
    if (String(input).endsWith('/api/show')) return Response.json({ capabilities: ['completion'] });
    return new Response(new ReadableStream<Uint8Array>({ start(controller) {
      controller.enqueue(new TextEncoder().encode('{"message":{"content":"Hi"},"done":false}\n'));
    }, cancel() { cancelled = true; } }), { headers: { 'content-type': 'application/x-ndjson' } });
  };
  const registry = new ModelRegistry([config], fetcher);
  const response = await registry.streamChat('local-only', [{ role: 'user', content: 'Hi' }], 'test', undefined, 'ollama');
  const reader = response.body!.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /Hi/u);
  await reader.cancel();
  assert.equal(cancelled, true);
});

test('caller abort rejects every pending or subsequent read after a partial stream', async () => {
  for (let iteration = 0; iteration < 40; iteration++) {
    const controller = new AbortController();
    let cancelled = false;
    const fetcher: typeof fetch = async input => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'test' }] });
      if (String(input).endsWith('/api/show')) return Response.json({ capabilities: ['completion'] });
      return new Response(new ReadableStream<Uint8Array>({ start(stream) {
        stream.enqueue(new TextEncoder().encode('{"message":{"content":"Hi"},"done":false}\n'));
      }, cancel() { cancelled = true; } }), { headers: { 'content-type': 'application/x-ndjson' } });
    };
    const registry = new ModelRegistry([config], fetcher);
    const response = await registry.streamChat('local-only', [{ role: 'user', content: 'Hi' }], 'test', controller.signal, 'ollama');
    const reader = response.body!.getReader();
    assert.match(new TextDecoder().decode((await reader.read()).value), /Hi/u);
    const pending = iteration % 2 ? reader.read() : undefined;
    controller.abort(new Error('caller stopped'));
    await assert.rejects(pending ?? reader.read(), /caller stopped/);
    assert.equal(cancelled, true);
  }
});
