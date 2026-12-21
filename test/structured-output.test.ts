import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { isSupportedStructuredOutputSchema } from '../src/json-schema.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

const token = 'structured-output-test-token-with-sufficient-length';
const responseFormat = {
  name: 'answer',
  schema: {
    type: 'object',
    properties: { answer: { type: 'integer', minimum: 0 } },
    required: ['answer'],
    additionalProperties: false
  }
};

function completion(content: string): Response {
  return Response.json({ choices: [{ message: { role: 'assistant', content } }] });
}

function localRegistry(fetcher: typeof fetch) {
  return new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1',
    modelCapabilities: { qwen: { capabilities: ['chat', 'structured-output'] } } }], fetcher, {
    requestTimeoutMs: 1000, retryDelayMs: 0, maxRoutes: 3
  });
}

test('structured-output schema validation enforces the bounded strict provider dialect', () => {
  assert.equal(isSupportedStructuredOutputSchema(responseFormat.schema), true);
  assert.equal(isSupportedStructuredOutputSchema({ type: 'string' }), false);
  assert.equal(isSupportedStructuredOutputSchema({ type: 'object', properties: { answer: { type: 'integer' } }, required: [], additionalProperties: false }), false);
  assert.equal(isSupportedStructuredOutputSchema({ type: 'object', properties: { answer: { type: 'integer' } }, required: ['answer'] }), false);
  assert.equal(isSupportedStructuredOutputSchema({ type: 'object', properties: { answer: { type: 'string', maxLength: 10 } }, required: ['answer'], additionalProperties: false }), false);
});

test('ModelRegistry sends bounded JSON Schema format and returns only schema-conforming completions', async () => {
  let requestBody: Record<string, unknown> | undefined;
  const registry = localRegistry((async (_input: string | URL | Request, init?: RequestInit) => {
    if (String(_input).endsWith('/models')) return Response.json({ data: [{ id: 'qwen', capabilities: ['chat', 'structured-output'] }] });
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return completion('{"answer":42}');
  }) as typeof fetch);

  const result = await registry.chat('local-only', [{ role: 'user', content: 'Return 42.' }], undefined, undefined, undefined, responseFormat);
  assert.deepEqual((requestBody?.response_format as { type: string; json_schema: { name: string; strict: boolean; schema: unknown } }), {
    type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: responseFormat.schema }
  });
  assert.equal(((result as { choices: Array<{ message: { content: string } }> }).choices[0]?.message.content), '{"answer":42}');
});

test('ModelRegistry rejects malformed structured content instead of returning it as successful output', async () => {
  const registry = localRegistry((async (input: string | URL | Request) => String(input).endsWith('/models')
    ? Response.json({ data: [{ id: 'qwen' }] })
    : completion('{"answer":"wrong"}')) as typeof fetch);

  await assert.rejects(registry.chat('local-only', [{ role: 'user', content: 'Return a number.' }],
    'qwen', 'local', undefined, responseFormat), /INVALID_STRUCTURED_OUTPUT/);
});

test('ModelRegistry rejects multi-choice responses when any choice could escape schema validation', async () => {
  const registry = localRegistry((async (input: string | URL | Request) => String(input).endsWith('/models')
    ? Response.json({ data: [{ id: 'qwen' }] })
    : Response.json({ choices: [
      { message: { content: '{"answer":42}' } },
      { message: { content: '{"answer":"unvalidated"}' } }
    ] })) as typeof fetch);

  await assert.rejects(registry.chat('local-only', [{ role: 'user', content: 'Return one result.' }],
    'qwen', 'local', undefined, responseFormat), /INVALID_STRUCTURED_OUTPUT/);
});

test('unsupported structured-output providers fall through only to compatible routes in the privacy scope', async () => {
  const calls: string[] = [];
  const registry = new ModelRegistry([
    { id: 'first-local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1', modelCapabilities: { '11411': { capabilities: ['chat', 'structured-output'] } } },
    { id: 'second-local', kind: 'local', baseUrl: 'http://127.0.0.1:11412/v1', modelCapabilities: { '11412': { capabilities: ['chat', 'structured-output'] } } },
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://cloud.example/v1', apiKey: 'test-only' }
  ], (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: url.port || 'cloud-model' }] });
    calls.push(url.host);
    if (url.port === '11411') return Response.json({ error: 'unsupported format' }, { status: 400 });
    return completion('{"answer":7}');
  }) as typeof fetch, { retryDelayMs: 0, requestTimeoutMs: 1000, maxRoutes: 3 });

  await registry.chat('local-only', [{ role: 'user', content: 'Return a number.' }], undefined, undefined, undefined, responseFormat);
  assert.deepEqual(calls, ['127.0.0.1:11411', '127.0.0.1:11412']);
  await assert.rejects(registry.chat('local-only', [{ role: 'user', content: 'Return a number.' }], '11411', 'first-local', undefined, responseFormat), /STRUCTURED_OUTPUT_UNSUPPORTED/);
  assert.deepEqual(calls.slice(2), ['127.0.0.1:11411']);
});

test('capability metadata excludes a model that explicitly lacks structured-output support', async () => {
  let completions = 0;
  const registry = localRegistry((async (input: string | URL | Request) => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'chat-only', capabilities: ['chat'] }] });
    completions++;
    return completion('{"answer":1}');
  }) as typeof fetch);

  await assert.rejects(registry.chat('local-only', [{ role: 'user', content: 'Return JSON.' }], undefined, undefined, undefined, responseFormat), /NO_AVAILABLE_MODEL/);
  assert.equal(completions, 0);
});

test('authenticated chat validates response-format schema before provider access and validates live response content', async () => {
  let completions = 0;
  const registry = localRegistry((async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'qwen' }] });
    completions++;
    const body = JSON.parse(String(init?.body)) as { response_format?: { type: string } };
    assert.equal(body.response_format?.type, 'json_schema');
    return completion('{"answer":42}');
  }) as typeof fetch);
  const store = new Store(':memory:');
  const app = createApi(store, token, registry);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const malformed = await app.request('/v1/chat', {
      method: 'POST', headers,
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Return JSON.' }], responseFormat: {
        name: 'answer', schema: { type: 'string', pattern: '.*' }
      } })
    });
    assert.equal(malformed.status, 400);
    assert.equal(completions, 0);

    const unauthorized = await app.request('/v1/chat', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Return JSON.' }], responseFormat })
    });
    assert.equal(unauthorized.status, 401);
    assert.equal(completions, 0);

    const valid = await app.request('/v1/chat', {
      method: 'POST', headers,
      body: JSON.stringify({ privacy: 'local-only', messages: [{ role: 'user', content: 'Return 42.' }], responseFormat })
    });
    assert.equal(valid.status, 200);
    assert.equal(completions, 1);
    assert.equal(((await valid.json() as { choices: Array<{ message: { content: string } }> }).choices[0]?.message.content), '{"answer":42}');
  } finally {
    app.dispose();
    store.close();
  }
});

test('stream endpoint rejects structured-format requests instead of silently omitting validation', async () => {
  let completionRequests = 0;
  const registry = localRegistry((async (input: string | URL | Request) => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'qwen' }] });
    completionRequests++;
    return new Response('');
  }) as typeof fetch);
  const store = new Store(':memory:');
  const app = createApi(store, token, registry);
  try {
    const response = await app.request('/v1/chat/stream', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Return JSON.' }], responseFormat })
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'STRUCTURED_OUTPUT_NOT_SUPPORTED_FOR_STREAM' });
    assert.equal(completionRequests, 0);
  } finally {
    app.dispose();
    store.close();
  }
});
