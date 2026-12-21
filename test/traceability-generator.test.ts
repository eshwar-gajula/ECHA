import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseRequirementStatuses } from '../scripts/check-acceptance.mjs';

test('traceability generation emits a complete draft without changing the maintained matrix', () => {
  const path = 'docs/implementation/TRACEABILITY.md';
  const before = readFileSync(path);
  const draft = execFileSync(process.execPath, ['scripts/generate-traceability.mjs'], { encoding: 'utf8', maxBuffer: 1_000_000 });
  assert.equal(parseRequirementStatuses(draft).size, 104);
  assert.match(draft, /\[ECHA\.md\]\(\.\.\/\.\.\/ECHA\.md#L\d+\)/u);
  assert.deepEqual(readFileSync(path), before, 'Generation must preserve reviewed evidence and statuses.');
});
