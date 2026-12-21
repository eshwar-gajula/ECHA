import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';

const addon = loadNativeWorkspaceAddon();
test('native Harness previews a rename locally without changing files or exposing the tool to cloud', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-harness-rename-'));
  const store = new Store(':memory:');
  const source = 'export const amount = 1;\nexport const next = amount + 1;';
  writeFileSync(join(root, 'model.ts'), source);
  const requests: Array<{ body: { tools: Array<{ function: { name: string } }>; messages: Array<{ role: string; content: string }> } }> = [];
  const registry = new ModelRegistry([
    { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' },
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://cloud.example/v1', apiKey: randomUUID() }
  ], (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'fixture-model', capabilities: ['chat', 'tools'] }] });
    const body = JSON.parse(String(init?.body)) as typeof requests[number]['body'];
    requests.push({ body });
    const first = url.startsWith('http://127.0.0.1:11411/') && !body.messages.some(message => message.role === 'tool');
    const call = first ? { name: 'workspace_previewRename', arguments: JSON.stringify({ path: 'model.ts', line: 1, column: 14, newName: 'quantity' }) }
      : { name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'Inspected the rename preview.' }) };
    return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: call }] } }] });
  }) as typeof fetch);
  try {
    const project = store.createProject('Rename harness');
    const local = store.createTask(project.id, 'Preview a rename');
    const cloud = store.createTask(project.id, 'Summarize the task');
    const harness = new Harness(store, registry, root, undefined, undefined, addon);
    assert.equal((await harness.runNext(project.id, { privacy: 'local-only', taskId: local.id, workspaceRoot: root }, () => {}))?.state, 'verifying');
    assert.equal((await harness.runNext(project.id, { privacy: 'cloud-assisted', providerId: 'cloud', taskId: cloud.id, workspaceRoot: root }, () => {}))?.state, 'verifying');
    assert.ok(requests[0]!.body.tools.some(tool => tool.function.name === 'workspace_previewRename'));
    assert.ok(requests[1]!.body.messages.some(message => message.role === 'tool' && message.content.includes('quantity') && message.content.includes('originalSha256')));
    assert.ok(!requests[2]!.body.tools.some(tool => tool.function.name === 'workspace_previewRename'));
    assert.ok(!JSON.stringify(requests[2]!.body.messages).includes('quantity'));
    assert.equal(readFileSync(join(root, 'model.ts'), 'utf8'), source);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
