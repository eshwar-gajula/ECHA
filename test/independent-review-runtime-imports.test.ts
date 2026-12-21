import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewWorkspaceModuleLinks } from '../src/independent-module-review.js';

test('review finds missing literal runtime imports and requires in JS and TS without exposing paths in source', () => {
  const findings = reviewWorkspaceModuleLinks({
    'src/entry.js': [
      'const loaded = import("./missing.js");',
      'const other = require("./absent.cjs");',
      'const good = import("./present.js");',
      'const pkg = import("external-package");',
      'const outside = import("../../outside.js");',
      'const computed = import(variable);',
      'function use(require) { return require("./not-a-loader.js"); }',
    ].join('\n'),
    'src/typed.ts': 'export const load = () => import("./unavailable.mjs");',
    'src/present.ts': 'export const value = 1;'
  });
  assert.deepEqual(findings.filter(f => f.rule === 'unresolved-relative-module').map(f => [f.path, f.line, f.severity]), [
    ['src/entry.js', 1, 'review'], ['src/entry.js', 2, 'review'], ['src/typed.ts', 1, 'review']
  ]);
  assert.doesNotMatch(JSON.stringify(findings), /missing\.js|absent\.cjs|unavailable\.mjs|not-a-loader/u);
});

test('runtime import findings obey review limits and omit private targets', () => {
  const findings = reviewWorkspaceModuleLinks({
    'entry.js': 'import("./first.js");\nrequire("./second.js");\nimport("./private/hidden.js");'
  }, 1);
  assert.equal(findings.length, 1);
  assert.equal(findings[0]?.rule, 'unresolved-relative-module');
  assert.deepEqual(reviewWorkspaceModuleLinks({ 'entry.js': 'import("./private/hidden.js");' }), []);
});

test('review checks static JavaScript imports and re-exports against captured modules', () => {
  const findings = reviewWorkspaceModuleLinks({
    'src/entry.mjs': [
      'import { missing } from "./missing.js";',
      'export { other } from "./absent.mjs";',
      'export * from "./present.js";',
      'import "external-package";',
      'import "../../outside.js";',
      'import "./private/hidden.js";',
    ].join('\n'),
    'src/present.ts': 'export const present = 1;',
    'src/private/hidden.ts': 'export const hidden = 1;',
  });
  assert.deepEqual(findings.map(f => [f.path, f.line, f.rule, f.severity]), [
    ['src/entry.mjs', 1, 'unresolved-relative-module', 'review'],
    ['src/entry.mjs', 2, 'unresolved-relative-module', 'review'],
  ]);
  assert.doesNotMatch(JSON.stringify(findings), /missing\.js|absent\.mjs|hidden\.js/u);
});

test('review checks extensionless source imports, indexes and runtime loaders without reporting assets or private paths', () => {
  const findings = reviewWorkspaceModuleLinks({
    'src/entry.ts': [
      'import "./missing";',
      'export * from "./absent";',
      'const lazy = import("./missing-lazy");',
      'const common = require("./missing-common");',
      'import "./present";',
      'export * from "./directory";',
      'import "./private/hidden";',
      'import "../../outside";',
      'import "./styles.css";',
      'import "./file?raw";',
      'import "package";',
      'function f(require: (path: string) => unknown) { return require("./not-loader"); }',
      'import type { Contract } from "./contract";',
    ].join('\n'),
    'src/present.mts': 'export const value = 1;',
    'src/directory/index.cts': 'const value = 1; module.exports = value;',
    'src/contract.d.ts': 'export interface Contract { value: number }',
    'src/private/hidden.ts': 'export const value = 1;',
    'src/plain.js': 'import "./missing-js"; export * from "./present";',
  });
  assert.deepEqual(findings.filter(f => f.rule === 'unresolved-relative-module').map(f => [f.path, f.line]), [
    ['src/entry.ts', 1], ['src/entry.ts', 2], ['src/entry.ts', 3], ['src/entry.ts', 4], ['src/plain.js', 1],
  ]);
  assert.doesNotMatch(JSON.stringify(findings), /missing-lazy|missing-common|hidden|outside|not-loader/u);
});
