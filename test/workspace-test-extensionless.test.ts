import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { prepareWorkspaceTestTsx } from '../src/workspace-test-tsx.js';

test('captured extensionless imports, directory indexes and dynamic imports execute after preparation', () => {
  const prepared = prepareWorkspaceTestTsx({
    'package.json': '{"type":"module"}',
    'src/math.ts': 'export const sum = (a: number, b: number) => a + b;',
    'src/ui/index.tsx': '/** @jsx h */\nconst h = (tag: string) => tag; export const view = <div/>;',
    'src/index.ts': 'export { sum } from "./math"; export { view } from "./ui";',
    'test/work.test.ts': 'import test from "node:test"; import assert from "node:assert/strict"; import {sum, view} from "../src"; test("bundler imports", async () => { const math = await import("../src/math"); assert.equal(sum(2, 3), 5); assert.equal(math.sum(1, 2), 3); assert.equal(view, "div"); });'
  });
  assert.match(prepared['src/index.ts']!, /\.\/math\.ts/u);
  assert.match(prepared['src/index.ts']!, /\.\/ui\/index\.tsx\.mjs/u);
  const root = mkdtempSync(join(tmpdir(), 'echa-extensionless-'));
  try {
    for (const [path, text] of Object.entries(prepared)) {
      const output = join(root, path);
      mkdirSync(dirname(output), { recursive: true });
      writeFileSync(output, text);
    }
    // Execute this fixed, trusted fixture only. Workspace code runs in Docker.
    const result = execFileSync(process.execPath, ['--experimental-transform-types', '--test', join(root, 'test/work.test.ts')], {
      cwd: root, encoding: 'utf8', timeout: 10_000, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }
    });
    assert.match(result, /pass 1/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('extensionless imports reject ambiguous captured targets and do not resolve packages or outside paths', () => {
  assert.throws(() => prepareWorkspaceTestTsx({
    'entry.ts': 'import "./item";', 'item.ts': '', 'item/index.ts': ''
  }), /TEST_TSX_IMPORT_UNSUPPORTED/u);
  assert.throws(() => prepareWorkspaceTestTsx({
    'entry.ts': 'require("./view");', 'view.tsx': '/** @jsx h */\nconst h = () => 1;'
  }), /TEST_TSX_IMPORT_UNSUPPORTED/u);
  const source = 'import "package"; import "../outside"; import "./missing";';
  assert.equal(prepareWorkspaceTestTsx({ 'entry.ts': source })['entry.ts'], source);
});
