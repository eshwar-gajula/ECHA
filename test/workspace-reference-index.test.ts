import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { analyzeWorkspaceReferences } from '../src/workspace-reference-analysis.js';
import { searchWorkspaceReferences, validWorkspaceReferenceSearch } from '../src/workspace-reference-index.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { registerWorkspaceReferenceTool, ToolRegistry } from '../src/tools.js';
import { Store } from '../src/storage.js';
import { specialistAllowsTool } from '../src/specialists.js';

const files = {
  'model.ts': 'export const amount = 3;\nexport function total() { return amount; }',
  'use.ts': 'import { amount as value } from "./model.js";\nexport const result = value;\nfunction nested(value: number) { return value; }',
  'unrelated.ts': 'const amount = 10; export const other = amount;'
};

test('references resolve imported aliases and exclude unrelated and shadowed names', () => {
  const result = analyzeWorkspaceReferences(files, { path: 'model.ts', line: 1, column: 14 });
  assert.deepEqual(result.references, [
    { path: 'model.ts', line: 1, column: 14, declaration: true },
    { path: 'model.ts', line: 2, column: 34, declaration: false },
    { path: 'use.ts', line: 1, column: 10, declaration: false },
    { path: 'use.ts', line: 1, column: 20, declaration: false },
    { path: 'use.ts', line: 2, column: 23, declaration: false }
  ]);
  assert.equal(result.truncated, false);
  const alias = analyzeWorkspaceReferences(files, { path: 'use.ts', line: 2, column: 23, limit: 1 });
  assert.equal(alias.references.length, 1); assert.equal(alias.truncated, true);
  assert.throws(() => analyzeWorkspaceReferences(files, { path: 'use.ts', line: 1, column: 1 }), /TARGET_NOT_FOUND/u);
});

test('reference search validates paths and locations and specialist permissions', () => {
  assert.equal(validWorkspaceReferenceSearch({ path: 'model.ts', line: 1, column: 14 }), true);
  for (const input of [{ path: '../model.ts', line: 1, column: 1 }, { path: 'private/a.ts', line: 1, column: 1 },
    { path: 'model.ts', line: 0, column: 1 }, { path: 'model.ts', line: 1, column: 0 },
    { path: 'model.ts', line: 1, column: 1, limit: 101 }, { path: 'model.ts', line: 1, column: 1, extra: true }]) {
    assert.equal(validWorkspaceReferenceSearch(input), false);
  }
  assert.equal(specialistAllowsTool('engineering', 'workspace_findReferences'), true);
  assert.equal(specialistAllowsTool('voice', 'workspace_findReferences'), false);
});

const addon = loadNativeWorkspaceAddon();
test('native reference tool enforces grant, privacy, cancellation and fresh source locations', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-references-'));
  const store = new Store(':memory:');
  const signal = new AbortController().signal;
  try {
    for (const [path, text] of Object.entries(files)) writeFileSync(join(root, path), text);
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const registry = new ToolRegistry(store);
      registerWorkspaceReferenceTool(registry, identity, { addon: addon!, capability });
      const project = store.createProject('References');
      const task = store.createTask(project.id, 'Find references');
      store.transitionTask(project.id, task.id, task.revision, 'running');
      const grant = { projectId: project.id, scopes: ['workspace.read'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
      const input = { path: 'model.ts', line: 1, column: 14 };
      await assert.rejects(registry.invoke(project.id, task.id, 'workspace.findReferences', input, 'denied', undefined, signal), /NOT_AUTHORIZED/u);
      const result = await registry.invoke(project.id, task.id, 'workspace.findReferences', input, 'refs', grant, signal) as Awaited<ReturnType<typeof searchWorkspaceReferences>>;
      assert.equal(result.references.length, 5);
      assert.match(result.sourceFingerprint, /^[a-f0-9]{64}$/u);
      assert.equal(store.getToolEffect(task.id, 'refs')?.result?.includes('model.ts'), false);
      writeFileSync(join(root, 'use.ts'), 'export const different = 1;');
      const changed = await searchWorkspaceReferences(identity, capability, addon!, input, signal);
      assert.notEqual(changed.sourceFingerprint, result.sourceFingerprint);
      assert.equal(changed.references.length, 2);
      const abort = new AbortController(); abort.abort(new Error('cancelled'));
      await assert.rejects(searchWorkspaceReferences(identity, capability, addon!, input, abort.signal), /cancelled/u);
    } finally { capability.close?.(); }
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
