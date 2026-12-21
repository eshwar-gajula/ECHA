import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { verifyStableWorkspaceEvidence } from '../src/workspace-evidence-verification.js';
import { captureWorkspaceSnapshot, type WorkspaceSnapshot } from '../src/workspace-snapshot.js';

const signal = new AbortController().signal;
const snapshot = (fingerprint: string, files: Record<string, string>, truncated = false): WorkspaceSnapshot =>
  ({ fingerprint, files, count: Object.keys(files).length, truncated });

test('verification rejects inconsistent overlapping sources even when both receipts match', async () => {
  const build = snapshot('build', { 'app.ts': 'old' });
  const tests = snapshot('tests', { 'app.ts': 'new', 'app.test.ts': 'test' });
  assert.equal(await verifyStableWorkspaceEvidence('build', 'tests', async kind => kind === 'typescript' ? build : tests, signal), false);
});

test('verification rejects source files added or removed between runner snapshots', async () => {
  const cases = [
    [snapshot('build', { 'app.ts': 'old', 'extra.ts': 'added' }), snapshot('tests', { 'app.ts': 'old' })],
    [snapshot('build', { 'app.ts': 'old' }), snapshot('tests', { 'app.ts': 'old', 'extra.mts': 'added' })],
    [snapshot('build', { 'app.ts': 'old', 'types.d.cts': 'removed' }), snapshot('tests', { 'app.ts': 'old' })],
    [snapshot('build', { 'view.tsx': 'old' }), snapshot('tests', { 'view.tsx': 'new' })],
    [snapshot('build', { 'view.tsx': 'old' }), snapshot('tests', {})],
    [snapshot('build', {}), snapshot('tests', { 'view.tsx': 'added' })]
  ];
  for (const [build, tests] of cases) {
    assert.ok(build && tests);
    assert.equal(await verifyStableWorkspaceEvidence('build', 'tests', async kind => kind === 'typescript' ? build : tests, signal), false);
  }
});

test('verification permits files specific to each runner while matching shared TypeScript', async () => {
  const build = snapshot('build', { 'app.ts': 'shared', 'view.tsx': 'jsx' });
  const tests = snapshot('tests', { 'app.ts': 'shared', 'view.tsx': 'jsx', 'test.mjs': 'javascript', 'package.json': '{}' });
  assert.equal(await verifyStableWorkspaceEvidence('build', 'tests', async kind => kind === 'typescript' ? build : tests, signal), true);
});

test('verification rejects edits during either repeated traversal and propagates cancellation', async () => {
  const build = snapshot('build', { 'app.ts': 'old' });
  const tests = snapshot('tests', { 'app.ts': 'old', 'app.test.ts': 'test' });
  for (const changeAt of [3, 4]) {
    let calls = 0;
    assert.equal(await verifyStableWorkspaceEvidence('build', 'tests', async kind => {
      calls++;
      const original = kind === 'typescript' ? build : tests;
      return calls === changeAt ? { ...original, fingerprint: 'changed' } : original;
    }, signal), false);
  }
  const controller = new AbortController();
  await assert.rejects(verifyStableWorkspaceEvidence('build', 'tests', async () => {
    controller.abort(); return build;
  }, controller.signal));
  assert.equal(await verifyStableWorkspaceEvidence('build', 'tests', async kind =>
    kind === 'typescript' ? build : { ...tests, truncated: true }, signal), false);
});

const addon = loadNativeWorkspaceAddon();
test('real workspace verification rejects a concurrent source edit and accepts stable snapshots', { skip: !addon }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-evidence-stability-'));
  try {
    writeFileSync(join(directory, 'app.ts'), 'export const value = 1;\n');
    writeFileSync(join(directory, 'view.tsx'), 'export const View = () => <div>one</div>;\n');
    writeFileSync(join(directory, 'app.test.ts'), 'import { value } from "./app";\n');
    const identity = await captureWorkspaceDirectoryIdentity(directory); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const capture = (kind: 'typescript' | 'node-tests') => captureWorkspaceSnapshot(identity, capability, addon!, signal, kind);
      const build = await capture('typescript'), tests = await capture('node-tests');
      assert.equal(build.files['view.tsx'], tests.files['view.tsx']);
      assert.ok(tests.files['view.tsx']);
      assert.equal(await verifyStableWorkspaceEvidence(build.fingerprint, tests.fingerprint, capture, signal), true);
      let calls = 0;
      assert.equal(await verifyStableWorkspaceEvidence(build.fingerprint, tests.fingerprint, async kind => {
        const current = await capture(kind);
        if (++calls === 1) writeFileSync(join(directory, 'app.ts'), 'export const value = 2;\n');
        return current;
      }, signal), false);
    } finally { capability.close?.(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
