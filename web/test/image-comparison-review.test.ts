import assert from 'node:assert/strict';
import test from 'node:test';
import { COMPARISON_ZOOMS, stepComparisonZoom } from '../src/ui/image-comparison-review-state.js';

test('comparison zoom steps through bounded fitted-preview levels', () => {
  assert.deepEqual(COMPARISON_ZOOMS, [100, 150, 200, 300]);
  assert.equal(stepComparisonZoom(100, -1), 100);
  assert.equal(stepComparisonZoom(300, 1), 300);
  for (let i = 0; i < COMPARISON_ZOOMS.length - 1; i++) {
    const current = COMPARISON_ZOOMS[i]!, next = COMPARISON_ZOOMS[i + 1]!;
    assert.equal(stepComparisonZoom(current, 1), next);
    assert.equal(stepComparisonZoom(next, -1), current);
  }
});
