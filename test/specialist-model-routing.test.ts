import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Harness } from '../src/harness.js';
import { ModelRegistry, specialistModelRoutesFromEnvironment, type ProviderConfig, type SpecialistModelRoute } from '../src/models.js';
import { specialistRoleSchema, SPECIALIST_ROLE_VALUES } from '../src/specialists.js';
import { Store } from '../src/storage.js';

const tool = { type: 'function' as const, function: { name: 'task_recordCompletion', parameters: { type: 'object' } } };

function modelCatalog(id: string, capabilities: string[] = ['chat', 'tools']) {
  return Response.json({ data: [{ id, capabilities }] });
}

function completion() {
  return Response.json({ choices: [{ message: { content: 'done' } }] });
}

test('specialist route configuration stays aligned with the supported role schema and rejects unsafe values', () => {
  assert.deepEqual(SPECIALIST_ROLE_VALUES, specialistRoleSchema.anyOf.map(role => role.const));
  assert.deepEqual(specialistModelRoutesFromEnvironment(undefined), {});
  assert.deepEqual(specialistModelRoutesFromEnvironment(JSON.stringify({
    research: { providerId: 'local-research', model: 'qwen-research' },
    coding: { model: 'coder' }
  })), {
    research: { providerId: 'local-research', model: 'qwen-research' },
    coding: { model: 'coder' }
  } satisfies Partial<Record<'research' | 'coding', SpecialistModelRoute>>);
  for (const invalid of [
    '{',
    JSON.stringify({ unknown: { model: 'coder' } }),
    JSON.stringify({ research: { providerId: 'local', model: 'coder', apiKey: 'never-accepted' } }),
    JSON.stringify({ research: { model: '   ' } }),
    JSON.stringify({ research: { providerId: 'local\nAuthorization: bearer secret' } })
  ]) assert.throws(() => specialistModelRoutesFromEnvironment(invalid), /INVALID_SPECIALIST_MODEL_ROUTES/);
});

test('Harness selects the configured specialist model for the plan role', async () => {
  const calls: Array<{ url: string; model?: string }> = [];
  const providers: ProviderConfig[] = [
    { id: 'general-local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' },
    { id: 'research-local', kind: 'local', baseUrl: 'http://127.0.0.1:11412/v1' }
  ];
  const registry = new ModelRegistry(providers, (async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (url.pathname.endsWith('/models')) return modelCatalog(url.port === '11412' ? 'research-v2' : 'general-v1');
    const payload = await request.json() as { model?: string };
    calls.push({ url: request.url, model: payload.model });
    return Response.json({ choices: [{ message: { tool_calls: [{ id: 'completion', type: 'function', function: {
      name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'The research task reported completion for independent review.' })
    } }] } }] });
  }) as typeof fetch, { specialistModelRoutes: {
    research: { providerId: 'research-local', model: 'research-v2' }
  } });
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Specialist routing');
    const task = store.createTask(project.id, 'Research a bounded question.');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [{ id: 'research', objective: 'Research the given topic.',
      acceptance: 'Return source-backed observations for review.', specialist: 'research', dependsOn: [] }] });
    const harness = new Harness(store, registry);
    const result = await harness.runNext(project.id, { privacy: 'local-only' }, () => {});
    assert.equal(result?.id, task.id);
    assert.equal(result?.state, 'verifying', 'specialist completion still requires independent task verification');
    assert.deepEqual(calls, [{ url: 'http://127.0.0.1:11412/v1/chat/completions', model: 'research-v2' }]);
  } finally { store.close(); }
});

test('unavailable or incapable role preferences fall back to an eligible model without crossing local-only privacy', async () => {
  const calls: string[] = [];
  const registry = new ModelRegistry([
    { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' },
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://gateway.example/v1', apiKey: 'test-only-key' }
  ], (async (input: string | URL | Request) => {
    const request = input instanceof Request ? input : new Request(input);
    const url = new URL(request.url);
    calls.push(request.url);
    if (url.pathname.endsWith('/models')) return modelCatalog('local-tools');
    return completion();
  }) as typeof fetch, { specialistModelRoutes: {
    research: { providerId: 'cloud', model: 'cloud-research' }
  } });

  const result = await registry.chatWithTools('local-only', [{ role: 'user', content: 'private work' }], [tool],
    undefined, undefined, undefined, undefined, 'research') as { choices: Array<{ message: { content: string } }> };
  assert.equal(result.choices[0]?.message.content, 'done');
  assert.deepEqual(calls, ['http://127.0.0.1:11411/v1/models', 'http://127.0.0.1:11411/v1/chat/completions']);
});

test('declared tool capability filters a preferred model and explicit user model selection overrides role preference', async () => {
  const calls: Array<{ url: string; model?: string }> = [];
  const registry = new ModelRegistry([
    { id: 'preferred', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' },
    { id: 'fallback', kind: 'local', baseUrl: 'http://127.0.0.1:11412/v1' }
  ], (async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (url.pathname.endsWith('/models')) return url.port === '11411'
      ? modelCatalog('chat-only', ['chat'])
      : Response.json({ data: [{ id: 'tool-model', capabilities: ['chat', 'tools'] }, { id: 'general-model', capabilities: ['chat', 'tools'] }] });
    const body = await request.json() as { model?: string };
    calls.push({ url: request.url, model: body.model });
    return completion();
  }) as typeof fetch, { specialistModelRoutes: { coding: { providerId: 'preferred', model: 'chat-only' } } });

  await registry.chatWithTools('local-only', [{ role: 'user', content: 'complete' }], [tool],
    undefined, undefined, undefined, undefined, 'coding');
  assert.deepEqual(calls[0], { url: 'http://127.0.0.1:11412/v1/chat/completions', model: 'tool-model' },
    'The declared lack of tool calling prevents the preferred model from being selected.');

  calls.length = 0;
  await registry.chatWithTools('local-only', [{ role: 'user', content: 'complete' }], [tool],
    'general-model', undefined, undefined, undefined, 'coding');
  assert.deepEqual(calls, [{ url: 'http://127.0.0.1:11412/v1/chat/completions', model: 'general-model' }],
    'An explicit user-selected model and provider take priority over the role preference.');
});
