import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

test('native Ollama context budgeting supports the actual scoped Harness tool catalog', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-ollama-context-'));
  writeFileSync(join(root, 'README.md'), 'Project uses SQLite.');
  const store = new Store(':memory:');
  let turns = 0;
  const fetcher: typeof fetch = async (input, init) => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'test', capabilities: ['chat', 'tools'] }] });
    if (String(input).endsWith('/api/show')) return Response.json({ capabilities: ['completion', 'tools'] });
    assert.match(String(input), /\/api\/chat$/u);
    const payload = JSON.parse(String(init?.body)) as { tools: Array<{ function: { name: string } }> };
    assert.ok(payload.tools.some(tool => tool.function.name === 'workspace_readText'));
    turns++;
    const name = turns === 1 ? 'workspace_readText' : 'task_recordCompletion';
    const args = turns === 1 ? { path: 'README.md' } : { evidence: 'README states the project uses SQLite.' };
    return Response.json({ done: true, message: { role: 'assistant', content: '', tool_calls: [{ function: { name, arguments: args } }] } });
  };
  try {
    const project = store.createProject('Native context');
    const task = store.createTask(project.id, 'Read README and report the database.');
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1',
      ollamaOptions: { contextTokens: 16384, maxOutputTokens: 1024, keepAliveSeconds: 60, cpuFallback: false } }], fetcher);
    const result = await new Harness(store, registry, root).runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root, taskId: task.id }, () => {});
    assert.equal(turns, 2, JSON.stringify({ state: result?.state, events: store.events(project.id).map(event => ({ type: event.type, payload: event.payload })) }));
    assert.equal(result?.state, 'verifying');
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
