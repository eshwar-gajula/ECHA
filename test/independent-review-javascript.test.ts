import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewWorkspaceModuleLinks } from '../src/independent-module-review.js';

test('independent review checks JavaScript syntax in every captured module format', () => {
  const findings = reviewWorkspaceModuleLinks({
    'app.js': 'export const broken = ;',
    'module.mjs': 'export function broken( {',
    'legacy.cjs': 'const value = ;',
    'view.jsx': 'export const view = <div>;',
    'valid.jsx': 'export const view = <div>hello</div>;',
    'valid.js': 'const value = 42;'
  });
  for (const path of ['app.js', 'module.mjs', 'legacy.cjs', 'view.jsx']) {
    assert.ok(findings.some(f => f.path === path && f.rule === 'syntax-error' && f.severity === 'high'), path);
  }
  assert.ok(!findings.some(f => f.path.startsWith('valid')));
});
