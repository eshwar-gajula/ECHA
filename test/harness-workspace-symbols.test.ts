import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';

const addon = loadNativeWorkspaceAddon();

test('native Harness exposes symbol search only to local tasks and returns real workspace locations', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-harness-symbols-'));
  const store = new Store(':memory:');
  writeFileSync(join(root, 'calculator.ts'), 'export function calculateTotal() { return 1; }\n');
  const requests: Array<{ url: string; body: { tools: Array<{ function: { name: string } }>; messages: Array<{ role: string; content: string }> } }> = [];
  const registry = new ModelRegistry([
    { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' },
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://cloud.example/v1', apiKey: randomUUID() }
  ], (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'fixture-model', capabilities: ['chat', 'tools'] }] });
    const body = JSON.parse(String(init?.body)) as typeof requests[number]['body'];
    requests.push({ url, body });
    const localFirst = url.startsWith('http://127.0.0.1:11411/') && !body.messages.some(message => message.role === 'tool');
    const call = localFirst
      ? { name: 'workspace_searchSymbols', arguments: JSON.stringify({ query: 'calculateTotal' }) }
      : { name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'Inspected the available workspace context.' }) };
    return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: call }] } }] });
  }) as typeof fetch);
  try {
    const project = store.createProject('Symbol harness');
    const local = store.createTask(project.id, 'Find calculateTotal in the workspace');
    const cloud = store.createTask(project.id, 'Summarize the task');
    const harness = new Harness(store, registry, root, undefined, undefined, addon);
    assert.equal((await harness.runNext(project.id, { privacy: 'local-only', taskId: local.id, workspaceRoot: root }, () => {}))?.state, 'verifying');
    assert.equal((await harness.runNext(project.id, { privacy: 'cloud-assisted', providerId: 'cloud', taskId: cloud.id, workspaceRoot: root }, () => {}))?.state, 'verifying');
    assert.ok(requests[0]!.body.tools.some(tool => tool.function.name === 'workspace_searchSymbols'));
    assert.ok(requests[1]!.body.messages.some(message => message.role === 'tool' && message.content.includes('calculateTotal') && message.content.includes('calculator.ts')));
    assert.ok(!requests[2]!.body.tools.some(tool => tool.function.name === 'workspace_searchSymbols'));
    assert.ok(!JSON.stringify(requests[2]!.body.messages).includes('calculateTotal'));
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
