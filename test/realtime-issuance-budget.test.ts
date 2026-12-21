import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RealtimeIssuanceBudget } from '../src/realtime-issuance-budget.js';

test('realtime issuance limits concurrent projects and rolling project/global requests', () => {
  let now = 1_000;
  const budget = new RealtimeIssuanceBudget(() => now, 10_000, 2, 3, 2);
  const first = budget.acquire('a'), second = budget.acquire('b');
  assert.ok('release' in first && 'release' in second);
  assert.deepEqual(budget.acquire('a'), { retryAfter: 1 });
  assert.deepEqual(budget.acquire('c'), { retryAfter: 1 });
  first.release(); first.release();
  const third = budget.acquire('a'); assert.ok('release' in third); third.release();
  assert.deepEqual(budget.acquire('a'), { retryAfter: 10 });
  second.release();
  assert.deepEqual(budget.acquire('c'), { retryAfter: 10 });
  now += 10_000;
  const next = budget.acquire('c'); assert.ok('release' in next); next.release();
});

test('an expired issuance lease cannot release a newer lease for the same project', () => {
  let now = 0;
  const budget = new RealtimeIssuanceBudget(() => now, 1_000, 2, 3, 1);
  const old = budget.acquire('project'); assert.ok('release' in old);
  now = 1_000;
  const current = budget.acquire('project'); assert.ok('release' in current);
  old.release();
  assert.deepEqual(budget.acquire('other'), { retryAfter: 1 });
  current.release();
  const other = budget.acquire('other'); assert.ok('release' in other); other.release();
});
