import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { applyWorkspaceExactEdits } from '../src/workspace-exact-edits.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { Store } from '../src/storage.js';

test('exact edits resolve against the original, preserve bytes and reject overlaps and ambiguity', () => {
  assert.equal(applyWorkspaceExactEdits('\uFEFFa=1\r\nb=2\r\n', [
    { oldText: 'a=1', newText: 'a=2' }, { oldText: 'b=2', newText: 'b=3' }
  ]), '\uFEFFa=2\r\nb=3\r\n');
  assert.equal(applyWorkspaceExactEdits('abc def', [
    { oldText: 'abc', newText: 'def' }, { oldText: 'def', newText: 'xyz' }
  ]), 'def xyz');
  assert.throws(() => applyWorkspaceExactEdits('aaa', [{ oldText: 'aa', newText: 'b' }]), /PATCH_MATCH_NOT_UNIQUE/u);
  assert.throws(() => applyWorkspaceExactEdits('abc', [{ oldText: 'abc', newText: 'x' }, { oldText: 'bc', newText: 'y' }]), /PATCH_EDITS_OVERLAP/u);
  for (const edits of [[], Array(17).fill({ oldText: 'a', newText: 'b' }), [{ oldText: 'a', newText: 'a' }],
    [{ oldText: 'a', newText: '\0' }], [{ oldText: 'a', newText: 'x'.repeat(65536) }], [{ oldText: 'a', newText: 'b', extra: 1 }]]) {
    assert.throws(() => applyWorkspaceExactEdits('abc', edits), /INVALID_PATCH_PROPOSAL/u);
  }
});

const addon = loadNativeWorkspaceAddon();
test('native agent saves a multi-edit proposal without modifying the workspace', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-multi-edit-')), store = new Store(':memory:');
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  const original = 'export const a = 1;\nexport const b = 2;\n';
  writeFileSync(join(root, 'app.ts'), original);
  let turn = 0;
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
      const request = input instanceof Request ? input : new Request(input, init);
      const body = await request.json() as { messages: Array<{ content: string }> };
      const step = turn++;
      if (step === 1) assert.ok(body.messages.some(message => message.content.includes('PATCH_MATCH_NOT_UNIQUE')));
      const name = step < 2 ? 'workspace_proposeEdit' : 'task_recordCompletion';
      const args = step < 2 ? { path: 'app.ts', expectedSha256: createHash('sha256').update(original).digest('hex'),
        edits: step === 0 ? [{ oldText: 'const', newText: 'let' }] :
          [{ oldText: 'a = 1', newText: 'a = 3' }, { oldText: 'b = 2', newText: 'b = 4' }] } :
        { evidence: 'Saved the two exact replacements.' };
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });
    }) as typeof fetch);
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    const project = store.createProject('Multi edit'), task = store.createTask(project.id, 'Change both values');
    const result = await new Harness(store, registry, root, undefined, undefined, addon!).runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root, taskId: task.id }, () => {});
    assert.equal(result?.state, 'verifying', result?.evidence);
    const rows = store.db.prepare('SELECT new_content AS content FROM patch_proposals WHERE task_id=?').all(task.id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.content, 'export const a = 3;\nexport const b = 4;\n');
    assert.equal(readFileSync(join(root, 'app.ts'), 'utf8'), original);
  } finally {
    registry.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
