import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { isolatedTestFingerprint, runIsolatedWorkspaceTests, selectIsolatedNodeTests } from '../src/workspace-isolated-tests.js';

const addon = loadNativeWorkspaceAddon();

test('revocation during container inspection prevents test execution and cleans up', {
  skip: !addon || process.env.ECHA_TEST_DOCKER !== '1'
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-isolated-revoked-'));
  try {
    writeFileSync(join(root, 'sample.test.js'), 'throw new Error("must not execute");');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      let checks = 0;
      await assert.rejects(runIsolatedWorkspaceTests(identity, capability, addon!, new AbortController().signal, undefined, () => {
        if (++checks === 2) throw new Error('PROJECT_PERMISSION_DENIED');
      }), /PROJECT_PERMISSION_DENIED/u);
      assert.equal(checks, 2, 'permission was checked before create and again before start');
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('real workspace test container enforces its runtime filesystem, network and privilege boundaries', {
  skip: !addon || process.env.ECHA_TEST_DOCKER !== '1'
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-isolated-boundary-'));
  try {
    writeFileSync(join(root, 'boundary.test.js'), `
      const test = require('node:test');
      const assert = require('node:assert/strict');
      const fs = require('node:fs');
      const os = require('node:os');
      test('container boundary', () => {
        assert.equal(process.getuid(), 10001);
        assert.deepEqual(Object.keys(os.networkInterfaces()), ['lo']);
        const status = fs.readFileSync('/proc/self/status', 'utf8');
        assert.match(status, /^CapEff:\\s+0+$/m);
        assert.match(status, /^NoNewPrivs:\\s+1$/m);
        const mounts = fs.readFileSync('/proc/mounts', 'utf8').split(' ');
        assert.equal(mounts[1], '/');
        assert.match(mounts[3], /(^|,)ro(,|$)/);
        fs.writeFileSync('/workspace/probe.txt', 'bounded');
        assert.equal(fs.readFileSync('/workspace/probe.txt', 'utf8'), 'bounded');
        assert.throws(() => fs.writeFileSync('/etc/echa-probe', 'blocked'));
      });`);
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const result = await runIsolatedWorkspaceTests(identity, capability, addon!, new AbortController().signal);
      assert.equal(result.exitCode, 0, result.output);
      assert.equal(result.complete, true);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('isolated test results are rejected when the workspace changes after capture', {
  skip: !addon || process.env.ECHA_TEST_DOCKER !== '1'
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-isolated-race-'));
  try {
    const path = join(root, 'sample.test.js');
    writeFileSync(path, 'const test = require("node:test"); test("passes", () => {});');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      let listings = 0;
      const observed = new Proxy(capability, { get(target, property) {
        if (property === 'listDirectory') return async (...args: Parameters<typeof capability.listDirectory>) => {
          if (++listings === 2) writeFileSync(path, 'throw new Error("changed after capture");');
          return target.listDirectory(...args);
        };
        const value: unknown = Reflect.get(target, property);
        return typeof value === 'function' ? value.bind(target) : value;
      } });
      await assert.rejects(runIsolatedWorkspaceTests(identity, observed, addon!, new AbortController().signal), /WORKSPACE_TESTS_CHANGED/u);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('selects only exact bounded snapshot test paths and separates selected evidence identity', () => {
  const files = { 'src/a.ts': '', 'test/a.test.ts': '', 'test/b.spec.mjs': '', 'test/C.test.js': '' };
  const all = selectIsolatedNodeTests(files);
  assert.equal(all.scope, 'all');
  assert.equal(all.paths.length, 3);
  const selected = selectIsolatedNodeTests(files, ['test/b.spec.mjs', 'test/a.test.ts']);
  assert.deepEqual(selected, { scope: 'selected', paths: ['test/a.test.ts', 'test/b.spec.mjs'] });
  const snapshot = 'a'.repeat(64);
  assert.equal(isolatedTestFingerprint(snapshot, all), snapshot);
  const digest = isolatedTestFingerprint(snapshot, selected);
  assert.notEqual(digest, snapshot);
  assert.equal(digest, isolatedTestFingerprint(snapshot, selectIsolatedNodeTests(files, ['test/a.test.ts', 'test/b.spec.mjs'])));
  assert.notEqual(digest, isolatedTestFingerprint('b'.repeat(64), selected));
  assert.notEqual(digest, isolatedTestFingerprint(snapshot, selectIsolatedNodeTests(files, ['test/a.test.ts'])));
  for (const selection of [[], ['test/a.test.ts', 'test/a.test.ts'], ['../test/a.test.ts'], ['test/*.test.ts'],
    ['--test'], ['/test/a.test.ts'], ['test//a.test.ts'], ['test/a.ts'], Array(17).fill('test/a.test.ts')]) {
    assert.throws(() => selectIsolatedNodeTests(files, selection), /INVALID_ISOLATED_TEST_SELECTION/u);
  }
  assert.throws(() => selectIsolatedNodeTests(files, ['test/c.test.js']), /ISOLATED_TEST_NOT_IN_SNAPSHOT/u);
  assert.throws(() => selectIsolatedNodeTests({ 'src/a.ts': '' }), /ISOLATED_TESTS_NOT_FOUND/u);
});

test('isolated Node runner executes real tests without writing the workspace or exposing private files', {
  skip: !addon || process.env.ECHA_TEST_DOCKER !== '1'
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-isolated-test-'));
  try {
    writeFileSync(join(root, 'math.js'), 'export const sum = (a,b) => a+b;');
    writeFileSync(join(root, 'math.test.js'), 'import test from "node:test"; import assert from "node:assert/strict"; import {sum} from "./math.js"; test("sum", () => assert.equal(sum(2,3),5));');
    writeFileSync(join(root, '.env'), ['SECRET', 'private'].join('='));
    const identity = await captureWorkspaceDirectoryIdentity(root);
    assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const result = await runIsolatedWorkspaceTests(identity, capability, addon!, new AbortController().signal);
      assert.equal(result.exitCode, 0, JSON.stringify(result));
      assert.equal(result.tests, 1);
      assert.equal(result.scope, 'all');
      assert.equal(result.complete, true);
      assert.notEqual(result.snapshotFingerprint, result.sourceFingerprint);
      assert.match(result.preparationFingerprint, /^[a-f0-9]{64}$/u);
      assert.match(result.compilerVersion, /^\d+\.\d+\.\d+/u);
      assert.match(result.output, /sum/u);
      assert.doesNotMatch(result.output, /private/u);
      writeFileSync(join(root, 'math.js'), 'export const sum = () => 0;');
      const failed = await runIsolatedWorkspaceTests(identity, capability, addon!, new AbortController().signal);
      assert.notEqual(failed.exitCode, 0, JSON.stringify(failed));
      assert.match(failed.output, /not ok/u);
      assert.match(failed.output, /Failure: /u);
      assert.match(failed.output, /Actual: 0; expected: 5/u);
      assert.match(failed.output, /Location: math\.test\.js:1/u);
      const cancelled = new AbortController(); cancelled.abort();
      await assert.rejects(runIsolatedWorkspaceTests(identity, capability, addon!, cancelled.signal));
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('selected Node runs cannot be reported as complete verification', {
  skip: !addon || process.env.ECHA_TEST_DOCKER !== '1'
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-selected-test-'));
  try {
    writeFileSync(join(root, 'a.test.js'), 'const test = require("node:test"); test("selected", () => {});');
    writeFileSync(join(root, 'b.test.js'), 'throw new Error("full suite fails");');
    const identity = await captureWorkspaceDirectoryIdentity(root);
    assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const signal = new AbortController().signal;
      const selected = await runIsolatedWorkspaceTests(identity, capability, addon!, signal, ['a.test.js']);
      const all = await runIsolatedWorkspaceTests(identity, capability, addon!, signal);
      assert.equal(selected.exitCode, 0, selected.output);
      assert.equal(selected.scope, 'selected');
      assert.equal(selected.complete, false);
      assert.deepEqual(selected.selectedPaths, ['a.test.js']);
      assert.equal(selected.tests, 1);
      assert.equal(all.scope, 'all');
      assert.notEqual(all.exitCode, 0);
      assert.equal(all.complete, false);
      assert.equal(selected.snapshotFingerprint, all.snapshotFingerprint);
      assert.notEqual(selected.sourceFingerprint, all.sourceFingerprint);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('isolated test output containing credential-shaped text is withheld', {
  skip: !addon || process.env.ECHA_TEST_DOCKER !== '1'
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-isolated-output-'));
  try {
    writeFileSync(join(root, 'output.test.js'), 'import test from "node:test"; test("output", () => { console.log(["sk-", "A".repeat(25)].join("")); });');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const result = await runIsolatedWorkspaceTests(identity, capability, addon!, new AbortController().signal);
      assert.equal(result.exitCode, 0);
      assert.match(result.output, /withheld/u);
      assert.doesNotMatch(result.output, /A{25}/u);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('isolated Node runner executes TypeScript tests with explicit imports and reports runtime failures', {
  skip: !addon || process.env.ECHA_TEST_DOCKER !== '1'
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-isolated-ts-'));
  try {
    writeFileSync(join(root, 'package.json'), '{"type":"module"}');
    writeFileSync(join(root, 'math.ts'), 'export enum Operation { Add = 1 } export const sum = (a: number, b: number): number => Operation.Add ? a + b : 0;');
    writeFileSync(join(root, 'math.test.ts'), 'import test from "node:test"; import assert from "node:assert/strict"; import {sum} from "./math.ts"; test("typed sum", () => assert.equal(sum(2,3),5));');
    const identity = await captureWorkspaceDirectoryIdentity(root);
    assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const signal = new AbortController().signal;
      const passed = await runIsolatedWorkspaceTests(identity, capability, addon!, signal);
      assert.equal(passed.exitCode, 0, passed.output);
      assert.equal(passed.tests, 1);
      assert.match(passed.output, /typed sum/u);
      writeFileSync(join(root, 'math.ts'), 'export const sum = (_a: number, _b: number): number => 0;');
      const failed = await runIsolatedWorkspaceTests(identity, capability, addon!, signal);
      assert.notEqual(failed.exitCode, 0, failed.output);
      assert.notEqual(failed.sourceFingerprint, passed.sourceFingerprint);
      assert.match(failed.output, /not ok/u);
      assert.match(failed.output, /Location: math\.test\.ts:1/u);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
