import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { ModelRegistry, providersFromEnvironment, type ModelCapability, type ReasoningEffort } from '../src/models.js';
import { OpenAIResponsesAdapter, type ResponsesTokenUsage } from '../src/openai-responses.js';

const fixtureKey = randomBytes(32).toString('hex');
const provider = {
  id: 'openai', kind: 'cloud-gateway' as const, baseUrl: 'https://api.openai.com/v1', apiKey: fixtureKey,
  protocol: 'openai-responses' as const,
  modelCapabilities: { 'gpt-test': {
    capabilities: ['chat', 'tools', 'structured-output', 'reasoning-effort'] as ModelCapability[],
    reasoningEfforts: ['low', 'high'] as ReasoningEffort[]
  } }
};

function makeFetcher(respond: (url: URL, request: Request) => Response | Promise<Response>, calls: Array<{ url: URL; request: Request }>) {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    calls.push({ url, request });
    if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: 'gpt-test' }] });
    return respond(url, request);
  }) as typeof fetch;
}

test('Responses normalization preserves only bounded numeric token usage', async () => {
  const values = [
    { input_tokens: 12, output_tokens: 7, [['sec', 'ret'].join('')]: 'private' },
    { input_tokens: -1, output_tokens: 'private' },
    { input_tokens: 0, output_tokens: 1_000_000_001 }
  ];
  const expected = [{ input_tokens: 12, output_tokens: 7 }, undefined, { input_tokens: 0 }];
  for (let i = 0; i < values.length; i++) {
    const adapter = new OpenAIResponsesAdapter(makeFetcher(() => Response.json({ status: 'completed', output_text: 'ok', usage: values[i] }), []));
    const result = await adapter.chat(provider, 'gpt-test', [{ role: 'user', content: 'hello' }], new AbortController().signal, 10_000);
    assert.deepEqual(result.usage, expected[i]);
  }
});

test('Responses streaming reports validated usage only on completion without changing SSE', async () => {
  const usage: ResponsesTokenUsage[] = [];
  const adapter = new OpenAIResponsesAdapter(makeFetcher(() => new Response([
    'data: {"type":"response.output_text.delta","delta":"hello"}', '',
    `data: ${JSON.stringify({ type: 'response.completed', response: { usage: { input_tokens: 5, output_tokens: 9,
      [['sec', 'ret'].join('')]: 'private' } } })}`, '', ''
  ].join('\n'), { headers: { 'content-type': 'text/event-stream' } }), []));
  const response = await adapter.streamChat(provider, 'gpt-test', [{ role: 'user', content: 'hello' }], new AbortController().signal,
    10_000, undefined, value => usage.push(value));
  const body = await response.text();
  assert.match(body, /data: \[DONE\]/);
  assert.doesNotMatch(body, /private|input_tokens|output_tokens/);
  assert.deepEqual(usage, [{ inputTokens: 5, outputTokens: 9 }]);
});

test('contradictory completion events cannot produce a successful stream', async () => {
  for (const response of [{ status: 'incomplete' }, { status: 'completed', error: { code: 'failed' } },
    { status: 'completed', incomplete_details: { reason: 'max_output_tokens' } }, null]) {
    let usage = false;
    const adapter = new OpenAIResponsesAdapter(makeFetcher(() => new Response(
      `data: ${JSON.stringify({ type: 'response.completed', response })}\n\n`,
      { headers: { 'content-type': 'text/event-stream' } }), []));
    await assert.rejects(adapter.streamChat(provider, 'gpt-test', [{ role: 'user', content: 'hello' }],
      new AbortController().signal, 10_000, undefined, () => { usage = true; }), /PROVIDER_STREAM_FAILED/u);
    assert.equal(usage, false);
  }
});

test('official Responses provider maps chat text and enforces no stored remote conversation state', async () => {
  const calls: Array<{ url: URL; request: Request }> = [];
  const registry = new ModelRegistry([provider], makeFetcher(async (_url, request) => {
    const body = await request.json() as Record<string, unknown>;
    assert.equal(body.store, false);
    assert.equal(body.stream, false);
    assert.deepEqual(body.input, [{ role: 'user', content: 'Say hello' }]);
    return Response.json({ id: 'resp_test', model: 'gpt-test', output_text: 'Hello from Responses', output: [] });
  }, calls));

  const completion = await registry.chat('cloud-assisted', [{ role: 'user', content: 'Say hello' }]) as {
    choices: Array<{ message: { content: string } }>;
  };
  assert.equal(completion.choices[0]?.message.content, 'Hello from Responses');
  assert.equal(calls.at(-1)?.url.pathname, '/v1/responses');
  assert.equal(calls.at(-1)?.request.headers.get('authorization'), `Bearer ${fixtureKey}`);
});

test('non-completed Responses never surface partial text or tool calls as a successful completion', async () => {
  const statuses: unknown[] = ['incomplete', 'failed', 'in_progress', 'queued'];
  for (const status of statuses) {
    const registry = new ModelRegistry([provider], makeFetcher(async (_url, request) => {
      const body = await request.json() as Record<string, unknown>;
      const rawResponse = {
        id: 'resp_not_complete', model: 'gpt-test', ...(status === undefined ? {} : { status }),
        error: status === 'failed' ? { code: 'provider_internal', message: 'private provider detail' } : null,
        incomplete_details: status === 'incomplete' ? { reason: 'max_output_tokens' } : null,
        output_text: 'Truncated text must not be shown as complete.',
        output: Array.isArray(body.tools) ? [{ type: 'function_call', call_id: 'unfinished-call', name: 'lookup', arguments: '{}' }] : []
      };
      return Response.json(rawResponse);
    }, []));

    await assert.rejects(registry.chat('cloud-assisted', [{ role: 'user', content: 'Answer this' }]), /PROVIDER_FAILED/,
      `chat must reject status ${String(status)}`);
    await assert.rejects(registry.chatWithTools('cloud-assisted', [{ role: 'user', content: 'Use the tool' }], [
      { type: 'function', function: { name: 'lookup', parameters: { type: 'object', properties: {} } } }
    ]), /PROVIDER_FAILED/, `tool chat must reject status ${String(status)}`);
  }
});

test('Responses JSON Schema and native function-call results map to ECHA chat contracts', async () => {
  const calls: Array<{ url: URL; request: Request }> = [];
  let responses = 0;
  const registry = new ModelRegistry([provider], makeFetcher(async (_url, request) => {
    const body = await request.json() as Record<string, unknown>;
    responses++;
    if (responses === 1) {
      assert.deepEqual(body.text, { format: { type: 'json_schema', name: 'answer', strict: true,
        schema: { type: 'object', additionalProperties: false, required: ['ok'], properties: { ok: { type: 'boolean' } } } } });
      return Response.json({ id: 'resp_json', model: 'gpt-test', status: 'completed', output_text: '{"ok":true}', output: [] });
    }
    assert.deepEqual(body.tools, [{ type: 'function', name: 'lookup', description: 'Look up data',
      parameters: { type: 'object', additionalProperties: false, properties: {} }, strict: null }]);
    assert.equal(body.tool_choice, 'auto');
    return Response.json({ id: 'resp_tool', model: 'gpt-test', status: 'completed', output_text: '', output: [
      { type: 'function_call', id: 'fc_item', call_id: 'call_123', name: 'lookup', arguments: '{"q":"x"}' }
    ] });
  }, calls));

  const structured = await registry.chat('cloud-assisted', [{ role: 'user', content: 'Return JSON' }], undefined, undefined,
    undefined, { name: 'answer', schema: { type: 'object', additionalProperties: false, required: ['ok'], properties: { ok: { type: 'boolean' } } } }) as {
      choices: Array<{ message: { content: string } }>;
    };
  assert.equal(structured.choices[0]?.message.content, '{"ok":true}');

  const toolCall = await registry.chatWithTools('cloud-assisted', [{ role: 'user', content: 'Use the tool' }], [
    { type: 'function', function: { name: 'lookup', description: 'Look up data', parameters: { type: 'object', additionalProperties: false, properties: {} } } }
  ]) as { choices: Array<{ message: { tool_calls: Array<{ id: string; function: { name: string; arguments: string } }> } }> };
  assert.equal(toolCall.choices[0]?.message.tool_calls[0]?.id, 'call_123');
  assert.equal(toolCall.choices[0]?.message.tool_calls[0]?.function.name, 'lookup');
  assert.equal(toolCall.choices[0]?.message.tool_calls[0]?.function.arguments, '{"q":"x"}');
  assert.equal(calls.filter(call => call.url.pathname === '/v1/responses').length, 2);
});

test('Responses function-call history resumes with correlated function_call and function_call_output items', async () => {
  const inputs: unknown[] = [];
  let responseCount = 0;
  const registry = new ModelRegistry([provider], (async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: 'gpt-test' }] });
    inputs.push((await request.json() as Record<string, unknown>).input);
    responseCount++;
    if (responseCount === 1) return Response.json({ id: 'resp_call', model: 'gpt-test', status: 'completed', output_text: '', output: [
      { type: 'function_call', id: 'fc_item', call_id: 'call_123', name: 'lookup', arguments: '{"q":"x"}' }
    ] });
    return Response.json({ id: 'resp_after_tool', model: 'gpt-test', status: 'completed', output_text: 'Found the result.', output: [] });
  }) as typeof fetch);
  const tools = [{ type: 'function' as const, function: { name: 'lookup', description: 'Look up data',
    parameters: { type: 'object', additionalProperties: false, properties: { q: { type: 'string' } } } } }];
  const initial = await registry.chatWithTools('cloud-assisted', [{ role: 'user', content: 'Look up x' }], tools) as {
    choices: Array<{ message: { tool_calls: Array<{ id: string; function: { name: string; arguments: string } }> } }>;
  };
  const call = initial.choices[0]!.message.tool_calls[0]!;
  const resumed = await registry.chatWithTools('cloud-assisted', [
    { role: 'user', content: 'Look up x' },
    { role: 'assistant', content: JSON.stringify({ role: 'assistant', content: null, tool_calls: [
      { id: call.id, type: 'function', function: call.function }
    ] }) },
    { role: 'tool', content: '{"tool":"mcp.read","result":"record-x"}' }
  ], tools) as { choices: Array<{ message: { content: string } }> };

  assert.equal(resumed.choices[0]?.message.content, 'Found the result.');
  assert.deepEqual(inputs[1], [
    { role: 'user', content: 'Look up x' },
    { type: 'function_call', call_id: 'call_123', name: 'lookup', arguments: '{"q":"x"}' },
    { type: 'function_call_output', call_id: 'call_123', output: '{"tool":"mcp.read","result":"record-x"}' }
  ]);
});

test('Responses streaming emits the SSE format consumed by ECHA and stops on cancellation', async () => {
  const calls: Array<{ url: URL; request: Request }> = [];
  const registry = new ModelRegistry([provider], makeFetcher(async (_url, request) => {
    const body = await request.json() as Record<string, unknown>;
    assert.equal(body.stream, true);
    assert.equal(body.store, false);
    return new Response([
      'event: response.output_text.delta', 'data: {"type":"response.output_text.delta","delta":"streamed "}',
      '', 'event: response.output_text.delta', 'data: {"type":"response.output_text.delta","delta":"answer"}',
      '', 'event: response.completed', 'data: {"type":"response.completed","response":{"id":"resp_stream"}}', '', ''
    ].join('\n'), { headers: { 'content-type': 'text/event-stream' } });
  }, calls));

  const response = await registry.streamChat('cloud-assisted', [{ role: 'user', content: 'Stream' }]);
  const body = await response.text();
  assert.match(body, /"content":"streamed "/);
  assert.match(body, /"content":"answer"/);
  assert.match(body, /data: \[DONE\]/);
  assert.equal(calls.at(-1)?.url.pathname, '/v1/responses');
});

test('Responses stream failures before the first token fall back without replaying partial output', async () => {
  const calls: string[] = [];
  const first = { ...provider, id: 'openai-first', baseUrl: 'https://first.example/v1' };
  const second = { ...provider, id: 'openai-second', baseUrl: 'https://second.example/v1' };
  const registry = new ModelRegistry([first, second], (async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: 'gpt-test' }] });
    calls.push(url.hostname);
    const events = url.hostname === 'first.example'
      ? ['event: response.failed\ndata: {"type":"response.failed"}\n\n']
      : ['event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"ready"}\n\n',
        'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed"}}\n\n'];
    return new Response(`${events.join('')}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch);

  const response = await registry.streamChat('cloud-assisted', [{ role: 'user', content: 'Say ready' }]);
  const body = await response.text();
  assert.deepEqual(calls, ['first.example', 'second.example']);
  assert.match(body, /"content":"ready"/);
  assert.match(body, /data: \[DONE\]/);
});

test('Responses retries are charged against the harness provider-attempt budget', async () => {
  let networkAttempts = 0;
  let budgetAttempts = 0;
  const registry = new ModelRegistry([provider], (async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: 'gpt-test' }] });
    networkAttempts++;
    return new Response('temporary provider failure', { status: 503 });
  }) as typeof fetch, { retryDelayMs: 0 });
  const tools = [{ type: 'function' as const, function: { name: 'lookup', parameters: { type: 'object' } } }];
  await assert.rejects(registry.chatWithTools('cloud-assisted', [{ role: 'user', content: 'Run a tool' }], tools,
    undefined, undefined, undefined, () => ++budgetAttempts <= 1), /TASK_PLAN_MODEL_CALL_BUDGET/);
  assert.equal(networkAttempts, 1);
  assert.equal(budgetAttempts, 2, 'the retry checks and consumes the task budget before dispatch');
});

test('Responses stream failure after the first token does not replay on a fallback provider', async () => {
  const calls: string[] = [];
  const first = { ...provider, id: 'openai-first', baseUrl: 'https://first.example/v1' };
  const second = { ...provider, id: 'openai-second', baseUrl: 'https://second.example/v1' };
  const registry = new ModelRegistry([first, second], (async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: 'gpt-test' }] });
    calls.push(url.hostname);
    const data = url.hostname === 'first.example'
      ? 'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"partial"}\n\nevent: response.failed\ndata: {"type":"response.failed"}\n\n'
      : 'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"duplicate"}\n\n'
        + 'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed"}}\n\n';
    return new Response(`${data}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch);

  const response = await registry.streamChat('cloud-assisted', [{ role: 'user', content: 'Stream once' }]);
  const reader = response.body!.getReader();
  let content = '';
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      content += new TextDecoder().decode(next.value);
    }
  } catch { /* A mid-stream provider failure is surfaced after the already delivered delta. */ }
  assert.match(content, /"content":"partial"/);
  assert.doesNotMatch(content, /duplicate/);
  assert.deepEqual(calls, ['first.example']);
});

test('Responses provider remains unreachable from local-only chat', async () => {
  const calls: Array<{ url: URL; request: Request }> = [];
  const registry = new ModelRegistry([
    provider,
    { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }
  ], makeFetcher(async (url) => {
    if (url.hostname === '127.0.0.1') return Response.json({ choices: [{ message: { content: 'local' } }] });
    throw new Error('Cloud route must not be contacted for local-only requests');
  }, calls));
  await registry.chat('local-only', [{ role: 'user', content: 'private' }]);
  assert.ok(calls.filter(call => call.url.hostname === 'api.openai.com').every(call => call.url.pathname.endsWith('/models')),
    'model discovery may inspect provider metadata, but local-only chat must not send a prompt to OpenAI');
  assert.ok(calls.some(call => call.url.hostname === '127.0.0.1' && call.url.pathname.endsWith('/chat/completions')));
  await assert.rejects(registry.chat('local-only', [{ role: 'user', content: 'private' }], undefined, 'openai'), /MODEL_UNAVAILABLE_OR_FORBIDDEN/);
});

test('Responses reasoning effort is sent only when explicitly advertised by the model', async () => {
  const calls: Array<{ url: URL; request: Request }> = [];
  const registry = new ModelRegistry([provider], (async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    calls.push({ url, request });
    if (url.pathname.endsWith('/models')) return Response.json({ data: [
      { id: 'gpt-test', capabilities: ['chat', 'reasoning-effort'], reasoningEfforts: ['low', 'high'] }
    ] });
    const body = await request.json() as Record<string, unknown>;
    assert.deepEqual(body.reasoning, { effort: 'high' });
    return Response.json({ id: 'resp_reasoning', model: 'gpt-test', status: 'completed', output_text: 'Handled carefully', output: [] });
  }) as typeof fetch);

  const completion = await registry.chat('cloud-assisted', [{ role: 'user', content: 'Debug this' }], undefined, undefined,
    undefined, undefined, 'high') as { choices: Array<{ message: { content: string } }> };
  assert.equal(completion.choices[0]?.message.content, 'Handled carefully');
  assert.equal(calls.at(-1)?.url.pathname, '/v1/responses');
});

test('unsupported reasoning effort is rejected before sending an inference request', async () => {
  const calls: string[] = [];
  const registry = new ModelRegistry([{ ...provider, modelCapabilities: { 'gpt-test': {
    capabilities: ['chat', 'reasoning-effort'] as ModelCapability[], reasoningEfforts: ['low'] as ReasoningEffort[]
  } } }], (async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    calls.push(url.pathname);
    return url.pathname.endsWith('/models')
      ? Response.json({ data: [{ id: 'gpt-test', capabilities: ['chat', 'reasoning-effort'], reasoningEfforts: ['low'] }] })
      : Response.json({ id: 'unexpected' });
  }) as typeof fetch);
  await assert.rejects(registry.chat('cloud-assisted', [{ role: 'user', content: 'Fast task' }], undefined, undefined,
    undefined, undefined, 'high'), /REASONING_EFFORT_UNAVAILABLE/);
  assert.ok(calls.every(path => path.endsWith('/models')));
});

test('OpenAI models are not routed until capability metadata is explicitly configured', async () => {
  const calls: string[] = [];
  const registry = new ModelRegistry([{ ...provider, modelCapabilities: undefined }], (async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    calls.push(url.pathname);
    return url.pathname.endsWith('/models')
      ? Response.json({ data: [{ id: 'gpt-test', created: 1, object: 'model', owned_by: 'openai' }] })
      : Response.json({ id: 'unexpected' });
  }) as typeof fetch);
  assert.equal((await registry.discover())[0]?.models[0]?.capabilities?.length, 0);
  await assert.rejects(registry.chat('cloud-assisted', [{ role: 'user', content: 'must not route' }], 'gpt-test', 'openai'),
    /MODEL_UNAVAILABLE_OR_FORBIDDEN/);
  assert.ok(calls.every(path => path.endsWith('/models')));
});

test('OpenAI capability configuration is strictly parsed and gates the model catalog', () => {
  const providers = providersFromEnvironment({
    ECHA_OPENAI_API_KEY: 'configured-without-reading-value',
    ECHA_OPENAI_MODEL_CAPABILITIES: JSON.stringify({
      'gpt-6.2-astra': { capabilities: ['chat', 'tools', 'structured-output', 'reasoning-effort'], reasoningEfforts: ['low', 'medium', 'high'] }
    })
  });
  const openai = providers.find(candidate => candidate.id === 'openai');
  assert.deepEqual(openai?.modelCapabilities?.['gpt-6.2-astra'], {
    capabilities: ['chat', 'tools', 'structured-output', 'reasoning-effort'], reasoningEfforts: ['low', 'medium', 'high']
  });
  const invalid = providersFromEnvironment({ ECHA_OPENAI_MODEL_CAPABILITIES: '{"model":{"capabilities":["chat","invented"]}}' })
    .find(candidate => candidate.id === 'openai');
  assert.deepEqual(invalid?.modelCapabilities, {});
});

test('Responses capability declarations do not expose modalities without adapter support', async () => {
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (new URL(request.url).pathname.endsWith('/models')) {
      return Response.json({ data: [{ id: 'gpt-text' }, { id: 'gpt-vision-only' }] });
    }
    return Response.json({ id: 'unexpected-inference' });
  }) as typeof fetch;
  const registry = new ModelRegistry([{ ...provider, modelCapabilities: {
    'gpt-text': { capabilities: ['chat', 'vision', 'audio', 'embedding'] },
    'gpt-vision-only': { capabilities: ['vision'] }
  } }], fetcher);
  const models = (await registry.discover())[0]?.models ?? [];
  assert.deepEqual(models.find(model => model.id === 'gpt-text')?.capabilities, ['chat']);
  assert.deepEqual(models.find(model => model.id === 'gpt-vision-only')?.capabilities, []);
  await assert.rejects(registry.chat('cloud-assisted', [{ role: 'user', content: 'image request' }], 'gpt-vision-only', 'openai'),
    /MODEL_UNAVAILABLE_OR_FORBIDDEN/);
});
