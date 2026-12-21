import assert from 'node:assert/strict';
import { test } from 'node:test';
import { notificationAvailableAt } from '../src/quiet-hours.js';

test('notification quiet hours permit immediate delivery outside the configured window', () => {
  const now = '2026-01-10T15:00:00.000Z';
  assert.equal(notificationAvailableAt(now, { start: '22:00', end: '07:00', timeZone: 'UTC' }), now);
  assert.equal(notificationAvailableAt(now, null), now);
});

test('overnight quiet hours resolve their next local end time in the configured timezone', () => {
  assert.equal(notificationAvailableAt('2026-01-10T23:30:00.000Z', {
    start: '22:00', end: '07:00', timeZone: 'UTC'
  }), '2026-01-11T07:00:00.000Z');
  assert.equal(notificationAvailableAt('2026-01-10T02:00:00.000Z', {
    start: '22:00', end: '07:00', timeZone: 'UTC'
  }), '2026-01-10T07:00:00.000Z');
  assert.equal(notificationAvailableAt('2026-01-10T03:00:00.000Z', {
    start: '22:00', end: '07:00', timeZone: 'America/New_York'
  }), '2026-01-10T12:00:00.000Z');
});

test('a quiet-hours end inside a DST gap moves to the first valid local minute', () => {
  assert.equal(notificationAvailableAt('2026-03-08T06:30:00.000Z', {
    start: '01:00', end: '02:30', timeZone: 'America/New_York'
  }), '2026-03-08T07:00:00.000Z');
});

test('a skipped local date resolves without surfacing inside the following quiet window', () => {
  assert.equal(notificationAvailableAt('2011-12-30T09:30:00.000Z', {
    start: '22:00', end: '07:00', timeZone: 'Pacific/Apia'
  }), '2011-12-30T17:00:00.000Z');
  assert.equal(notificationAvailableAt('2026-11-01T05:45:00.000Z', {
    start: '01:00', end: '01:30', timeZone: 'America/New_York'
  }), '2026-11-01T05:45:00.000Z');
});

test('invalid quiet-hour values and time zones fail closed', () => {
  assert.throws(() => notificationAvailableAt('2026-01-10T02:00:00.000Z', {
    start: '25:00', end: '07:00', timeZone: 'UTC'
  }), /INVALID_QUIET_HOURS/);
  assert.throws(() => notificationAvailableAt('2026-01-10T02:00:00.000Z', {
    start: '22:00', end: '07:00', timeZone: 'Mars/Olympus'
  }), /INVALID_QUIET_HOURS_TIME_ZONE/);
  assert.throws(() => notificationAvailableAt('2026-01-10T02:00:00.000Z', {
    start: '22:00', end: '22:00', timeZone: 'UTC'
  }), /INVALID_QUIET_HOURS/);
});
