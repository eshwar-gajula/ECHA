import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProjectStreamRetry } from '../src/project-stream-retry.js';

test('short-lived connections back off and a stable connection resets the delay', () => {
  const retry = new ProjectStreamRetry();
  retry.connected(0);
  assert.equal(retry.nextDelay(1), 1000);
  retry.connected(1000);
  assert.equal(retry.nextDelay(1001), 2000);
  retry.connected(2000);
  assert.equal(retry.nextDelay(2001), 4000);
  assert.equal(retry.nextDelay(3000), 8000);
  assert.equal(retry.nextDelay(4000), 15000);
  assert.equal(retry.nextDelay(5000), 15000);
  retry.connected(6000);
  assert.equal(retry.nextDelay(16000), 1000);
});

test('server admission delays are respected within a bounded retry window', () => {
  const retry = new ProjectStreamRetry();
  assert.equal(retry.nextDelay(0, 3000), 3000);
  assert.equal(retry.nextDelay(3000, 60_000), 60_000);
  assert.equal(retry.nextDelay(63_000, 60_001), 4000);
  assert.equal(retry.nextDelay(67_000, NaN), 8000);
  retry.connected(70_000);
  assert.equal(retry.nextDelay(80_000, 500), 1000);
});
