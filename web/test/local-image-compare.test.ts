import assert from 'node:assert/strict';
import test from 'node:test';
import { validImageComparison } from '../src/ui/local-image-comparison-validation';

const result = { width: 2, height: 2, pixels: 4, changedPixels: 1, changedFraction: .25,
  meanAbsoluteChannelDifference: 12.5, maxChannelDifference: 100 };

test('comparison validates coherent bounded measurements and optional PNG data', () => {
  assert.equal(validImageComparison(result, false), true);
  assert.equal(validImageComparison(result, true), false);
  assert.equal(validImageComparison({ ...result, differenceData: 'data:image/png;base64,YWJj' }, true), true);
  assert.equal(validImageComparison({ ...result, differenceData: 'data:image/svg+xml;base64,YWJj' }, true), false);
  for (const invalid of [{ pixels: 5 }, { changedPixels: 5 }, { changedFraction: .5 }, { width: 4097 },
    { meanAbsoluteChannelDifference: Number.NaN }, { maxChannelDifference: 256 }, { maxChannelDifference: -1 }]) {
    assert.equal(validImageComparison({ ...result, ...invalid }, false), false);
  }
  assert.equal(validImageComparison({ ...result, differenceData: 'data:image/png;base64,YWJj' }, false), false);
});
