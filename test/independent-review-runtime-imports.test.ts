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
