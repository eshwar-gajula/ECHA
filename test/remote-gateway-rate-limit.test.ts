import assert from 'node:assert/strict';
import test from 'node:test';
import { RemoteGatewayRateLimit } from '../src/remote-gateway-rate-limit.js';

const limits = { peerBurst: 2, peerPerSecond: 1, globalBurst: 3, globalPerSecond: 2, maxPeers: 2, idleMs: 5000 };

test('gateway bounds each peer and the aggregate, then refills both', () => {
  let now = 0;
  const admission = new RemoteGatewayRateLimit(() => now, limits);
  assert.equal(admission.admit(undefined), false);
  assert.equal(admission.admit('a'), true);
  assert.equal(admission.admit('a'), true);
  assert.equal(admission.admit('a'), false);
  assert.equal(admission.admit('b'), true);
  assert.equal(admission.admit('b'), false);
  now = 1000;
  assert.equal(admission.admit('a'), true);
  assert.equal(admission.admit('b'), true);
  assert.equal(admission.admit('b'), false);
});

test('peer table is bounded and idle entries can be reclaimed', () => {
  let now = 0;
  const admission = new RemoteGatewayRateLimit(() => now, limits);
  assert.equal(admission.admit('a'), true);
  assert.equal(admission.admit('b'), true);
  assert.equal(admission.admit('c'), false);
  assert.equal(admission.admit('x'.repeat(129)), false);
  now = 5000;
  assert.equal(admission.admit('c'), true);
});

test('clock regression cannot refill a bucket', () => {
  let now = 1000;
  const admission = new RemoteGatewayRateLimit(() => now, limits);
  assert.equal(admission.admit('a'), true);
  assert.equal(admission.admit('a'), true);
  now = 500;
  assert.equal(admission.admit('a'), false);
  now = 1000;
  assert.equal(admission.admit('a'), false);
});
