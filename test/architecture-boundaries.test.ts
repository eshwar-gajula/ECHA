import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { domainModules, inspectDomainImports } from '../scripts/check-architecture.mjs';

test('the selected production domain modules obey the dependency policy', () => {
  const sources = new Map(domainModules.map(name => [name, readFileSync(new URL(`../src/${name}.ts`, import.meta.url), 'utf8')]));
  assert.deepEqual(inspectDomainImports(sources), []);
});

test('domain boundaries reject infrastructure, dynamic dependencies and cycles', () => {
  const sources = new Map([
    ['one', "import type { X } from './two.js'; export const f = () => import(name);"],
    ['two', "export { X } from './one.js'; import { db } from './storage.js';"],
    ['safe', "import { createHash } from 'node:crypto'; import { Type } from 'typebox';"]
  ]);
  const errors = inspectDomainImports(sources);
  assert.ok(errors.some(error => error.reason === 'DYNAMIC_DEPENDENCY'));
  assert.ok(errors.some(error => error.reason === 'DEPENDENCY_OUTSIDE_DOMAIN' && error.specifier === './storage.js'));
  assert.ok(errors.some(error => error.reason === 'DOMAIN_CYCLE'));
  assert.equal(errors.some(error => error.module === 'safe'), false);
});
