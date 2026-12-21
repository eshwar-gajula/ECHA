import assert from 'node:assert/strict';
import test from 'node:test';
import { rootTestBatches } from '../scripts/root-test-batches.mjs';

test('root test batches preserve every path and bound Windows argument size and count', () => {
  const paths = Array.from({ length: 500 }, (_, i) => `C:\\${'long-directory\\'.repeat(20)}${i}.test.ts`);
  const batches = rootTestBatches(paths);
  assert.deepEqual(batches.flat(), paths);
  assert.ok(batches.length > 1);
  for (const batch of batches) {
    assert.ok(batch.length <= 48);
    assert.ok(batch.reduce((size, path) => size + path.length * 2 + 3, 0) <= 16000);
  }
});

test('empty and invalid batches fail safely', () => {
  assert.deepEqual(rootTestBatches([]), []);
  assert.deepEqual(rootTestBatches(['a', 'b'], { maxFiles: 1 }), [['a'], ['b']]);
  assert.throws(() => rootTestBatches(['a\0b']));
  assert.throws(() => rootTestBatches(['long'], { maxCharacters: 2 }));
  assert.throws(() => rootTestBatches([], { maxFiles: 0 }));
});
