import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewWorkspaceModuleLinks } from '../src/independent-module-review.js';

test('captured local call and property defects are reported without exposing source text', () => {
  const findings = reviewWorkspaceModuleLinks({ 'app.ts': [
    'const settings: { enabled: boolean } = { enabled: true };',
    'export const missing = settings.missing;',
    'function add(a: number, b: number) { return a + b; }',
    'export const incorrect = add(1);',
    'const value = (a: number) => a;',
    'export const invalid = value(1, 2);'
  ].join('\n') });
  for (const line of [2, 4, 6]) assert.ok(findings.some(f => f.line === line && f.rule === 'local-type-mismatch'), `line ${line}`);
  assert.doesNotMatch(JSON.stringify(findings), /settings|enabled|incorrect|add\(1\)/u);
});

test('missing external library types do not become local call findings', () => {
  const findings = reviewWorkspaceModuleLinks({ 'app.ts': [
    "import { external } from 'unavailable-package';", 'external(1);',
    'const list = [1, 2];', 'list.map(x => x);'
  ].join('\n') });
  assert.equal(findings.some(f => f.rule === 'local-type-mismatch'), false);
});

test('review detects captured bindings read before declaration or assignment', () => {
  const findings = reviewWorkspaceModuleLinks({ 'app.ts': [
    'export function load(flag: boolean) {',
    '  let result: number;',
    '  if (flag) result = 1;',
    '  return result;',
    '}',
    'export const early = later;',
    'const later = 2;',
    'export function safe(flag: boolean) { let result = 0; if (flag) result = 1; return result; }'
  ].join('\n') });
  for (const line of [4, 6]) assert.ok(findings.some(f => f.line === line && f.rule === 'local-type-mismatch'));
  assert.equal(findings.some(f => f.line === 8), false);
  assert.doesNotMatch(JSON.stringify(findings), /result|later|flag/u);
});

test('review detects missing local exports and type/value contract errors with source lines', () => {
  const findings = reviewWorkspaceModuleLinks({
    'src/model.ts': 'export interface Shape { size: number }; export const value = 1;',
    'src/use.ts': [
      "import { absent } from './model.js';",
      "import { Shape } from './model.js';",
      "import type { value } from './model.js';",
      'const result = value;',
      "export { Shape } from './model.js';",
    ].join('\n'),
  });
  assert.deepEqual(findings.map(f => [f.path, f.line, f.rule]), [
    ['src/use.ts', 1, 'local-missing-export'],
    ['src/use.ts', 2, 'type-only-import-required'],
    ['src/use.ts', 4, 'type-only-value-use'],
    ['src/use.ts', 5, 'type-only-import-required'],
  ]);
  assert.doesNotMatch(JSON.stringify(findings), /Shape|absent|model\.js/u);
});

test('review ignores external modules and private paths while reporting missing local sources', () => {
  const findings = reviewWorkspaceModuleLinks({
    'model.ts': 'export interface Shape { size: number }',
    'use.ts': [
      "import type { Shape } from './model.js';",
      "export type { Shape } from './model.js';",
      "import { unknown } from 'external-package';",
      "import { unknown as missing } from './not-captured';",
      'const value: Shape = { size: 1 };',
    ].join('\n'),
    'private/hidden.ts': 'export const hidden = 1;',
  });
  assert.deepEqual(findings.map(f => [f.path, f.line, f.rule]), [['use.ts', 4, 'unresolved-relative-module']]);
});

test('review reports unresolved explicit relative source imports and exports for human review', () => {
  const findings = reviewWorkspaceModuleLinks({ 'src/use.ts': [
    "import { value } from './missing.js';",
    "export { other } from '../other.mjs';",
    "import { external } from 'external-package';",
    "import { outside } from '../../outside.js';",
  ].join('\n') });
  assert.deepEqual(findings.map(f => [f.path, f.line, f.rule, f.severity]), [
    ['src/use.ts', 1, 'unresolved-relative-module', 'review'],
    ['src/use.ts', 2, 'unresolved-relative-module', 'review'],
  ]);
  assert.doesNotMatch(JSON.stringify(findings), /missing|other|outside/u);
});

test('review detects seeded missing returns and permits exhaustive returns', () => {
  const findings = reviewWorkspaceModuleLinks({ 'returns.ts': [
    'export function required(flag: boolean): number { if (flag) return 1; }',
    'export function inferred(flag: boolean) { if (flag) return 1; }',
    'export function valid(flag: boolean): number { if (flag) return 1; return 0; }',
    'export function optional(flag: boolean): number | undefined { if (flag) return 1; return undefined; }',
  ].join('\n') });
  assert.deepEqual(findings.map(f => [f.path, f.line, f.rule]), [
    ['returns.ts', 1, 'incomplete-return-path'], ['returns.ts', 2, 'incomplete-return-path'],
  ]);
});

test('review detects unreachable statements and switch fallthrough in captured TypeScript', () => {
  const findings = reviewWorkspaceModuleLinks({ 'control.ts': [
    'export function unreachable() { return 1; const dead = 2; }',
    'export function fallthrough(n: number) { switch (n) {',
    'case 1: console.log(n);',
    'case 2: break;',
    'default: break; } }',
    'export function valid(n: number) { switch (n) { case 1: break; case 2: break; } }',
  ].join('\n') });
  assert.ok(findings.some(f => f.line === 1 && f.rule === 'unreachable-code'));
  assert.ok(findings.some(f => f.line === 3 && f.rule === 'switch-fallthrough'));
  assert.equal(findings.some(f => f.line === 6), false);
});

test('review identifies unsafe nullable access and calls while accepting guarded values', () => {
  const findings = reviewWorkspaceModuleLinks({ 'nullable.ts': [
    'export function read(value: { id: number } | undefined) { return value.id; }',
    'export function call(fn: (() => number) | null) { return fn(); }',
    'export function safe(value: { id: number } | undefined) { return value ? value.id : 0; }',
    'export function guarded(fn: (() => number) | null) { return fn ? fn() : 0; }',
  ].join('\n') });
  assert.deepEqual(findings.map(f => [f.line, f.rule]), [[1, 'nullable-access'], [2, 'nullable-access']]);
});

test('review enforces bounds and caps findings', () => {
  assert.throws(() => reviewWorkspaceModuleLinks({ 'a.ts': 'x'.repeat(65_537) }), /INVALID_REVIEW_SOURCE/u);
  assert.throws(() => reviewWorkspaceModuleLinks({}, 101), /INVALID_REVIEW_LIMIT/u);
  assert.equal(reviewWorkspaceModuleLinks({
    'a.ts': 'export const value = 1;',
    'b.ts': "import { missing } from './a.js';\nimport { other } from './a.js';",
  }, 1).length, 1);
});

test('independent review detects seeded syntax and local type defects with navigable lines', () => {
  const findings = reviewWorkspaceModuleLinks({
    'src/types.ts': 'export interface Item { name: string }',
    'src/consumer.ts': [
      "import type { Item } from './types.js';",
      'const item: Item = { name: 42 };',
      'function accept(value: string) { return value; }',
      'accept(42);',
    ].join('\n'),
    'src/broken.ts': 'export const value = ;\n'
  });
  assert.ok(findings.some(f => f.path === 'src/consumer.ts' && f.line === 2 && f.rule === 'local-type-mismatch'));
  assert.ok(findings.some(f => f.path === 'src/consumer.ts' && f.line === 4 && f.rule === 'local-type-mismatch'));
  assert.ok(findings.some(f => f.path === 'src/broken.ts' && f.line === 1 && f.rule === 'syntax-error'));
  assert.doesNotMatch(JSON.stringify(findings), /name: 42|accept\(42\)|export const value/u);
  assert.equal(reviewWorkspaceModuleLinks({ 'valid.ts': 'export const value: number = 42;' }).length, 0);
});

test('review detects impossible narrowed state comparisons while allowing reachable branches', () => {
  const findings = reviewWorkspaceModuleLinks({ 'state.ts': [
    "export function handle(state: 'running' | 'paused' | 'done') {",
    "  if (state === 'running') {",
    "    if (state === 'paused') return 'unreachable';",
    "    return 'working';",
    '  }',
    "  if (state === 'paused') return 'paused';",
    "  return state === 'done' ? 'complete' : 'other';",
    '}',
    'export function compare(value: number) { return value === 42; }',
  ].join('\n') });
  assert.deepEqual(findings.map(f => [f.path, f.line, f.rule, f.severity]), [
    ['state.ts', 3, 'local-type-mismatch', 'review'],
  ]);
  assert.doesNotMatch(JSON.stringify(findings), /running|paused|unreachable/u, 'Diagnostics do not expose source literals.');
});

test('independent review checks Node ESM and CommonJS TypeScript modules and their local contracts', () => {
  const findings = reviewWorkspaceModuleLinks({
    'src/model.mts': 'export const answer: number = 42;\n',
    'src/esm.mts': [
      "import { absent } from './model.mjs';",
      'export const broken: string = 42;',
    ].join('\n'),
    'src/cjs.cts': [
      'const count: number = "wrong";',
      'const broken = ;',
    ].join('\n'),
    'src/valid.cts': 'const count: number = 42;\n',
  });
  assert.ok(findings.some(f => f.path === 'src/esm.mts' && f.line === 1 && f.rule === 'local-missing-export'));
  assert.ok(findings.some(f => f.path === 'src/esm.mts' && f.line === 2 && f.rule === 'local-type-mismatch'));
  assert.ok(findings.some(f => f.path === 'src/cjs.cts' && f.line === 1 && f.rule === 'local-type-mismatch'));
  assert.ok(findings.some(f => f.path === 'src/cjs.cts' && f.line === 2 && f.rule === 'syntax-error'));
  assert.ok(!findings.some(f => f.path === 'src/valid.cts'));
  assert.doesNotMatch(JSON.stringify(findings), /absent|wrong|answer/u);
});
