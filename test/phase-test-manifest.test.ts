import assert from 'node:assert/strict';
import test from 'node:test';
import { access } from 'node:fs/promises';
import { parsePhaseTestArgs, phaseNames, phaseTests } from '../scripts/phase-test-manifest.mjs';

test('all roadmap phases select existing test files without duplicate entries', async () => {
  assert.equal(phaseNames.length, 19); assert.equal(phaseTests.length, 19);
  for (const files of phaseTests) {
    assert.ok(files.length > 0); assert.equal(new Set(files).size, files.length);
    await Promise.all(files.map((name: string) => access(new URL(`../test/${name}.test.ts`, import.meta.url))));
  }
});

test('phase runner arguments require bounded, unambiguous selections', () => {
  assert.deepEqual(parsePhaseTestArgs(['--phase', '10', '--run', '--timeout-ms', '30000']), { phase: 10, execute: true, timeoutMs: 30000 });
  for (const args of [['--phase', '19'], ['--phase', '-1'], ['--phase', '2', '--phase', '3'],
    ['--timeout-ms', '0'], ['--run', '--unknown'], ['--phase']]) assert.throws(() => parsePhaseTestArgs(args));
});
