import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { test } from 'node:test';
import { prepareWorkspaceTestTsx } from '../src/workspace-test-tsx.js';

test('classic JSX fixture is compiled and explicit TSX imports work in Node without project packages', () => {
  const files = {
    'src/view.tsx': '/** @jsx h */\nconst h = (tag: string, _props: unknown, ...children: unknown[]) => ({tag, children});\nexport const View = () => <div>hello</div>;',
    'test/view.test.ts': 'import test from "node:test"; import assert from "node:assert/strict"; import { View } from "../src/view.tsx"; test("view", () => assert.deepEqual(View(), {tag:"div", children:["hello"]}));',
    'package.json': '{"type":"module"}'
  };
  const prepared = prepareWorkspaceTestTsx(files);
  assert.equal(prepared['src/view.tsx'], undefined);
  assert.match(prepared['test/view.test.ts']!, /view\.tsx\.mjs/u);
  const root = mkdtempSync(join(tmpdir(), 'echa-tsx-fixture-'));
  try {
    for (const [path, text] of Object.entries(prepared)) {
      const output = join(root, path); mkdirSync(dirname(output), { recursive: true }); writeFileSync(output, text);
    }
    // Execute only this fixed, trusted test fixture. Production executes the
    // prepared snapshot in the isolated container.
    const output = execFileSync(process.execPath, ['--experimental-transform-types', '--test', join(root, 'test/view.test.ts')], {
      cwd: root, encoding: 'utf8', timeout: 10_000, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }
    });
    assert.match(output, /pass 1/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('TSX preparation rejects unsupported runtimes, imports, collisions and unsafe inputs', () => {
  assert.throws(() => prepareWorkspaceTestTsx({ 'view.tsx': 'export const View = () => <div/>;' }), /TEST_TSX_FACTORY_REQUIRED/u);
  assert.throws(() => prepareWorkspaceTestTsx({ 'view.tsx': '/** @jsxRuntime automatic */\n/** @jsx h */\nconst x = <div/>;' }), /TEST_TSX_FACTORY_REQUIRED/u);
  assert.throws(() => prepareWorkspaceTestTsx({ 'view.tsx': '/** @jsx h */\nconst x = <div/>;', 'view.tsx.mjs': '' }), /TEST_TSX_OUTPUT_COLLISION/u);
  assert.throws(() => prepareWorkspaceTestTsx({ 'view.tsx': '/** @jsx h */\nconst x = <div/>;', 'test.js': 'require("./view.tsx");' }), /TEST_TSX_IMPORT_UNSUPPORTED/u);
  assert.throws(() => prepareWorkspaceTestTsx({ 'view.tsx': '/** @jsx h */\nconst x = <div/>;', 'test.js': 'import "../missing.tsx";' }), /TEST_TSX_IMPORT_UNSUPPORTED/u);
  assert.throws(() => prepareWorkspaceTestTsx({ '../outside.tsx': '' }), /INVALID_TEST_SNAPSHOT/u);
  assert.throws(() => prepareWorkspaceTestTsx({ 'large.ts': 'x'.repeat(65_537) }), /INVALID_TEST_SNAPSHOT/u);
});

test('NodeNext emitted extensions resolve only to captured sources in isolated test preparation', () => {
  const files = {
    'package.json': '{"type":"module"}',
    'src/math.ts': 'export const sum = (a: number, b: number) => a + b;',
    'src/label.mts': 'export const label: string = "sum";',
    'src/value.cts': 'const value: number = 3; module.exports = value;',
    'src/view.tsx': '/** @jsx h */\nconst h = (tag: string) => tag; export const view = <div/>;',
    'test/math.test.ts': 'import test from "node:test"; import assert from "node:assert/strict"; import {sum} from "../src/math.js"; import {label} from "../src/label.mjs"; import value from "../src/value.cjs"; import {view} from "../src/view.js"; test(label, () => { assert.equal(sum(value, 2), 5); assert.equal(view, "div"); });'
  };
  const prepared = prepareWorkspaceTestTsx(files);
  const testSource = prepared['test/math.test.ts']!;
  for (const path of ['math.ts', 'label.mts', 'value.cts', 'view.tsx.mjs']) assert.ok(testSource.includes(path));
  const root = mkdtempSync(join(tmpdir(), 'echa-nodenext-fixture-'));
  try {
    for (const [path, text] of Object.entries(prepared)) {
      const output = join(root, path); mkdirSync(dirname(output), { recursive: true }); writeFileSync(output, text);
    }
    const output = execFileSync(process.execPath, ['--experimental-transform-types', '--test', join(root, 'test/math.test.ts')], {
      cwd: root, encoding: 'utf8', timeout: 10_000, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }
    });
    assert.match(output, /pass 1/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('NodeNext resolution preserves real JavaScript and rejects ambiguous source targets', () => {
  const source = 'import "./value.js"; import "./missing.js"; import "package.js";';
  const prepared = prepareWorkspaceTestTsx({ 'entry.ts': source, 'value.js': '', 'value.ts': '', 'value.tsx': '/** @jsx h */\nconst x = 1;' });
  assert.equal(prepared['entry.ts'], source);
  assert.throws(() => prepareWorkspaceTestTsx({ 'entry.ts': source, 'value.ts': '', 'value.tsx': '/** @jsx h */\nconst x = 1;' }), /TEST_TSX_IMPORT_UNSUPPORTED/u);
});
