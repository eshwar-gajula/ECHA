import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';

const addon = loadNativeWorkspaceAddon();
test('native Harness turns a fresh rename preview into a pending proposal without writing', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-harness-rename-proposal-'));
  const store = new Store(':memory:');
  const source = 'export const amount = 1;\nexport const next = amount + 1;';
  writeFileSync(join(root, 'model.ts'), source);
  const requests: Array<{ tools: Array<{ function: { name: string } }>; messages: Array<{ role: string; content: string }> }> = [];
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture-model', capabilities: ['chat', 'tools'] }] });
      const body = JSON.parse(String(init?.body)) as typeof requests[number]; requests.push(body);
      const results = body.messages.filter(message => message.role === 'tool').map(message => JSON.parse(message.content) as { tool: string; result: { sourceFingerprint: string; edits: Array<{ originalSha256: string }> } });
      const preview = results.find(result => result.tool === 'workspace.previewRename')?.result;
      const call = !preview ? { name: 'workspace_previewRename', arguments: JSON.stringify({ path: 'model.ts', line: 1, column: 14, newName: 'quantity' }) }
        : !results.some(result => result.tool === 'workspace.proposePatch') ? { name: 'workspace_proposeRenameFile', arguments: JSON.stringify({
          path: 'model.ts', symbolPath: 'model.ts', line: 1, column: 14, newName: 'quantity', expectedSha256: preview.edits[0]!.originalSha256, sourceFingerprint: preview.sourceFingerprint
        }) } : { name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'Saved the rename for review.' }) };
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: call }] } }] });
    }) as typeof fetch);
  try {
    const project = store.createProject('Rename proposal harness');
    const task = store.createTask(project.id, 'Rename amount to quantity');
    const harness = new Harness(store, registry, root, undefined, undefined, addon);
    const result = await harness.runNext(project.id, { privacy: 'local-only', taskId: task.id, workspaceRoot: root }, () => {});
    assert.equal(result?.state, 'verifying');
    assert.ok(requests[0]!.tools.some(tool => tool.function.name === 'workspace_proposeRenameFile'));
    const event = store.events(project.id).find(item => item.type === 'patch.proposed'); assert.ok(event);
    const proposal = store.getPatchProposal(project.id, (event.payload as { id: string }).id); assert.ok(proposal);
    assert.equal(proposal.state, 'pending');
    assert.equal(proposal.originalSha256, createHash('sha256').update(source).digest('hex'));
    assert.equal(proposal.newContent, 'export const quantity = 1;\nexport const next = quantity + 1;');
    assert.equal(readFileSync(join(root, 'model.ts'), 'utf8'), source);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
