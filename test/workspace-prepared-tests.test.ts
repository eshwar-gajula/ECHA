import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareIsolatedTestPayload, isolatedTestFingerprint, runIsolatedWorkspaceTests } from '../src/workspace-isolated-tests.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { testEvidence } from '../src/workspace-evidence.js';

const files = {
  'view.tsx': '/** @jsx h */\nconst h = (tag: string) => tag; export const View = () => <div/>;',
  'view.test.ts': 'import test from "node:test"; import assert from "node:assert/strict"; import { View } from "./view.tsx"; test("view", () => assert.equal(View(), "div"));'
};
const signal = new AbortController().signal;

test('isolated payload binds scope, compiler and transformed files while retaining snapshot identity', async () => {
  const snapshot = 'a'.repeat(64);
  const all = await prepareIsolatedTestPayload(files, snapshot, signal);
  const selected = await prepareIsolatedTestPayload(files, snapshot, signal, ['view.test.ts']);
  assert.notEqual(all.sourceFingerprint, snapshot);
  assert.notEqual(all.sourceFingerprint, selected.sourceFingerprint);
  assert.equal(all.preparationFingerprint, selected.preparationFingerprint);
  assert.equal(all.sourceFingerprint, isolatedTestFingerprint(snapshot, all.selection, all.preparationFingerprint));
  const payload = JSON.parse(all.payload) as { files: Record<string, string>; tests: string[] };
  assert.deepEqual(payload.tests, ['view.test.ts']);
  assert.ok(payload.files['view.tsx.mjs']);
  assert.match(payload.files['view.test.ts']!, /view\.tsx\.mjs/u);
  const receipt = testEvidence('task', { exitCode: 0, timedOut: false, files: 2, tests: 1, sourceFingerprint: all.sourceFingerprint,
    snapshotFingerprint: snapshot, preparationFingerprint: all.preparationFingerprint, compilerVersion: all.compilerVersion,
    scope: 'all', selectedPaths: [], complete: true, truncated: false, output: 'ok', durationMs: 1 });
  assert.equal(receipt.snapshotFingerprint, snapshot);
  assert.equal(receipt.preparationFingerprint, all.preparationFingerprint);
  assert.equal(receipt.compilerVersion, all.compilerVersion);
  assert.equal(receipt.complete, true);
});

const addon = loadNativeWorkspaceAddon();
test('pinned container executes self-contained classic JSX and detects failing TSX', {
  skip: !addon || process.env.ECHA_TEST_DOCKER !== '1', timeout: 90_000
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-container-tsx-'));
  try {
    for (const [path, text] of Object.entries(files)) writeFileSync(join(root, path), text);
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const passed = await runIsolatedWorkspaceTests(identity, capability, addon!, signal);
      assert.equal(passed.exitCode, 0, passed.output); assert.equal(passed.complete, true);
      writeFileSync(join(root, 'view.tsx'), files['view.tsx'].replace('<div/>', '<span/>'));
      const failed = await runIsolatedWorkspaceTests(identity, capability, addon!, signal);
      assert.notEqual(failed.exitCode, 0); assert.notEqual(failed.sourceFingerprint, passed.sourceFingerprint);
      assert.notEqual(failed.snapshotFingerprint, passed.snapshotFingerprint);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
