import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeResearchQuantity } from '../src/research-quantity.js';

test('time quantities compare exactly across seconds and milliseconds', () => {
  assert.deepEqual(normalizeResearchQuantity('0.024', 'seconds'), normalizeResearchQuantity('24', 'ms'));
  assert.deepEqual(normalizeResearchQuantity('0.000001', 's'), { unit: 'ms', value: '0.001' });
  assert.deepEqual(normalizeResearchQuantity('-0.001200', 'Seconds'), { unit: 'ms', value: '-1.2' });
  assert.deepEqual(normalizeResearchQuantity('-0.000000', 'ms'), { unit: 'ms', value: '0' });
  assert.notDeepEqual(normalizeResearchQuantity('0.024001', 's'), normalizeResearchQuantity('24', 'ms'));
});

test('decimal and binary byte units retain their distinct factors', () => {
  assert.deepEqual(normalizeResearchQuantity('1', 'MB'), normalizeResearchQuantity('1000', 'KB'));
  assert.deepEqual(normalizeResearchQuantity('1', 'MiB'), { unit: 'bytes', value: '1048576' });
  assert.notDeepEqual(normalizeResearchQuantity('1', 'MB'), normalizeResearchQuantity('1', 'MiB'));
  assert.deepEqual(normalizeResearchQuantity('999999999.999999', 'GiB'), { unit: 'bytes', value: '1073741823999998926.258176' });
  assert.equal(normalizeResearchQuantity('1', 'Mb'), null);
  assert.equal(normalizeResearchQuantity('1', 'mb'), null);
});

test('percent, currency and unitless values remain separate and invalid inputs are rejected', () => {
  assert.deepEqual(normalizeResearchQuantity('12.5000', 'percent'), normalizeResearchQuantity('12.5', '%'));
  assert.notDeepEqual(normalizeResearchQuantity('12.5', '%'), normalizeResearchQuantity('12.5', ''));
  assert.deepEqual(normalizeResearchQuantity('12.50', 'USD'), { unit: 'USD', value: '12.5' });
  for (const value of ['NaN', '1e3', '1,000', '1.1234567', '1234567890', '+1', '']) {
    assert.equal(normalizeResearchQuantity(value, 'ms'), null);
  }
  assert.equal(normalizeResearchQuantity('1', 'unknown'), null);
});
