import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { isolatedNodeTestProgram, prepareIsolatedTestPayload, runIsolatedWorkspaceTests, selectIsolatedNodeTests } from '../src/workspace-isolated-tests.js';
import { parseWorkspaceTestQuery } from '../src/workspace-execution-contracts.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

test('TSX tests participate in all and selected scopes and execute their prepared modules', async () => {
  const source = '/** @jsx h */\nimport test from "node:test"; import assert from "node:assert/strict"; const h = (tag: string) => tag; test("tsx rendering", () => assert.equal(<div/>, "div"));';
  const files = { 'ui/view.test.tsx': source, 'ui/other.spec.tsx': source.replace('"div"', '"span"'), 'plain.test.ts': 'import test from "node:test"; test("plain", () => {});' };
  assert.deepEqual(selectIsolatedNodeTests(files).paths, ['plain.test.ts', 'ui/other.spec.tsx', 'ui/view.test.tsx']);
  assert.deepEqual(parseWorkspaceTestQuery(new URLSearchParams('path=ui%2Fview.test.tsx')).paths, ['ui/view.test.tsx']);
  const signal = new AbortController().signal, snapshot = 'a'.repeat(64);
  const all = await prepareIsolatedTestPayload(files, snapshot, signal);
  const selected = await prepareIsolatedTestPayload(files, snapshot, signal, ['ui/view.test.tsx']);
  assert.notEqual(all.sourceFingerprint, selected.sourceFingerprint);
  const payload = JSON.parse(all.payload) as { files: Record<string, string>; tests: string[] };
  assert.deepEqual(payload.tests, ['plain.test.ts', 'ui/other.spec.tsx.mjs', 'ui/view.test.tsx.mjs']);
  assert.deepEqual(JSON.parse(selected.payload).tests, ['ui/view.test.tsx.mjs']);
  const root = mkdtempSync(join(tmpdir(), 'echa-tsx-discovery-'));
  try {
    for (const [path, content] of Object.entries(payload.files)) {
      const target = join(root, path); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, content);
    }
    const runner = join(root, 'runner.cjs'); writeFileSync(runner, isolatedNodeTestProgram);
    // This executes only our own fixed fixture, never user workspace code.
    const run = (paths: string[]) => spawnSync(process.execPath, [runner, JSON.stringify(paths)], { cwd: root, encoding: 'utf8', timeout: 15000,
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP } });
    const failed = run(payload.tests); assert.equal(failed.status, 1, failed.stdout + failed.stderr);
    assert.match(failed.stdout, /not ok/u);
    const passed = run(['ui/view.test.tsx.mjs']); assert.equal(passed.status, 0, passed.stdout + passed.stderr);
    assert.match(passed.stdout, /tsx rendering/u);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
});

test('isolated runner refuses complete verification when passing tests coexist with skipped or todo tests', () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-test-incomplete-'));
  try {
    const runner = join(root, 'runner.cjs'); writeFileSync(runner, isolatedNodeTestProgram);
    const run = (source: string) => {
      writeFileSync(join(root, 'sample.test.cjs'), source);
      return spawnSync(process.execPath, [runner, JSON.stringify(['sample.test.cjs'])], { cwd: root, encoding: 'utf8', timeout: 15000,
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP } });
    };
    const prefix = 'const test = require("node:test"); test("passing", () => {});';
    const complete = run(prefix);
    assert.equal(complete.status, 0, complete.stdout + complete.stderr);
    for (const extra of ['test.skip("skipped", () => {});', 'test.todo("later");']) {
      const incomplete = run(prefix + extra);
      assert.equal(incomplete.status, 3, incomplete.stdout + incomplete.stderr);
      assert.match(incomplete.stdout, /ECHA skipped or todo tests: 1/u);
    }
    const failed = run(prefix + 'test("fails", () => { throw new Error("fixture"); });');
    assert.equal(failed.status, 1, failed.stdout + failed.stderr);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
});

const addon = loadNativeWorkspaceAddon();
test('pinned container runs TSX test files and rejects failures in full scope', {
  skip: !addon || process.env.ECHA_TEST_DOCKER !== '1', timeout: 90_000
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-tsx-container-'));
  try {
    const path = join(root, 'view.test.tsx');
    const source = '/** @jsx h */\nimport test from "node:test"; import assert from "node:assert/strict"; const h = (tag: string) => tag; test("render", () => assert.equal(<div/>, "div"));';
    writeFileSync(path, source);
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const signal = new AbortController().signal;
      const passed = await runIsolatedWorkspaceTests(identity, capability, addon!, signal);
      assert.equal(passed.exitCode, 0, passed.output); assert.equal(passed.complete, true);
      const selected = await runIsolatedWorkspaceTests(identity, capability, addon!, signal, ['view.test.tsx']);
      assert.equal(selected.exitCode, 0, selected.output); assert.equal(selected.complete, false);
      assert.deepEqual(selected.selectedPaths, ['view.test.tsx']);
      writeFileSync(path, source.replace('"div"));', '"span"));'));
      const failed = await runIsolatedWorkspaceTests(identity, capability, addon!, signal);
      assert.notEqual(failed.exitCode, 0); assert.equal(failed.complete, false);
      assert.notEqual(failed.sourceFingerprint, passed.sourceFingerprint);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
});
