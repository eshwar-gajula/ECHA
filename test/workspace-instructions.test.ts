import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { discoverWorkspaceInstructions } from '../src/workspace-instructions.js';
import { loadNativeWorkspaceAddon, type NativeWorkspaceDirectoryPage } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { registerWorkspaceInstructionsTool, ToolRegistry } from '../src/tools.js';
import { Store } from '../src/storage.js';

type Page = NativeWorkspaceDirectoryPage;
const signal = new AbortController().signal;
const file = (name: string, size = 10): Page['entries'][number] => ({ name, size, kind: 'file' });
const dir = (name: string): Page['entries'][number] => ({ name, size: 0, kind: 'directory' });
const page = (...entries: Page['entries']): Page => ({ entries, truncated: false });

test('applicable instructions are read root to leaf, hash bound, and exclude sibling guidance', async () => {
  const pages: Record<string, Page> = {
    '': page(file('AGENTS.md'), dir('src'), dir('other')),
    src: page(file('AGENTS.md'), dir('feature')),
    'src/feature': page(file('agents.md'), file('index.ts'))
  };
  const texts: Record<string, string> = { 'AGENTS.md': 'Root rules', 'src/AGENTS.md': 'Source rules',
    'src/feature/agents.md': 'Feature rules' };
  const visited: string[] = [];
  const result = await discoverWorkspaceInstructions('src/feature/index.ts', async path => {
    visited.push(path); return pages[path]!;
  }, async path => Buffer.from(texts[path]!), signal);
  assert.deepEqual(visited, ['', 'src', 'src/feature', '', 'src', 'src/feature']);
  assert.deepEqual(result.instructions.map(item => item.path), Object.keys(texts));
  assert.equal(result.order, 'root-to-leaf');
  for (const item of result.instructions) assert.equal(item.sha256, createHash('sha256').update(texts[item.path]!).digest('hex'));
});

test('new nested guidance and newly created ancestors invalidate a discovery', async () => {
  for (const scenario of ['guidance', 'ancestor', 'replacement', 'truncation'] as const) {
    const visits = new Map<string, number>();
    const list = async (path: string): Promise<Page> => {
      const visit = (visits.get(path) ?? 0) + 1; visits.set(path, visit);
      if (!path) {
        if (scenario === 'ancestor') return visit === 1 ? page() : page(dir('src'));
        return visit === 1 || scenario !== 'replacement' ? page(dir('src')) : page({ name: 'src', kind: 'reparse', size: 0 });
      }
      if (visit > 1 && scenario === 'truncation') return { ...page(), truncated: true };
      return visit > 1 && scenario === 'guidance' ? page(file('AGENTS.md')) : page();
    };
    await assert.rejects(discoverWorkspaceInstructions('src/file.ts', list, async () => Buffer.from('Rules'), signal), /WORKSPACE_INSTRUCTION_CHANGED/u);
  }
});

test('missing directories allow existing ancestor guidance and unsafe paths fail before access', async () => {
  let calls = 0;
  const list = async () => { calls++; return page(file('AGENTS.md')); };
  const read = async () => Buffer.from('Root rules');
  assert.equal((await discoverWorkspaceInstructions('new/file.ts', list, read, signal)).instructions.length, 1);
  for (const path of ['../outside', '/outside', 'src/../file', 'src\\file', 'C:/file', '.env', 'node_modules/x']) {
    const before = calls;
    await assert.rejects(discoverWorkspaceInstructions(path, list, read, signal), /INVALID_WORKSPACE_PATH/u);
    assert.equal(calls, before);
  }
});

test('reparse, incomplete, private, oversized and changed instructions fail closed', async () => {
  const read = async () => Buffer.from('Root rules');
  await assert.rejects(discoverWorkspaceInstructions('src/file.ts', async () => page({ name: 'src', kind: 'reparse', size: 0 }), read, signal), /DENIED/u);
  await assert.rejects(discoverWorkspaceInstructions('file.ts', async () => page({ name: 'AGENTS.md', kind: 'reparse', size: 0 }), read, signal), /DENIED/u);
  await assert.rejects(discoverWorkspaceInstructions('file.ts', async () => ({ ...page(), truncated: true }), read, signal), /LIMIT/u);
  await assert.rejects(discoverWorkspaceInstructions('file.ts', async () => page(file('AGENTS.md', 8193)), read, signal), /LIMIT/u);
  await assert.rejects(discoverWorkspaceInstructions('file.ts', async () => page(file('AGENTS.md')), async () => Buffer.from([0xff]), signal), /DENIED/u);
  await assert.rejects(discoverWorkspaceInstructions('file.ts', async () => page(file('AGENTS.md')), async () => Buffer.from(['password', '=', 'synthetic-fixture'].join('')), signal), /DENIED/u);
  let calls = 0;
  await assert.rejects(discoverWorkspaceInstructions('file.ts', async () => page(file('AGENTS.md')),
    async () => Buffer.from(++calls === 1 ? 'Root rules' : 'Changed rules'), signal), /CHANGED/u);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(discoverWorkspaceInstructions('file.ts', async () => page(), read, controller.signal));
});

test('native task tool reads real nested guidance under a scoped grant without persisting text', { skip: process.platform !== 'win32' }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-instructions-'));
  const store = new Store(':memory:');
  const addon = loadNativeWorkspaceAddon({ env: {} })!;
  try {
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'AGENTS.md'), 'Root guidance');
    writeFileSync(join(root, 'src', 'AGENTS.md'), 'Nested guidance');
    const identity = (await captureWorkspaceDirectoryIdentity(root))!;
    const capability = addon.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const project = store.createProject('Instructions');
      const task = store.createTask(project.id, 'Read instructions');
      store.transitionTask(project.id, task.id, task.revision, 'running');
      const registry = new ToolRegistry(store);
      registerWorkspaceInstructionsTool(registry, identity, { addon, capability });
      const grant = { projectId: project.id, scopes: ['workspace.read'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
      await assert.rejects(registry.invoke(project.id, task.id, 'workspace.instructions', { path: 'src/file.ts' }, 'denied', undefined, signal), /NOT_AUTHORIZED/u);
      const result = await registry.invoke(project.id, task.id, 'workspace.instructions', { path: 'src/file.ts' }, 'read', grant, signal) as {
        instructions: Array<{ path: string; text: string }> };
      assert.deepEqual(result.instructions.map(item => item.text), ['Root guidance', 'Nested guidance']);
      assert.equal(store.getToolEffect(task.id, 'read')?.result?.includes('Root guidance'), false);
    } finally { capability.close?.(); }
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
