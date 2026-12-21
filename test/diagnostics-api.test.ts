import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import type { Harness } from '../src/harness.js';
import type { ModelRegistry } from '../src/models.js';
import { ModelRegistry as RealModelRegistry } from '../src/models.js';
import { LocalDiagnostics } from '../src/local-diagnostics.js';
import { Store } from '../src/storage.js';

const token = ['diagnostics', 'api', 'fixture', 'access', '000000000000000000'].join('-');
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

test('diagnostics controls are authenticated, strict and clear data on opt-out', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, token);
  try {
    const path = '/v1/system/diagnostics';
    const put = (body: unknown) => app.request(path, { method: 'PUT', headers, body: JSON.stringify(body) });
    for (const method of ['GET', 'PUT', 'DELETE']) assert.equal((await app.request(path, { method })).status, 401);
    const initial = await app.request(path, { headers });
    assert.equal(initial.headers.get('cache-control'), 'private, no-store');
    assert.equal((await initial.json()).enabled, false);
    assert.equal((await put({ enabled: 'true' })).status, 400);
    assert.equal((await put({ enabled: true, extra: true })).status, 400);
    assert.equal((await (await put({ enabled: true })).json()).enabled, true);
    assert.equal((await (await put({ enabled: false })).json()).events.length, 0);
    assert.equal((await app.request(path, { method: 'DELETE', headers })).status, 200);
  } finally { app.dispose(); store.close(); }
});

test('gateway and provider spans share a trace for real registry dispatch', async () => {
  const store = new Store(':memory:');
  const diagnostics = new LocalDiagnostics();
  const fetcher = (async (url: string | URL | Request) => String(url).endsWith('/models')
    ? Response.json({ data: [{ id: 'fixture-model' }] })
    : Response.json({ choices: [{ message: { role: 'assistant', content: 'private answer' } }], usage: { prompt_tokens: 2 } })) as typeof fetch;
  const registry = new RealModelRegistry([{ id: 'fixture', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }], fetcher, { diagnostics });
  const app = createApi(store, token, registry, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, diagnostics);
  try {
    diagnostics.setEnabled(true);
    const response = await app.request('/v1/chat', { method: 'POST', headers,
      body: JSON.stringify({ messages: [{ role: 'user', content: 'private prompt' }] }) });
    assert.equal(response.status, 200);
    const events = diagnostics.snapshot().events;
    assert.deepEqual(events.map(event => event.operation), ['provider.discover', 'model.chat', 'chat.request']);
    assert.equal(new Set(events.map(event => event.traceId)).size, 1);
    assert.equal(events[1]!.inputTokens, 2);
    assert.doesNotMatch(JSON.stringify(events), /private prompt|private answer|fixture-model/u);
  } finally { app.dispose(); store.close(); }
});

test('actual API dispatch records only safe model and task spans after opt-in', async () => {
  const store = new Store(':memory:');
  const registry = {
    chat: async () => ({ choices: [{ message: { role: 'assistant', content: 'private answer' } }] }),
    streamChat: async () => new Response('data: [DONE]\n\n')
  } as unknown as ModelRegistry;
  const harness = { runNext: async () => ({ id: 'fixture', state: 'verifying' }) } as unknown as Harness;
  const app = createApi(store, token, registry, undefined, harness);
  const path = '/v1/system/diagnostics';
  const postChat = (url: string) => app.request(url, { method: 'POST', headers,
    body: JSON.stringify({ messages: [{ role: 'user', content: 'private prompt' }] }) });
  try {
    assert.equal((await postChat('/v1/chat')).status, 200);
    assert.equal((await (await app.request(path, { headers })).json()).events.length, 0);
    await app.request(path, { method: 'PUT', headers, body: '{"enabled":true}' });
    assert.equal((await postChat('/v1/chat')).status, 200);
    const stream = await postChat('/v1/chat/stream');
    assert.equal(stream.status, 200);
    await stream.text();
    const project = store.createProject('Fixture');
    assert.equal((await app.request(`/v1/projects/${project.id}/tasks/run-next`, { method: 'POST', headers, body: '{}' })).status, 200);
    const snapshot = await (await app.request(path, { headers })).json();
    assert.deepEqual(snapshot.events.map((event: { operation: string }) => event.operation), ['chat.request', 'chat.stream', 'task.run']);
    assert.doesNotMatch(JSON.stringify(snapshot), /private prompt|private answer|fixture/iu);
    const cleared = await (await app.request(path, { method: 'DELETE', headers })).json();
    assert.equal(cleared.enabled, true);
    assert.deepEqual(cleared.events, []);
  } finally { app.dispose(); store.close(); }
});
