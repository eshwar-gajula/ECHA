import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { ModelRegistry } from '../src/models.js';
import { projectModelPreferenceSchema } from '../src/project-model-preferences.js';
import { Store } from '../src/storage.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';
import { Harness } from '../src/harness.js';
import { setProjectModelPreference } from '../src/project-model-preferences.js';

test('project model preferences respect execution privacy, revisions and scoped chat routing', async () => {
  const calls: Array<{ url: string; model?: string }> = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    const cloud = url.startsWith('https://gateway.example/');
    const body = init?.body ? JSON.parse(String(init.body)) as { model?: string } : undefined;
    calls.push({ url, ...(body?.model ? { model: body.model } : {}) });
    if (url.endsWith('/models')) return Response.json({ data: cloud ? [{ id: 'cloud-model' }] : [{ id: 'local-a' }, { id: 'local-b' }] });
    if (url.endsWith('/chat/completions')) return Response.json({ model: body?.model, choices: [{ message: { role: 'assistant', content: 'Ready' } }] });
    throw new Error('Unexpected request');
  };
  const registry = new ModelRegistry([
    { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' },
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://gateway.example/v1', apiKey: 'test-fixture' }
  ], fetcher);
  const store = new Store(':memory:');
  const token = randomBytes(32).toString('hex');
  const app = createApi(store, token, registry);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const put = (path: string, body: object) => app.request(path, { method: 'PUT', headers, body: JSON.stringify(body) });
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    const conversation = store.createConversation(a.id, 'Chat');
    const path = `/v1/projects/${a.id}/model-preference`;
    assert.equal((await app.request(path)).status, 401);
    const initial = await app.request(path, { headers });
    assert.equal(initial.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await initial.json(), { route: null, revision: 0, updatedAt: null });
    const saved = await put(path, { revision: 0, privacy: 'local-only', route: { providerId: 'local', model: 'local-b' } });
    assert.equal(saved.status, 200);
    const preference: unknown = await saved.json();
    assert.equal(Value.Check(projectModelPreferenceSchema, preference), true);
    assert.ok(calls.every(call => !call.url.startsWith('https://')));
    assert.equal((await put(path, { revision: 0, privacy: 'local-only', route: null })).status, 409);
    assert.equal((await put(path, { revision: 1, privacy: 'local-only', route: { providerId: 'cloud', model: 'cloud-model' } })).status, 400);
    assert.ok(calls.every(call => !call.url.startsWith('https://')), 'local-only must never discover cloud');
    assert.deepEqual(await (await app.request(`/v1/projects/${b.id}/model-preference`, { headers })).json(), { route: null, revision: 0, updatedAt: null });
    const chat = await app.request('/v1/chat', { method: 'POST', headers, body: JSON.stringify({ projectId: a.id,
      conversationId: conversation.id, privacy: 'local-only', messages: [{ role: 'user', content: 'Hello' }] }) });
    assert.equal(chat.status, 200);
    assert.equal(calls.at(-1)?.model, 'local-b');
    const policy = store.getProjectPrivacyPolicy(a.id)!;
    store.setProjectPrivacyPolicy(a.id, policy.revision, 'local-only');
    assert.equal((await put(path, { revision: 1, privacy: 'cloud-assisted', route: { providerId: 'cloud', model: 'cloud-model' } })).status, 403);
    assert.ok(calls.every(call => !call.url.startsWith('https://')));
    const reset = await put(path, { revision: 1, privacy: 'local-only', route: null });
    assert.equal(reset.status, 200);
    assert.equal((await reset.json() as { route: unknown }).route, null);
    assert.ok(`${JSON.stringify(generateGatewayOpenApi().paths)}`.includes('/v1/projects/{projectId}/model-preference'));
  } finally { app.dispose(); store.close(); }
});

test('saved cloud preferences never trigger cloud discovery or inference for local-only chat or tools', async () => {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input); calls.push(url);
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'local-model' }] });
    const body = JSON.parse(String(init?.body)) as { model: string; tools?: unknown[] };
    assert.equal(body.model, 'local-model');
    return Response.json({ choices: [{ message: body.tools ? { tool_calls: [{ type: 'function',
      function: { name: 'task_recordCompletion', arguments: '{"evidence":"Finished"}' } }] } : { role: 'assistant', content: 'Local answer' } }] });
  };
  const registry = new ModelRegistry([
    { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1', modelCapabilities: { 'local-model': { capabilities: ['chat', 'tools'] } } },
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://gateway.example/v1', apiKey: 'test-fixture' }
  ], fetcher);
  const store = new Store(':memory:');
  const token = randomBytes(32).toString('hex');
  const app = createApi(store, token, registry);
  try {
    const project = store.createProject('Privacy');
    const conversation = store.createConversation(project.id, 'Chat');
    setProjectModelPreference(store.db, project.id, { revision: 0, route: { providerId: 'cloud', model: 'cloud-model' } });
    const response = await app.request('/v1/chat', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ projectId: project.id, conversationId: conversation.id, privacy: 'local-only', messages: [{ role: 'user', content: 'Hello' }] }) });
    assert.equal(response.status, 200);
    const task = store.createTask(project.id, 'Record completion');
    const result = await new Harness(store, registry).runNext(project.id, { privacy: 'local-only', taskId: task.id }, () => {});
    assert.equal(result?.state, 'verifying');
    assert.ok(calls.some(url => url.endsWith('/chat/completions')));
    assert.ok(calls.every(url => url.startsWith('http://127.0.0.1:11434/')), 'local-only must not probe or invoke cloud');
  } finally { app.dispose(); store.close(); }
});

test('saved preference is soft on provider failure while an explicit override stays pinned', async () => {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/models')) return Response.json({ data: [{ id: url.includes('gateway.example') ? 'cloud-model' : 'local-model' }] });
    const body = JSON.parse(String(init?.body)) as { model: string }; calls.push(body.model);
    if (url.includes('gateway.example')) return new Response('unavailable', { status: 503 });
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'Local answer' } }] });
  };
  const registry = new ModelRegistry([
    { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' },
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://gateway.example/v1', apiKey: 'test-fixture' }
  ], fetcher, { retryDelayMs: 1 });
  const store = new Store(':memory:');
  const token = randomBytes(32).toString('hex');
  const app = createApi(store, token, registry);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const project = store.createProject('Fallback');
    const conversation = store.createConversation(project.id, 'Chat');
    setProjectModelPreference(store.db, project.id, { revision: 0, route: { providerId: 'cloud', model: 'cloud-model' } });
    const body = { projectId: project.id, conversationId: conversation.id, privacy: 'cloud-assisted', messages: [{ role: 'user', content: 'Hello' }] };
    const send = (extra = {}) => app.request('/v1/chat', { method: 'POST', headers, body: JSON.stringify({ ...body, ...extra }) });
    assert.equal((await send()).status, 200);
    assert.equal(calls[0], 'cloud-model'); assert.equal(calls.at(-1), 'local-model');
    calls.length = 0;
    assert.equal((await send({ model: 'cloud-model', providerId: 'cloud' })).status, 502);
    assert.ok(calls.length > 0 && calls.every(model => model === 'cloud-model'));
    calls.length = 0;
    assert.equal((await send({ model: 'local-model', providerId: 'local' })).status, 200);
    assert.deepEqual(calls, ['local-model']);
  } finally { app.dispose(); store.close(); }
});

test('tool execution falls back to a tool-capable local model when the saved cloud route fails', async () => {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/models')) return Response.json({ data: [{ id: url.includes('gateway.example') ? 'cloud-tools' : 'local-tools' }] });
    const body = JSON.parse(String(init?.body)) as { model: string; tools?: unknown[] };
    calls.push(body.model);
    assert.ok(body.tools?.length);
    if (url.includes('gateway.example')) return new Response('unavailable', { status: 503 });
    return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
      name: 'task_recordCompletion', arguments: '{"evidence":"Finished"}' } }] } }] });
  };
  const registry = new ModelRegistry([
    { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1', modelCapabilities: { 'local-tools': { capabilities: ['chat', 'tools'] } } },
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://gateway.example/v1', apiKey: 'test-fixture',
      modelCapabilities: { 'cloud-tools': { capabilities: ['chat', 'tools'] } } }
  ], fetcher, { retryDelayMs: 1 });
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Tools');
    setProjectModelPreference(store.db, project.id, { revision: 0, route: { providerId: 'cloud', model: 'cloud-tools' } });
    const task = store.createTask(project.id, 'Record completion');
    const result = await new Harness(store, registry).runNext(project.id, { privacy: 'cloud-assisted', taskId: task.id }, () => {});
    assert.equal(result?.state, 'verifying');
    assert.equal(calls[0], 'cloud-tools'); assert.equal(calls.at(-1), 'local-tools');
  } finally { store.close(); }
});

test('tool execution bypasses a saved chat-only model without sending it a tool request', async () => {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/models')) return Response.json({ data: [{ id: url.includes('gateway.example') ? 'cloud-chat' : 'local-tools' }] });
    const body = JSON.parse(String(init?.body)) as { model: string };
    calls.push(body.model);
    return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
      name: 'task_recordCompletion', arguments: '{"evidence":"Finished"}' } }] } }] });
  };
  const registry = new ModelRegistry([
    { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1', modelCapabilities: { 'local-tools': { capabilities: ['chat', 'tools'] } } },
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://gateway.example/v1', apiKey: 'test-fixture',
      modelCapabilities: { 'cloud-chat': { capabilities: ['chat'] } } }
  ], fetcher);
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Capability');
    setProjectModelPreference(store.db, project.id, { revision: 0, route: { providerId: 'cloud', model: 'cloud-chat' } });
    const task = store.createTask(project.id, 'Record completion');
    const result = await new Harness(store, registry).runNext(project.id, { privacy: 'cloud-assisted', taskId: task.id }, () => {});
    assert.equal(result?.state, 'verifying');
    assert.deepEqual(calls, ['local-tools']);
  } finally { store.close(); }
});

test('privacy changes during preference discovery prevent saving the cloud route', async () => {
  let entered!: () => void, resume!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { resume = resolve; });
  const fetcher: typeof fetch = async () => {
    entered(); await gate;
    return Response.json({ data: [{ id: 'cloud-model' }] });
  };
  const registry = new ModelRegistry([{ id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://gateway.example/v1', apiKey: 'test-fixture' }], fetcher);
  const store = new Store(':memory:');
  const token = randomBytes(32).toString('hex');
  const app = createApi(store, token, registry);
  try {
    const project = store.createProject('Race');
    const pending = app.request(`/v1/projects/${project.id}/model-preference`, { method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ revision: 0, privacy: 'cloud-assisted', route: { providerId: 'cloud', model: 'cloud-model' } }) });
    await started;
    assert.ok(store.setProjectPrivacyPolicy(project.id, 0, 'local-only'));
    resume();
    assert.equal((await pending).status, 409);
    const saved = await app.request(`/v1/projects/${project.id}/model-preference`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal((await saved.json() as { route: unknown }).route, null);
  } finally { resume(); app.dispose(); store.close(); }
});

test('restricting a project cancels an in-flight cloud chat and prevents fallback after cancellation', async () => {
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  let aborted = false;
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/models')) return Response.json({ data: [{ id: url.includes('gateway.example') ? 'cloud-model' : 'local-model' }] });
    calls.push(url);
    return await new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      assert.ok(signal);
      const abort = () => { aborted = true; reject(signal.reason); };
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      entered();
    });
  };
  const registry = new ModelRegistry([
    { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' },
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://gateway.example/v1', apiKey: 'test-fixture' }
  ], fetcher);
  const store = new Store(':memory:');
  const token = randomBytes(32).toString('hex');
  const app = createApi(store, token, registry);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const project = store.createProject('Cancel');
    const conversation = store.createConversation(project.id, 'Chat');
    setProjectModelPreference(store.db, project.id, { revision: 0, route: { providerId: 'cloud', model: 'cloud-model' } });
    const pending = app.request('/v1/chat', { method: 'POST', headers, body: JSON.stringify({ projectId: project.id,
      conversationId: conversation.id, privacy: 'cloud-assisted', messages: [{ role: 'user', content: 'Hello' }] }) });
    await started;
    const policy = await app.request(`/v1/projects/${project.id}/privacy`, { method: 'PUT', headers,
      body: JSON.stringify({ revision: 0, privacy: 'local-only' }) });
    assert.equal(policy.status, 200);
    assert.notEqual((await pending).status, 200);
    assert.equal(aborted, true);
    assert.ok(calls.every(url => url.startsWith('https://gateway.example/')));
  } finally { app.dispose(); store.close(); }
});
