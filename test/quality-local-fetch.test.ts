import assert from 'node:assert/strict';
import { test } from 'node:test';
import { qualityLocalFetch } from '../src/quality-local-fetch.js';
import { ModelRegistry } from '../src/models.js';
import { modelQualityRegistryAdapter, runModelQualityEvaluation } from '../src/model-quality-evaluation.js';

const endpoint = 'http://127.0.0.1:11434', model = 'qwen2.5:3b';

test('local quality transport permits model discovery, selected model metadata and deterministic generation', async () => {
  const requests: Array<{ path: string; method: string; body: unknown; redirect?: RequestRedirect }> = [];
  const transport: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    requests.push({ path: new URL(request.url).pathname, method: request.method,
      body: request.method === 'POST' ? await request.json() : null, redirect: init?.redirect });
    return Response.json({ ok: true });
  };
  const localFetch = qualityLocalFetch(endpoint, model, transport);
  await localFetch(`${endpoint}/v1/models`);
  await localFetch(`${endpoint}/api/show`, { method: 'POST', body: JSON.stringify({ model }) });
  await localFetch(`${endpoint}/v1/chat/completions`, { method: 'POST', body: JSON.stringify({ model, temperature: 1, seed: 9, max_tokens: 1000, messages: [] }) });
  assert.deepEqual(requests, [
    { path: '/v1/models', method: 'GET', body: null, redirect: 'error' },
    { path: '/api/show', method: 'POST', body: { model }, redirect: 'error' },
    { path: '/v1/chat/completions', method: 'POST', body: { model, temperature: 0, seed: 42, max_tokens: 256, messages: [] }, redirect: 'error' }
  ]);
});

test('local quality transport rejects other origins, paths, methods and models before dispatch', async () => {
  let calls = 0;
  const localFetch = qualityLocalFetch(endpoint, model, async () => { calls++; return Response.json({}); });
  for (const url of ['http://127.0.0.1:11435/api/show', 'http://localhost:11434/api/show',
    'https://example.org/api/show', `${endpoint}/api/tags`, `${endpoint}/v1/models?x=1`]) {
    await assert.rejects(localFetch(url), /QUALITY_NETWORK_DENIED/u);
  }
  for (const [path, init] of [
    ['/api/show', {}], ['/v1/models', { method: 'POST' }], ['/v1/chat/completions', {}],
    ['/api/show', { method: 'POST', body: JSON.stringify({ model: 'other' }) }],
    ['/api/show', { method: 'POST', body: JSON.stringify({ model, extra: true }) }],
    ['/v1/chat/completions', { method: 'POST', body: JSON.stringify({ model: 'other' }) }],
    ['/v1/chat/completions', { method: 'POST', body: '{invalid' }]
  ] as Array<[string, RequestInit]>) await assert.rejects(localFetch(endpoint + path, init), /QUALITY_REQUEST_INVALID/u);
  assert.equal(calls, 0);
  for (const invalid of ['http://localhost:11434', 'https://example.org', 'http://127.0.0.1:11434/path']) {
    assert.throws(() => qualityLocalFetch(invalid, model));
  }
  assert.throws(() => qualityLocalFetch(endpoint, 'remote:cloud'));
});

test('actual registry quality evaluation reaches metadata and generation through the restricted transport', async () => {
  let shows = 0, generations = 0;
  const transport: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    assert.equal(init?.redirect, 'error');
    if (path === '/v1/models') return Response.json({ data: [{ id: model }, { id: 'other' }] });
    const body = await request.json() as { model: string; temperature?: number; seed?: number; max_tokens?: number;
      messages?: Array<{ content: string }> };
    assert.equal(body.model, model);
    if (path === '/api/show') { shows++; return Response.json({ capabilities: ['completion', 'tools'] }); }
    assert.equal(path, '/v1/chat/completions');
    assert.deepEqual([body.temperature, body.seed, body.max_tokens], [0, 42, 256]);
    generations++;
    const prompt = body.messages?.at(-1)?.content ?? '';
    const message = prompt.includes('lookup_temperature')
      ? { tool_calls: [{ type: 'function', function: { name: 'lookup_temperature', arguments: '{"city":"Oslo"}' } }] }
      : { content: prompt.includes('JSON') ? '{"color":"blue","count":3}' : prompt.includes('MAPLE') ? 'MAPLE' : '102' };
    return Response.json({ choices: [{ message }] });
  };
  const registry = new ModelRegistry([{ id: 'ollama', kind: 'local', baseUrl: `${endpoint}/v1`,
    modelCapabilities: { [model]: { capabilities: ['chat', 'structured-output', 'tools'] } } }], qualityLocalFetch(endpoint, model, transport),
    { probeTimeoutMs: 5000, requestTimeoutMs: 5000, maxRoutes: 1 });
  const report = await runModelQualityEvaluation(modelQualityRegistryAdapter(registry, model, 'controlled-fixture'), true, 5000);
  assert.ok(shows > 0); assert.equal(generations, 4);
  assert.ok(report.results.every(result => result.outcome === 'scored'), JSON.stringify(report.results));
});
