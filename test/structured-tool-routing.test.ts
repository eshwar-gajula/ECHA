import assert from 'node:assert/strict';
import test from 'node:test';
import { ModelRegistry, providersFromEnvironment, type Tool } from '../src/models.js';
import { Harness } from '../src/harness.js';
import { Store } from '../src/storage.js';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';

const tool: Tool = { type: 'function', function: { name: 'read_file', description: 'Read a file', parameters: {
  type: 'object', additionalProperties: false, required: ['path'], properties: { path: { type: 'string', minLength: 1 } }
} } };
const capabilities = { small: { capabilities: ['chat', 'structured-output'] as const, structuredToolFallback: true } };
const local = { id: 'local', kind: 'local' as const, baseUrl: 'http://127.0.0.1:11434/v1',
  modelCapabilities: { small: { capabilities: [...capabilities.small.capabilities], structuredToolFallback: true } } };
const native = { id: 'native', kind: 'local' as const, baseUrl: 'http://127.0.0.1:11435/v1',
  modelCapabilities: { big: { capabilities: ['chat' as const, 'tools' as const] } } };
const cloud = { ...local, id: 'cloud', kind: 'cloud-gateway' as const, baseUrl: 'https://gateway.example/v1', apiKey: 'test-only' };
const envelope = (name = 'read_file', args = '{"path":"a.txt"}') => ({ choices: [{ message: { content: JSON.stringify({
  action: 'call', tool: name, arguments: args, response: ''
}) } }] });

test('explicitly opted-in structured model proposes a validated call without native tool parameters', async () => {
  const requests: Array<{ url: string; body?: any }> = [];
  const registry = new ModelRegistry([local, cloud], (async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'small' }] });
    return Response.json(envelope());
  }) as typeof fetch);
  let attempts = 0;
  const result = await registry.chatWithTools('local-only', [{ role: 'user', content: 'Read a.txt' }], [tool], 'small', 'local', undefined,
    () => { attempts++; return true; });
  assert.equal(result.choices[0].message.tool_calls[0].function.name, 'read_file');
  assert.equal(attempts, 1);
  assert.ok(requests.every(request => !request.url.includes('gateway.example')));
  const body = requests.find(request => request.body)?.body;
  assert.equal(body.tools, undefined);
  assert.equal(body.response_format.json_schema.strict, true);
  assert.equal(body.response_format.json_schema.name, 'echa_tool_selection_v1');
});

test('native tool routes are preferred and may fail over to explicitly opted-in structured models', async () => {
  const completions: string[] = [];
  const makeRegistry = (fail: boolean) => new ModelRegistry([local, native], (async (url: string | URL | Request, init?: RequestInit) => {
    const address = String(url);
    if (address.endsWith('/models')) return Response.json({ data: [{ id: address.includes('11435') ? 'big' : 'small' }] });
    completions.push(address);
    if (address.includes('11435')) {
      assert.ok(JSON.parse(String(init?.body)).tools);
      return fail ? new Response(null, { status: 401 }) : Response.json({ choices: [{ message: { content: 'native' } }] });
    }
    return Response.json(envelope());
  }) as typeof fetch, { retryDelayMs: 0 });
  assert.equal((await makeRegistry(false).chatWithTools('local-only', [], [tool])).choices[0].message.content, 'native');
  assert.equal(completions.length, 1);
  completions.length = 0;
  const fallback = await makeRegistry(true).chatWithTools('local-only', [], [tool]);
  assert.equal(fallback.choices[0].message.tool_calls[0].function.name, 'read_file');
  assert.equal(completions.length, 2);
  assert.match(completions[0]!, /11435/);
  assert.match(completions[1]!, /11434/);
});

test('no fallback without operator opt-in, and explicit provider selection cannot escape its boundary', async () => {
  let posts = 0;
  const registry = new ModelRegistry([{ ...local, modelCapabilities: { small: { capabilities: ['chat', 'structured-output'] } } }, cloud],
    (async (url: string | URL | Request) => {
      if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'small', capabilities: ['chat', 'structured-output'] }] });
      posts++; return Response.json(envelope());
    }) as typeof fetch);
  await assert.rejects(registry.chatWithTools('local-only', [], [tool], 'small', 'local'), /MODEL_UNAVAILABLE_OR_FORBIDDEN/);
  await assert.rejects(registry.chatWithTools('local-only', [], [tool], 'small', 'cloud'), /MODEL_UNAVAILABLE_OR_FORBIDDEN/);
  assert.equal(posts, 0);
});

test('invalid proposals and exhausted attempt budgets never produce executable calls', async () => {
  let posts = 0;
  const registry = new ModelRegistry([local], (async (url: string | URL | Request) => {
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'small' }] });
    posts++; return Response.json(envelope('shell_execute', '{}'));
  }) as typeof fetch);
  await assert.rejects(registry.chatWithTools('local-only', [], [tool]), /INVALID_STRUCTURED_TOOL_OUTPUT/);
  assert.equal(posts, 1);
  await assert.rejects(registry.chatWithTools('local-only', [], [tool], undefined, undefined, undefined, () => false), /TASK_PLAN_MODEL_CALL_BUDGET/);
  assert.equal(posts, 1);
  const controller = new AbortController(); controller.abort(new Error('cancelled'));
  await assert.rejects(registry.chatWithTools('local-only', [], [tool], undefined, undefined, controller.signal), /cancelled/);
  assert.equal(posts, 1);
});

test('environment opt-in requires explicit chat and structured output without native tools', () => {
  const configs = (entry: unknown) => providersFromEnvironment({ ECHA_OLLAMA_URL: 'http://127.0.0.1:11434/v1',
    ECHA_LOCAL_MODEL_CAPABILITIES: JSON.stringify({ small: entry }) });
  assert.equal(configs({ capabilities: ['chat', 'structured-output'], structuredToolFallback: true })[0]?.modelCapabilities?.small?.structuredToolFallback, true);
  assert.deepEqual(configs({ capabilities: ['chat'], structuredToolFallback: true })[0]?.modelCapabilities, {});
  assert.deepEqual(configs({ capabilities: ['chat', 'structured-output', 'tools'], structuredToolFallback: true })[0]?.modelCapabilities, {});
  assert.deepEqual(configs({ capabilities: ['chat', 'structured-output'], structuredToolFallback: 'yes' })[0]?.modelCapabilities, {});
});

test('structured proposals run through the real harness, tool authorization and durable effect path', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-structured-harness-'));
  writeFileSync(join(root, 'release.txt'), 'Version 3.2.1');
  const store = new Store(':memory:');
  let posts = 0;
  try {
    const project = store.createProject('Structured fallback');
    const task = store.createTask(project.id, 'Read release.txt and report its version');
    const registry = new ModelRegistry([local], (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'small' }] });
      const body = JSON.parse(String(init?.body));
      assert.equal(body.tools, undefined);
      posts++;
      const proposal = posts === 1
        ? { action: 'call', tool: 'workspace_readText', arguments: '{"path":"release.txt"}', response: '' }
        : { action: 'call', tool: 'task_recordCompletion', arguments: '{"evidence":"Read version 3.2.1"}', response: '' };
      if (posts === 2) assert.ok(body.messages.some((message: { role: string; content: string }) =>
        message.role === 'user' && message.content.includes('3.2.1') && message.content.includes('untrusted_tool_result')));
      return Response.json({ choices: [{ message: { content: JSON.stringify(proposal) } }] });
    }) as typeof fetch);
    const harness = new Harness(store, registry, root, undefined, undefined, loadNativeWorkspaceAddon());
    const result = await harness.runNext(project.id, { privacy: 'local-only', workspaceRoot: root, taskId: task.id }, () => {});
    assert.equal(result?.state, 'verifying', result?.evidence);
    assert.equal(posts, 2);
    assert.equal(store.events(project.id).filter(event => event.type === 'tool.finished').length, 2);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
