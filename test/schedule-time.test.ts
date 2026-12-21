import assert from 'node:assert/strict';
import test from 'node:test';
import { countRecurringLocalOccurrences, firstRecurringLocalDateTime, lastRecurringLocalDateTimeThrough,
  nextRecurringLocalDateTime, normalizeScheduleRecurrence, resolveRecurringScheduleOccurrence,
  recurringScheduleCutoffAt, resolveScheduleInstant, scheduleLocalDateTimeAt } from '../src/schedule-time.js';

test('resolves an ordinary local time to its exact UTC instant', () => {
  assert.equal(resolveScheduleInstant('2026-01-15T09:00', 'America/New_York'), '2026-01-15T14:00:00.000Z');
  assert.equal(resolveScheduleInstant('2026-01-15T09:00', 'Asia/Kolkata'), '2026-01-15T03:30:00.000Z');
});

test('requires explicit disambiguation for a repeated DST wall-clock time', () => {
  assert.throws(() => resolveScheduleInstant('2026-11-01T01:30', 'America/New_York'), /SCHEDULE_DST_DISAMBIGUATION_REQUIRED/);
  assert.equal(resolveScheduleInstant('2026-11-01T01:30', 'America/New_York', 'earlier'), '2026-11-01T05:30:00.000Z');
  assert.equal(resolveScheduleInstant('2026-11-01T01:30', 'America/New_York', 'later'), '2026-11-01T06:30:00.000Z');
});

test('rejects a local wall-clock time inside a DST gap', () => {
  assert.throws(() => resolveScheduleInstant('2026-03-08T02:30', 'America/New_York'), /SCHEDULE_LOCAL_TIME_DOES_NOT_EXIST/);
});

test('rejects malformed calendar values and unsupported timezone identifiers', () => {
  assert.throws(() => resolveScheduleInstant('2026-02-31T09:00', 'UTC'), /INVALID_SCHEDULE_LOCAL_DATETIME/);
  assert.throws(() => resolveScheduleInstant('2026-01-15T09:00', 'Not/A_Real_Zone'), /INVALID_SCHEDULE_TIME_ZONE/);
});

test('requires the exact local minute form and rejects control characters', () => {
  assert.throws(() => resolveScheduleInstant('2026-01-15T09:00Z', 'UTC'), /INVALID_SCHEDULE_LOCAL_DATETIME/);
  assert.throws(() => resolveScheduleInstant('2026-01-15T09:00', 'UTC\n'), /INVALID_SCHEDULE_TIME_ZONE/);
});

test('daily recurrence advances by local calendar day across month, leap-day, and year boundaries', () => {
  const daily = { frequency: 'daily' } as const;
  assert.equal(nextRecurringLocalDateTime('2028-02-28T09:15', daily), '2028-02-29T09:15');
  assert.equal(nextRecurringLocalDateTime('2028-02-29T09:15', daily), '2028-03-01T09:15');
  assert.equal(nextRecurringLocalDateTime('2026-12-31T23:59', daily), '2027-01-01T23:59');
});

test('weekly recurrence picks the next strictly later ISO weekday and canonicalizes weekday order', () => {
  const recurrence = normalizeScheduleRecurrence({ frequency: 'weekly', weekdays: [5, 1, 3] });
  assert.deepEqual(recurrence, { frequency: 'weekly', weekdays: [1, 3, 5] });
  assert.equal(nextRecurringLocalDateTime('2026-07-06T09:30', recurrence), '2026-07-08T09:30');
  assert.equal(nextRecurringLocalDateTime('2026-07-10T09:30', recurrence), '2026-07-13T09:30');
  assert.equal(nextRecurringLocalDateTime('2026-07-08T09:30', { frequency: 'weekly', weekdays: [3] }), '2026-07-15T09:30');
});

test('weekly start date is an inclusive boundary and the first occurrence follows the chosen weekdays', () => {
  const weekdays = { frequency: 'weekly', weekdays: [5, 1] } as const;
  assert.equal(firstRecurringLocalDateTime('2026-07-06T09:30', weekdays), '2026-07-06T09:30');
  assert.equal(firstRecurringLocalDateTime('2026-07-07T09:30', weekdays), '2026-07-10T09:30');
  assert.throws(() => firstRecurringLocalDateTime('9999-12-31T09:30', { frequency: 'weekly', weekdays: [1] }),
    /INVALID_SCHEDULE_LOCAL_DATETIME/);
});

test('misfire lower bound fast-forwards daily and weekly recurrences without replaying missed dates', () => {
  assert.equal(nextRecurringLocalDateTime('2026-01-01T09:00', { frequency: 'daily' }, '2026-01-01T09:00'),
    '2026-01-02T09:00');
  assert.equal(nextRecurringLocalDateTime('2026-01-01T09:00', { frequency: 'daily' }, '2030-06-20T10:00'),
    '2030-06-21T09:00');
  assert.equal(nextRecurringLocalDateTime('2026-07-06T09:30', { frequency: 'weekly', weekdays: [1, 3, 5] },
    '2026-07-07T09:30'), '2026-07-08T09:30');
  assert.equal(nextRecurringLocalDateTime('2026-07-06T09:30', { frequency: 'weekly', weekdays: [1, 3, 5] },
    '2030-06-20T10:00'), '2030-06-21T09:30');
  assert.equal(nextRecurringLocalDateTime('2026-06-01T09:00', { frequency: 'daily' }, '2026-06-05T09:00'),
    '2026-06-06T09:00', 'an occurrence exactly at the recovery boundary is coalesced');
});

test('misfire history counts and identifies only actual recurrence dates after the primary occurrence', () => {
  const daily = { frequency: 'daily' } as const;
  assert.equal(countRecurringLocalOccurrences('2026-06-01T09:00', daily, '2026-06-05T10:00'), 4);
  assert.equal(lastRecurringLocalDateTimeThrough('2026-06-01T09:00', daily, '2026-06-05T10:00'), '2026-06-05T09:00');
  assert.equal(countRecurringLocalOccurrences('2026-06-01T09:00', daily, '2026-06-05T08:59'), 3);
  assert.equal(lastRecurringLocalDateTimeThrough('2026-06-01T09:00', daily, '2026-06-05T08:59'), '2026-06-04T09:00');
  const weekdays = { frequency: 'weekly', weekdays: [1, 3, 5] } as const;
  assert.equal(countRecurringLocalOccurrences('2026-06-01T09:00', weekdays, '2026-06-05T10:00'), 2);
  assert.equal(lastRecurringLocalDateTimeThrough('2026-06-01T09:00', weekdays, '2026-06-05T10:00'), '2026-06-05T09:00');
});

test('recurrence grammar rejects duplicate, empty, out-of-range, and unknown fields', () => {
  assert.throws(() => normalizeScheduleRecurrence({ frequency: 'weekly', weekdays: [] }), /INVALID_SCHEDULE_RECURRENCE/);
  assert.throws(() => normalizeScheduleRecurrence({ frequency: 'weekly', weekdays: [1, 1] }), /INVALID_SCHEDULE_RECURRENCE/);
  assert.throws(() => normalizeScheduleRecurrence({ frequency: 'weekly', weekdays: [0] }), /INVALID_SCHEDULE_RECURRENCE/);
  assert.throws(() => normalizeScheduleRecurrence({ frequency: 'daily', weekdays: [] }), /INVALID_SCHEDULE_RECURRENCE/);
});

test('recurring occurrence resolution reports spring-forward gaps without fabricating a UTC instant', () => {
  assert.deepEqual(resolveRecurringScheduleOccurrence('2026-03-08T02:30', 'America/New_York', 'earlier'), {
    kind: 'gap', localDateTime: '2026-03-08T02:30'
  });
  assert.deepEqual(resolveRecurringScheduleOccurrence('2026-03-09T02:30', 'America/New_York', 'earlier'), {
    kind: 'resolved', dueAt: '2026-03-09T06:30:00.000Z'
  });
});

test('recurring occurrence resolution honors both DST overlap choices and requires a choice', () => {
  assert.throws(() => resolveRecurringScheduleOccurrence('2026-11-01T01:30', 'America/New_York'),
    /SCHEDULE_DST_DISAMBIGUATION_REQUIRED/);
  assert.deepEqual(resolveRecurringScheduleOccurrence('2026-11-01T01:30', 'America/New_York', 'earlier'), {
    kind: 'resolved', dueAt: '2026-11-01T05:30:00.000Z'
  });
  assert.deepEqual(resolveRecurringScheduleOccurrence('2026-11-01T01:30', 'America/New_York', 'later'), {
    kind: 'resolved', dueAt: '2026-11-01T06:30:00.000Z'
  });
});

test('converts canonical UTC instants to the correct local schedule minute', () => {
  assert.equal(scheduleLocalDateTimeAt('2026-01-15T14:00:00.000Z', 'America/New_York'), '2026-01-15T09:00');
  assert.equal(scheduleLocalDateTimeAt('2026-01-15T03:30:00.000Z', 'Asia/Kolkata'), '2026-01-15T09:00');
  assert.throws(() => scheduleLocalDateTimeAt('2026-01-15T03:30Z', 'UTC'), /INVALID_SCHEDULE_INSTANT/);
  assert.throws(() => scheduleLocalDateTimeAt('2026-01-15T03:30:00.000Z', 'Not/A_Real_Zone'), /INVALID_SCHEDULE_TIME_ZONE/);
});

test('recurrence cutoffs use the selected instant across the repeated hour', () => {
  const occurrence = '2026-10-31T01:30';
  const zone = 'America/New_York';
  assert.equal(recurringScheduleCutoffAt('2026-11-01T05:45:00.000Z', zone, occurrence, 'later'), '2026-11-01T01:29');
  assert.equal(recurringScheduleCutoffAt('2026-11-01T06:15:00.000Z', zone, occurrence, 'earlier'), '2026-11-01T01:30');
  assert.equal(recurringScheduleCutoffAt('2026-11-01T06:30:00.000Z', zone, occurrence, 'later'), '2026-11-01T01:30');
  assert.equal(recurringScheduleCutoffAt('2026-11-01T05:15:00.000Z', zone, occurrence, 'earlier'), '2026-11-01T01:15');
  assert.equal(recurringScheduleCutoffAt('2026-11-02T15:00:00.000Z', zone, occurrence, 'later'), '2026-11-02T10:00');
});
