import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { isolatedNodeTestProgram } from '../src/workspace-isolated-tests.js';

test('isolated test protocol rejects empty, skipped, todo and forged output, and accepts executed tests', () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-node-protocol-'));
  const runner = join(root, 'runner.cjs');
  writeFileSync(runner, isolatedNodeTestProgram);
  const run = (name: string, source: string) => {
    const path = join(root, name + '.test.cjs');
    writeFileSync(path, source);
    // Node's parent test runner sets NODE_TEST_CONTEXT. The container uses
    // a clean environment, so the fixture must not inherit that marker.
    const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
    return spawnSync(process.execPath, [runner, JSON.stringify([path])],
      { encoding: 'utf8', timeout: 10_000, env });
  };
  try {
    for (const [name, source] of [
      ['empty', ''],
      ['skipped', 'const test=require("node:test");test.skip("skip",()=>{});test.todo("todo");'],
      ['forged', 'console.log("ECHA executed passing tests: 99");']
    ]) {
      const result = run(name!, source!);
      assert.equal(result.status, 3, name + ': ' + result.stdout + result.stderr);
      assert.match(result.stdout, /ECHA executed passing tests: 0/u);
    }
    const passed = run('pass', 'const test=require("node:test");test("real",()=>{});');
    assert.equal(passed.status, 0, passed.stderr);
    assert.match(passed.stdout, /ECHA executed passing tests: 1/u);
    const failed = run('fail', 'const test=require("node:test");test("bad",()=>{throw Error("failure")});');
    assert.equal(failed.status, 1, failed.stderr);
    assert.match(failed.stdout, /not ok bad/u);
    const mixed = spawnSync(process.execPath, [runner, JSON.stringify([join(root, 'pass.test.cjs'), join(root, 'empty.test.cjs')])],
      { encoding: 'utf8', timeout: 10_000 });
    assert.equal(mixed.status, 3, 'an empty file must not be hidden by another passing file');
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
