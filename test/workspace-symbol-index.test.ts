import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseWorkspaceSymbols } from '../src/workspace-symbol-parser.js';
import { searchWorkspaceSymbols, validWorkspaceSymbolSearch } from '../src/workspace-symbol-index.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { registerWorkspaceSymbolTool, ToolRegistry } from '../src/tools.js';
import { Store } from '../src/storage.js';
import { specialistAllowsTool } from '../src/specialists.js';

test('symbol parser indexes declarations with source locations without returning source bodies', () => {
  const result = parseWorkspaceSymbols('src/example.ts', [
    'export interface Shape { area(): number; size: number }',
    'export type Id = string; export enum Color { Red }',
    'export class Box { value = 1; read() { return this.value; } }',
    'export function createBox() { const box = new Box(); return box; }',
  ].join('\n'));
  assert.deepEqual(result.symbols.map(s => [s.name, s.kind, s.line]), [
    ['Shape', 'interface', 1], ['area', 'method', 1], ['size', 'property', 1], ['Id', 'type', 2], ['Color', 'enum', 2],
    ['Box', 'class', 3], ['value', 'property', 3], ['read', 'method', 3], ['createBox', 'function', 4], ['box', 'variable', 4]
  ]);
  assert.equal(result.truncated, false);
  assert.equal(parseWorkspaceSymbols('many.ts', Array.from({ length: 300 }, (_, i) => `const v${i} = 1;`).join('\n')).truncated, true);
  assert.throws(() => parseWorkspaceSymbols('bad.ts', '\0'), /INVALID_SYMBOL_SOURCE/u);
});

test('symbol search validates strict input and respects specialist workspace permissions', () => {
  assert.equal(validWorkspaceSymbolSearch({ query: 'Box', limit: 100 }), true);
  for (const input of [{ query: '' }, { query: 'x\n' }, { query: 'x', limit: 0 }, { query: 'x', path: '../' }, { query: 'x', limit: 101 }]) {
    assert.equal(validWorkspaceSymbolSearch(input), false);
  }
  assert.equal(specialistAllowsTool('engineering', 'workspace_searchSymbols'), true);
  assert.equal(specialistAllowsTool('voice', 'workspace_searchSymbols'), false);
});

const addon = loadNativeWorkspaceAddon();
test('native symbol search honors grants, updates changed files, and excludes private sources', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-symbol-search-'));
  const store = new Store(':memory:');
  const signal = new AbortController().signal;
  try {
    mkdirSync(join(root, 'private'));
    writeFileSync(join(root, 'private', 'hidden.ts'), 'export const HiddenBox = 1;');
    writeFileSync(join(root, 'box.ts'), 'export class Box { read() { return 1; } }');
    writeFileSync(join(root, 'other.js'), 'export function makeBox() { return 1; }');
    writeFileSync(join(root, 'view.jsx'), 'export function BoxView() { return <div />; }');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const registry = new ToolRegistry(store);
      registerWorkspaceSymbolTool(registry, identity, { addon: addon!, capability });
      const project = store.createProject('Symbol search');
      const task = store.createTask(project.id, 'Find Box');
      store.transitionTask(project.id, task.id, task.revision, 'running');
      const grant = { projectId: project.id, scopes: ['workspace.read'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
      await assert.rejects(registry.invoke(project.id, task.id, 'workspace.searchSymbols', { query: 'Box' }, 'denied', undefined, signal), /NOT_AUTHORIZED/u);
      const found = await registry.invoke(project.id, task.id, 'workspace.searchSymbols', { query: 'Box' }, 'search', grant, signal) as Awaited<ReturnType<typeof searchWorkspaceSymbols>>;
      assert.deepEqual(found.matches.map(s => [s.path, s.name]), [['box.ts', 'Box'], ['other.js', 'makeBox'], ['view.jsx', 'BoxView']]);
      assert.match(found.sourceFingerprint, /^[a-f0-9]{64}$/u);
      assert.equal(store.getToolEffect(task.id, 'search')?.result?.includes('makeBox'), false);
      writeFileSync(join(root, 'box.ts'), 'export class Crate {}');
      const changed = await searchWorkspaceSymbols(identity, capability, addon!, { query: 'Box', limit: 1 }, signal);
      assert.notEqual(changed.sourceFingerprint, found.sourceFingerprint);
      assert.deepEqual(changed.matches.map(s => s.name), ['makeBox']);
      const aborted = new AbortController(); aborted.abort(new Error('cancelled'));
      await assert.rejects(searchWorkspaceSymbols(identity, capability, addon!, { query: 'Box' }, aborted.signal), /cancelled/u);
    } finally { capability.close?.(); }
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
