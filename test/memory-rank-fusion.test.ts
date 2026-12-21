import assert from 'node:assert/strict';
import test from 'node:test';
import { fuseMemoryRanks } from '../src/memory-rank-fusion.js';

const items = (...ids: string[]) => ids.map(id => ({ id }));

test('rank fusion promotes agreement and preserves stable order for ties', () => {
  const results = fuseMemoryRanks([items('a', 'b', 'c'), items('b', 'd', 'a')], 4);
  assert.deepEqual(results.map(item => item.id), ['b', 'a', 'd', 'c']);
  assert.deepEqual(fuseMemoryRanks([items('a'), items('b')], 1), items('a'));
});

test('duplicates within a result list cannot increase its vote', () => {
  const original = { id: 'a', revision: 1 };
  const results = fuseMemoryRanks([[original, { id: 'a', revision: 2 }], [{ id: 'b', revision: 1 }]], 2);
  assert.deepEqual(results, [original, { id: 'b', revision: 1 }]);
});

test('rank fusion bounds work and rejects invalid limits', () => {
  assert.deepEqual(fuseMemoryRanks([[], []], 8), []);
  for (const limit of [0, -1, 1.5, 101, NaN]) assert.throws(() => fuseMemoryRanks([], limit), /INVALID_MEMORY_RANKS/u);
  assert.throws(() => fuseMemoryRanks([Array.from({ length: 129 }, (_, i) => ({ id: String(i) }))], 1), /INVALID_MEMORY_RANKS/u);
  assert.throws(() => fuseMemoryRanks(Array.from({ length: 9 }, () => []), 1), /INVALID_MEMORY_RANKS/u);
});
