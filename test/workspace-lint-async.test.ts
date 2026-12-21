import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { lintWorkspaceSources } from '../src/workspace-validation.js';

const addon = loadNativeWorkspaceAddon();
test('workspace lint identifies unawaited async forEach callbacks and Promise executors', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-lint-async-'));
  try {
    writeFileSync(join(root, 'work.ts'), [
      'items.forEach(async item => { await save(item); });',
      'items["forEach"](async function (item) { await save(item); });',
      'const p = new Promise(async resolve => { await save(1); resolve(1); });',
      'items.forEach(item => save(item));',
      'const valid = new Promise(resolve => { void save(1).then(resolve); });',
      'await Promise.all(items.map(async item => save(item)));',
    ].join('\n'));
    const identity = await captureWorkspaceDirectoryIdentity(root);
    assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const result = await lintWorkspaceSources(identity, capability, addon!, new AbortController().signal);
      assert.equal(result.truncated, false);
      assert.deepEqual(result.diagnostics.map(d => [d.path, d.line, d.code, d.severity]), [
        ['work.ts', 1, 90005, 'warning'], ['work.ts', 2, 90005, 'warning'], ['work.ts', 3, 90006, 'error']
      ]);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
