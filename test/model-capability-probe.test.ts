import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ModelRegistry, type ProviderConfig } from '../src/models.js';
import { inspectModelCapabilities, inspectProbeStream, ModelCapabilityDiagnostics, ModelCapabilityHistory } from '../src/model-capability-probe.js';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';

const token = randomBytes(32).toString('hex');
const providerCredential = randomBytes(24).toString('hex');
const local: ProviderConfig = { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:9999/v1',
  modelCapabilities: { selected: { capabilities: ['chat', 'structured-output'], structuredToolFallback: true } } };
const cloud: ProviderConfig = { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://example.test/v1', apiKey: providerCredential };
const frame = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
const wire = frame('ST') + frame('REAM') + 'data: [DONE]\n\n';
const responseStream = (body = wire) => new Response(body, { headers: { 'content-type': 'text/event-stream' } });

test('recent native probe evidence survives restart only for the same provider configuration and privacy', async () => {
  const store = new Store(':memory:');
  const calls: Array<{ url: string; body?: any }> = [];
  const config: ProviderConfig = { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:9999/v1' };
  const first = new ModelRegistry([config], fixture(calls));
  const api = createApi(store, token, first);
  let second: ModelRegistry | undefined, secondApi: ReturnType<typeof createApi> | undefined;
  let changed: ModelRegistry | undefined, changedApi: ReturnType<typeof createApi> | undefined;
  try {
    const response = await api.request('/v1/models/capability-check', { method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only', providerId: 'local', modelId: 'selected', consent: true }) });
    assert.equal(response.status, 200);
    second = new ModelRegistry([config], fixture(calls)); secondApi = createApi(store, token, second);
    assert.equal((await second.select('local-only', undefined, undefined, 'tools')).model.id, 'selected');
    assert.equal((await second.select('local-only', undefined, undefined, 'tools')).model.routingCapabilityEvidence?.source, 'explicit-native-probe');
    await assert.rejects(second.select('cloud-assisted', undefined, undefined, 'tools'), /NO_AVAILABLE_MODEL/u);
    changed = new ModelRegistry([{ ...config, baseUrl: 'http://127.0.0.1:9998/v1' }], fixture(calls));
    changedApi = createApi(store, token, changed);
    await assert.rejects(changed.select('local-only', undefined, undefined, 'tools'), /NO_AVAILABLE_MODEL/u);
  } finally { await changedApi?.dispose(); changed?.dispose(); await secondApi?.dispose(); second?.dispose(); await api.dispose(); first.dispose(); store.close(); }
});
function fixture(calls: Array<{ url: string; body?: any }>): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url), body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ url: path, body });
    if (path.endsWith('/models')) return Response.json({ data: [{ id: 'selected' }, { id: 'other' }] });
    if (body.stream) return responseStream();
    if (body.tools) return Response.json({ choices: [{ message: { tool_calls: [{ function: { name: 'add_numbers', arguments: '{"a":2,"b":3}' } }] } }] });
    if (body.response_format) return Response.json({ choices: [{ message: { content: '{"answer":7}' } }] });
    return Response.json({ choices: [{ message: { content: 'READY' } }] });
  }) as typeof fetch;
}

test('Ollama capability evidence follows the installed digest across tag replacement', async () => {
  const store = new Store(':memory:');
  const config: ProviderConfig = { id: 'ollama', kind: 'local', baseUrl: 'http://127.0.0.1:9999/v1' };
  let digest = 'a'.repeat(64), replaceDuringProbe = false;
  const base = fixture([]);
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    if (path === '/api/tags') return Response.json({ models: [{ name: 'selected', digest }] });
    if (path === '/api/show') return Response.json({ capabilities: ['completion'] });
    if (replaceDuringProbe && init?.body) digest = 'c'.repeat(64);
    return base(input, init);
  }) as typeof fetch;
  const registry = new ModelRegistry([config], fetcher), app = createApi(store, token, registry);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const body = JSON.stringify({ privacy: 'local-only', providerId: 'ollama', modelId: 'selected', consent: true });
  const query = new URLSearchParams({ privacy: 'local-only', providerId: 'ollama', modelId: 'selected' });
  try {
    assert.equal((await app.request('/v1/models/capability-check', { method: 'POST', headers, body })).status, 200);
    assert.equal((await registry.select('local-only', undefined, undefined, 'tools')).model.id, 'selected');
    const catalog = await (await app.request('/v1/models', { headers })).text();
    assert.ok(!catalog.includes(digest), 'manifest identity stays internal');
    digest = 'b'.repeat(64);
    await assert.rejects(registry.select('local-only', undefined, undefined, 'tools'), /NO_AVAILABLE_MODEL/u);
    const history = await (await app.request(`/v1/models/capability-check?${query}`, { headers })).json() as { report: unknown };
    assert.equal(history.report, null);
    replaceDuringProbe = true;
    assert.equal((await app.request('/v1/models/capability-check', { method: 'POST', headers, body })).status, 502);
  } finally { await app.dispose(); registry.dispose(); store.close(); }
});

test('explicit authenticated capability check exercises exact native route and persists only safe metadata', async () => {
  const store = new Store(':memory:');
  const calls: Array<{ url: string; body?: any }> = [];
  const registry = new ModelRegistry([local, cloud], fixture(calls), { retryDelayMs: 0 });
  const app = createApi(store, token, registry);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const body = { privacy: 'local-only', providerId: 'local', modelId: 'selected', consent: true };
  try {
    assert.equal((await app.request('/v1/models/capability-check', { method: 'POST', body: JSON.stringify(body) })).status, 401);
    assert.equal((await app.request('/v1/models/capability-check', { method: 'POST', headers, body: JSON.stringify({ ...body, consent: false }) })).status, 400);
    assert.equal((await app.request('/v1/models/capability-check', { method: 'POST', headers, body: JSON.stringify({ ...body, providerId: 'cloud' }) })).status, 403);
    assert.equal(calls.length, 0);
    const result = await app.request('/v1/models/capability-check', { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal(result.status, 200);
    const { report } = await result.json() as any;
    for (const check of Object.values(report.checks) as any[]) assert.equal(check.outcome, 'passed');
    assert.equal(calls.filter(call => call.body).length, 4);
    assert.ok(calls.every(call => call.url.startsWith('http://127.0.0.1:9999/')));
    assert.ok(calls.filter(call => call.body).every(call => call.body.model === 'selected'));
    assert.ok(calls.some(call => call.body?.tools?.[0]?.function?.name === 'add_numbers'));
    const query = new URLSearchParams({ privacy: 'local-only', providerId: 'local', modelId: 'selected' });
    const history = await app.request(`/v1/models/capability-check?${query}`, { headers });
    assert.deepEqual((await history.json() as any).report, report);
    const rows = JSON.stringify(store.db.prepare('SELECT * FROM model_capability_history').all());
    for (const secret of ['selected', providerCredential, 'READY', '127.0.0.1', 'add_numbers']) assert.ok(!rows.includes(secret));
    assert.equal((await app.request(`/v1/models/capability-check?${new URLSearchParams({ ...Object.fromEntries(query), privacy: 'cloud-assisted' })}`, { headers })).status, 200);
    assert.equal((await registry.select('local-only', 'selected', 'local', 'chat')).model.id, 'selected');
    await assert.rejects(registry.select('local-only', 'selected', 'local', 'tools'), /MODEL_UNAVAILABLE_OR_FORBIDDEN/u);
  } finally { await app.dispose(); registry.dispose(); store.close(); }
});

test('stream evidence rejects buffered, invalid, oversized and incomplete streams', async () => {
  const signal = new AbortController().signal;
  assert.equal(await inspectProbeStream(responseStream(), signal), true);
  assert.equal(await inspectProbeStream(responseStream(frame('one two ') + frame('three four five') + 'data: [DONE]\n\n'), signal), true);
  assert.equal(await inspectProbeStream(responseStream(frame('one two ') + frame('unrelated text') + 'data: [DONE]\n\n'), signal), false);
  for (const body of [frame('STREAM') + 'data: [DONE]\n\n', frame('ST') + frame('REAM'),
    'data: invalid\n\n', ':' + 'x'.repeat(65537)]) {
    const result = await inspectProbeStream(responseStream(body), signal).catch(() => false);
    assert.equal(result, false);
  }
  assert.equal(await inspectProbeStream(Response.json({}), signal), false);
  const aborted = AbortSignal.abort(new Error('cancelled'));
  await assert.rejects(inspectProbeStream(responseStream(), aborted), /cancelled/u);
});

test('stream probe releases promptly when a provider never acknowledges cancellation', async () => {
  let cancellations = 0;
  const stubborn = (wire?: string) => new Response(new ReadableStream<Uint8Array>({
    start(controller) { if (wire) controller.enqueue(new TextEncoder().encode(wire)); },
    cancel() { cancellations++; return new Promise<void>(() => {}); }
  }), { headers: { 'content-type': 'text/event-stream' } });
  const bounded = async <T>(operation: Promise<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try { return await Promise.race([operation, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('PROBE_STALLED')), 500);
    })]); } finally { clearTimeout(timer); }
  };
  const signal = new AbortController().signal;
  assert.equal(await bounded(inspectProbeStream(stubborn(wire), signal)), true);
  const invalid = stubborn();
  assert.equal(await bounded(inspectProbeStream(new Response(invalid.body, { status: 503 }), signal)), false);
  const controller = new AbortController();
  const pending = inspectProbeStream(stubborn(), controller.signal);
  controller.abort(new Error('cancelled'));
  await assert.rejects(bounded(pending), /cancelled/u);
  assert.equal(cancellations, 3);
});

test('capability history survives reopen and is capped without storing identifiers', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-capability-history-'));
  const path = join(directory, 'history.db');
  let db = new DatabaseSync(path);
  try {
    let history = new ModelCapabilityHistory(db);
    const report = { checkedAt: new Date().toISOString(), checks: {
      chat: { outcome: 'passed' as const, elapsedMs: 1 }, stream: { outcome: 'passed' as const, elapsedMs: 2 },
      'structured-output': { outcome: 'invalid-result' as const, elapsedMs: 3 }, tools: { outcome: 'unavailable' as const, elapsedMs: 4 } } };
    for (let i = 0; i < 260; i++) history.record('provider', `model-${i}`, 'local-only', report);
    assert.equal((db.prepare('SELECT count(*) AS n FROM model_capability_history').get() as { n: number }).n, 256);
    db.close(); db = new DatabaseSync(path); history = new ModelCapabilityHistory(db);
    assert.ok(history.get('provider', 'model-259', 'local-only'));
    assert.equal(history.get('provider', 'model-259', 'cloud-assisted'), null);
    assert.ok(!JSON.stringify(db.prepare('SELECT * FROM model_capability_history').all()).includes('model-259'));
  } finally { db.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('probe failure results are sanitized and cancellation stops later requests', async () => {
  const signal = new AbortController();
  let count = 0;
  const fail = async (): Promise<never> => { count++; throw new Error('PROVIDER_HTTP_401'); };
  const report = await inspectModelCapabilities({ chat: fail, stream: fail, tools: fail }, signal.signal);
  assert.equal(count, 4);
  assert.equal(report.checks.chat.outcome, 'authentication-required');
  assert.equal(report.checks.tools.outcome, 'authentication-required');
  assert.ok(!JSON.stringify(report).includes('PROVIDER_HTTP'));
  count = 0;
  const cancel = async (): Promise<never> => { count++; signal.abort(new Error('cancelled')); throw signal.signal.reason; };
  await assert.rejects(inspectModelCapabilities({ chat: cancel, stream: cancel, tools: cancel }, signal.signal), /cancelled/u);
  assert.equal(count, 1);
});

test('concurrent checks are rejected and canceled checks never persist', async () => {
  const db = new DatabaseSync(':memory:');
  const diagnostics = new ModelCapabilityDiagnostics(db);
  const controller = new AbortController();
  let resume!: () => void;
  const pending = new Promise<void>(resolve => { resume = resolve; });
  const registry = { resolveCapabilityBinding: async () => undefined,
    verifyCapabilities: async () => { await pending; controller.signal.throwIfAborted(); throw new Error('unexpected'); } } as unknown as ModelRegistry;
  try {
    const first = diagnostics.verify(registry, 'local-only', 'local', 'selected', controller.signal);
    await assert.rejects(diagnostics.verify(registry, 'local-only', 'local', 'selected', controller.signal), /CAPABILITY_PROBE_BUSY/u);
    controller.abort(new Error('cancelled')); resume();
    await assert.rejects(first, /cancelled/u);
    assert.equal(diagnostics.get('local', 'selected', 'local-only'), null);
  } finally { db.close(); }
});

test('only explicit recent probes affect automatic routing within the same privacy scope', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let valid = true;
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'unknown' }, { id: 'declared' }] });
    const body = JSON.parse(String(init?.body));
    if (body.stream) return responseStream(valid ? wire : frame('STREAM') + 'data: [DONE]\n\n');
    if (body.tools) return Response.json({ choices: [{ message: { tool_calls: valid ? [{ function: { name: 'add_numbers', arguments: '{"a":2,"b":3}' } }] : [] } }] });
    if (body.response_format) return Response.json({ choices: [{ message: { content: valid ? '{"answer":7}' : '{"answer":0}' } }] });
    return Response.json({ choices: [{ message: { content: valid ? 'READY' : 'wrong' } }] });
  }) as typeof fetch;
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:9999/v1',
    modelCapabilities: { declared: { capabilities: ['chat', 'tools', 'structured-output'] } } }], fetcher);
  const signal = new AbortController().signal;
  try {
    assert.equal((await registry.select('local-only', undefined, undefined, 'tools')).model.id, 'declared');
    await registry.verifyCapabilities('local-only', 'local', 'unknown', signal);
    const discovered = await registry.select('local-only', undefined, undefined, 'tools');
    assert.ok(['unknown', 'declared'].includes(discovered.model.id));
    const explicit = await registry.select('local-only', 'unknown', 'local', 'chat');
    assert.equal(explicit.model.routingCapabilityEvidence, undefined);
    await assert.rejects(registry.select('local-only', 'unknown', 'local', 'tools'), /MODEL_UNAVAILABLE_OR_FORBIDDEN/u);
    valid = false;
    await registry.verifyCapabilities('local-only', 'local', 'declared', signal);
    assert.equal((await registry.select('local-only', undefined, undefined, 'tools')).model.id, 'unknown');
    assert.equal((await registry.select('cloud-assisted', undefined, undefined, 'tools')).model.id, 'declared');
    assert.equal((await registry.select('local-only', 'declared', 'local', 'tools')).model.id, 'declared');
    now += 15 * 60_000 + 1;
    assert.equal((await registry.select('local-only', undefined, undefined, 'tools')).model.id, 'declared');
  } finally { registry.dispose(); }
});
