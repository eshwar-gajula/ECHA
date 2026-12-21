import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { analyzeWorkspaceRename, validRenameIdentifier } from '../src/workspace-rename-analysis.js';
import { previewWorkspaceRename, validWorkspaceRenamePreview } from '../src/workspace-rename-preview.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { registerWorkspaceRenameTool, ToolRegistry } from '../src/tools.js';
import { Store } from '../src/storage.js';
import { specialistAllowsTool } from '../src/specialists.js';

const files = {
  'model.ts': 'export const amount = 3;\nexport function total() { return amount; }',
  'use.ts': 'import { amount as value } from "./model.js";\nexport const result = value;\nfunction nested(amount: number) { return amount; }'
};
const input = { path: 'model.ts', line: 1, column: 14, newName: 'quantity' };

test('rename preview resolves imports, preserves aliases and shadowing, and binds exact edits to file hashes', () => {
  const preview = analyzeWorkspaceRename(files, input);
  const updated = { ...files };
  for (const edit of preview.edits) {
    const path = edit.path as keyof typeof files;
    const source = updated[path];
    assert.equal(edit.originalSha256, createHash('sha256').update(files[path]).digest('hex'));
    assert.equal(source.slice(edit.start, edit.start + edit.length), edit.oldText);
    updated[path] = source.slice(0, edit.start) + edit.newText + source.slice(edit.start + edit.length);
  }
  assert.equal(updated['model.ts'], 'export const quantity = 3;\nexport function total() { return quantity; }');
  assert.equal(updated['use.ts'], 'import { quantity as value } from "./model.js";\nexport const result = value;\nfunction nested(amount: number) { return amount; }');
  assert.equal(preview.diagnostics.introducedErrors, 0);
  assert.throws(() => analyzeWorkspaceRename(files, { ...input, newName: 'result' }), /RENAME_COLLISION/u);
  assert.throws(() => analyzeWorkspaceRename(files, { ...input, column: 1 }), /TARGET_NOT_FOUND/u);
});

test('rename preview reports newly introduced compiler errors while accounting for existing errors', () => {
  const source = 'export function f(value: number) { return value; }\nconst broken: number = "wrong";';
  const result = analyzeWorkspaceRename({ 'a.ts': source }, { path: 'a.ts', line: 1, column: 19, newName: 'eval' });
  assert.equal(result.diagnostics.baselineErrors, 1);
  assert.equal(result.diagnostics.introducedErrors, 1);
  assert.equal(result.diagnostics.resultingErrors, 2);
});

test('rename validation rejects reserved or malformed identifiers and restricts specialists', () => {
  for (const name of ['class', 'await', 'a b', '1thing', '../x', '']) assert.equal(validRenameIdentifier(name), false);
  assert.equal(validRenameIdentifier('$value_2'), true);
  assert.equal(validWorkspaceRenamePreview({ ...input, extra: true }), false);
  assert.equal(validWorkspaceRenamePreview({ ...input, path: 'private/model.ts' }), false);
  assert.equal(specialistAllowsTool('engineering', 'workspace_previewRename'), true);
  assert.equal(specialistAllowsTool('review', 'workspace_previewRename'), false);
});

const addon = loadNativeWorkspaceAddon();
test('native rename preview requires a grant and never writes source files', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-rename-'));
  const store = new Store(':memory:');
  const signal = new AbortController().signal;
  try {
    for (const [path, text] of Object.entries(files)) writeFileSync(join(root, path), text);
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const registry = new ToolRegistry(store);
      registerWorkspaceRenameTool(registry, identity, { addon: addon!, capability });
      const project = store.createProject('Rename');
      const task = store.createTask(project.id, 'Preview rename');
      store.transitionTask(project.id, task.id, task.revision, 'running');
      const grant = { projectId: project.id, scopes: ['workspace.read'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
      await assert.rejects(registry.invoke(project.id, task.id, 'workspace.previewRename', input, 'denied', undefined, signal), /NOT_AUTHORIZED/u);
      const result = await registry.invoke(project.id, task.id, 'workspace.previewRename', input, 'preview', grant, signal) as Awaited<ReturnType<typeof previewWorkspaceRename>>;
      assert.ok(result.edits.length >= 3);
      assert.match(result.sourceFingerprint, /^[a-f0-9]{64}$/u);
      for (const [path, text] of Object.entries(files)) assert.equal(readFileSync(join(root, path), 'utf8'), text);
      assert.equal(store.getToolEffect(task.id, 'preview')?.result?.includes('quantity'), false);
      const abort = new AbortController(); abort.abort(new Error('cancelled'));
      await assert.rejects(previewWorkspaceRename(identity, capability, addon!, input, abort.signal), /cancelled/u);
    } finally { capability.close?.(); }
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
