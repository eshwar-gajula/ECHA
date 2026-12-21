import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkSubsystemInventory } from '../scripts/check-subsystem-inventory.mjs';

const inventory = readFileSync(new URL('../docs/implementation/SUBSYSTEM_INVENTORY.md', import.meta.url), 'utf8');

test('all 50 required responsibilities and their referenced files are present', () => {
  assert.deepEqual(checkSubsystemInventory(inventory), []);
});

test('missing, reordered, duplicated and unowned responsibilities fail validation', () => {
  assert.match(checkSubsystemInventory(inventory.replace(/^\| 09 \|.*$/mu, '')).join('\n'), /Expected 50/);
  assert.match(checkSubsystemInventory(inventory.replace('| 09 | Inference scheduler |', '| 09 | Router |')).join('\n'), /expected responsibility/);
  assert.match(checkSubsystemInventory(inventory.replace('`src/inference-admission.ts`, `src/local-inference-coordinator.ts`, `src/models.ts`', '—')).join('\n'), /partial status needs owner/);
  assert.match(checkSubsystemInventory(inventory.replace('| 09 |', '| 10 |')).join('\n'), /unexpected ID/);
});

test('missing and escaping evidence paths fail validation', () => {
  assert.match(checkSubsystemInventory(inventory.replace('`test/inference-admission.test.ts`', '`test/nonexistent-inventory.test.ts`')).join('\n'), /missing file/);
  assert.match(checkSubsystemInventory(inventory.replace('`test/inference-admission.test.ts`', '`test/../../outside.ts`')).join('\n'), /outside repository/);
});
