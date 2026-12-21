export type ScheduleDisambiguation = 'earlier' | 'later';
export type ScheduleRecurrence =
  | { frequency: 'daily' }
  | { frequency: 'weekly'; weekdays: number[] };
export type RecurringScheduleOccurrenceResolution =
  | { kind: 'resolved'; dueAt: string }
  | { kind: 'gap'; localDateTime: string };

const localDayMs = 24 * 60 * 60_000;

type LocalParts = { year: number; month: number; day: number; hour: number; minute: number };

function parseLocalDateTime(value: string): LocalParts {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) throw new Error('INVALID_SCHEDULE_LOCAL_DATETIME');
  const parts = match.slice(1).map(Number);
  const [year, month, day, hour, minute] = parts;
  if (year === undefined || month === undefined || day === undefined || hour === undefined || minute === undefined ||
      year < 1900 || month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) {
    throw new Error('INVALID_SCHEDULE_LOCAL_DATETIME');
  }
  const check = new Date(0);
  check.setUTCFullYear(year, month - 1, day);
  check.setUTCHours(hour, minute, 0, 0);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new Error('INVALID_SCHEDULE_LOCAL_DATETIME');
  }
  return { year, month, day, hour, minute };
}

function wallClockEpoch(parts: LocalParts): number {
  const date = new Date(0);
  date.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  date.setUTCHours(parts.hour, parts.minute, 0, 0);
  return date.getTime();
}

function localDateTime(parts: LocalParts): string {
  if (parts.year < 1900 || parts.year > 9999) throw new Error('INVALID_SCHEDULE_LOCAL_DATETIME');
  const value = `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}` +
    `T${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
  parseLocalDateTime(value);
  return value;
}

function partsAtWallClockEpoch(epochMs: number, hour: number, minute: number): LocalParts {
  const date = new Date(epochMs);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), hour, minute };
}

function isoWeekday(parts: LocalParts): number {
  const date = new Date(wallClockEpoch({ ...parts, hour: 0, minute: 0 }));
  return date.getUTCDay() || 7;
}

function zonedParts(instantMs: number, timeZone: string): LocalParts {
  const values = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(instantMs));
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(values.find(part => part.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute') };
}

function sameParts(left: LocalParts, right: LocalParts): boolean {
  return left.year === right.year && left.month === right.month && left.day === right.day &&
    left.hour === right.hour && left.minute === right.minute;
}

/**
 * Validates and canonicalizes a small recurrence grammar. Weekly weekdays use
 * ISO numbering (Monday=1 through Sunday=7), are sorted, and cannot repeat.
 */
export function normalizeScheduleRecurrence(value: unknown): ScheduleRecurrence {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('INVALID_SCHEDULE_RECURRENCE');
  }
  const input = value as Record<string, unknown>;
  if (input.frequency === 'daily' && Object.keys(input).length === 1) return { frequency: 'daily' };
  if (input.frequency !== 'weekly' || Object.keys(input).length !== 2 || !Array.isArray(input.weekdays) ||
      input.weekdays.length < 1 || input.weekdays.length > 7) {
    throw new Error('INVALID_SCHEDULE_RECURRENCE');
  }
  const weekdays = input.weekdays;
  if (weekdays.some(day => !Number.isInteger(day) || (day as number) < 1 || (day as number) > 7) ||
      new Set(weekdays).size !== weekdays.length) {
    throw new Error('INVALID_SCHEDULE_RECURRENCE');
  }
  const numericWeekdays = weekdays as number[];
  return { frequency: 'weekly', weekdays: [...numericWeekdays].sort((left, right) => left - right) };
}

/** Uses the requested date as a start boundary and selects its first matching local day. */
export function firstRecurringLocalDateTime(startLocalDateTime: string, recurrence: ScheduleRecurrence): string {
  const start = parseLocalDateTime(startLocalDateTime);
  const normalized = normalizeScheduleRecurrence(recurrence);
  if (normalized.frequency === 'daily') return startLocalDateTime;
  const startEpoch = wallClockEpoch(start);
  for (let offset = 0; offset < 7; offset++) {
    const candidate = partsAtWallClockEpoch(startEpoch + offset * localDayMs, start.hour, start.minute);
    if (normalized.weekdays.includes(isoWeekday(candidate))) return localDateTime(candidate);
  }
  throw new Error('INVALID_SCHEDULE_RECURRENCE');
}

/** Returns the next matching local wall-clock minute, strictly after the prior occurrence. */
export function nextRecurringLocalDateTime(previousLocalDateTime: string, recurrence: ScheduleRecurrence,
  notBeforeLocalDateTime?: string): string {
  const previous = parseLocalDateTime(previousLocalDateTime);
  const normalized = normalizeScheduleRecurrence(recurrence);
  const previousEpoch = wallClockEpoch(previous);
  const notBefore = notBeforeLocalDateTime === undefined ? undefined : parseLocalDateTime(notBeforeLocalDateTime);
  const notBeforeEpoch = notBefore ? wallClockEpoch(notBefore) : undefined;
  let daysToAdd = 1;
  if (normalized.frequency === 'weekly') {
    const currentWeekday = isoWeekday(previous);
    const deltas = normalized.weekdays.map(day => (day - currentWeekday + 7) % 7 || 7);
    daysToAdd = Math.min(...deltas);
  }
  let next = partsAtWallClockEpoch(previousEpoch + daysToAdd * localDayMs, previous.hour, previous.minute);
  if (notBeforeEpoch !== undefined && wallClockEpoch(next) <= notBeforeEpoch) {
    if (normalized.frequency === 'daily') {
      daysToAdd = Math.max(1, Math.floor((notBeforeEpoch - previousEpoch) / localDayMs) + 1);
      next = partsAtWallClockEpoch(previousEpoch + daysToAdd * localDayMs, previous.hour, previous.minute);
    } else {
      const boundDate = new Date(notBeforeEpoch);
      const boundMidnight = Date.UTC(boundDate.getUTCFullYear(), boundDate.getUTCMonth(), boundDate.getUTCDate());
      let found: LocalParts | undefined;
      for (let offset = 0; offset <= 7; offset++) {
        const candidate = partsAtWallClockEpoch(boundMidnight + offset * localDayMs, previous.hour, previous.minute);
        if (!normalized.weekdays.includes(isoWeekday(candidate))) continue;
        const candidateEpoch = wallClockEpoch(candidate);
        if (candidateEpoch <= previousEpoch || candidateEpoch <= notBeforeEpoch) continue;
        found = candidate;
        break;
      }
      if (!found) throw new Error('INVALID_SCHEDULE_RECURRENCE');
      next = found;
    }
  }
  return localDateTime(next);
}

/** Counts recurrence dates strictly after the prior date and through a local cutoff. */
export function countRecurringLocalOccurrences(previousLocalDateTime: string, recurrence: ScheduleRecurrence,
  throughLocalDateTime: string): number {
  const previous = parseLocalDateTime(previousLocalDateTime);
  const through = parseLocalDateTime(throughLocalDateTime);
  const normalized = normalizeScheduleRecurrence(recurrence);
  const previousEpoch = wallClockEpoch(previous);
  const throughEpoch = wallClockEpoch(through);
  if (throughEpoch <= previousEpoch) return 0;

  const previousMidnight = Date.UTC(previous.year, previous.month - 1, previous.day);
  const throughMidnight = Date.UTC(through.year, through.month - 1, through.day);
  const cutoffMidnight = through.hour * 60 + through.minute < previous.hour * 60 + previous.minute
    ? throughMidnight - localDayMs : throughMidnight;
  const dayCount = Math.floor((cutoffMidnight - previousMidnight) / localDayMs);
  if (dayCount <= 0) return 0;
  if (normalized.frequency === 'daily') return dayCount;

  const fullWeeks = Math.floor(dayCount / 7);
  let count = fullWeeks * normalized.weekdays.length;
  for (let offset = fullWeeks * 7 + 1; offset <= dayCount; offset++) {
    const candidate = partsAtWallClockEpoch(previousMidnight + offset * localDayMs, previous.hour, previous.minute);
    if (normalized.weekdays.includes(isoWeekday(candidate))) count++;
  }
  return count;
}

/** Returns the last recurrence in the counted range, or null when none are due. */
export function lastRecurringLocalDateTimeThrough(previousLocalDateTime: string, recurrence: ScheduleRecurrence,
  throughLocalDateTime: string): string | null {
  const previous = parseLocalDateTime(previousLocalDateTime);
  const through = parseLocalDateTime(throughLocalDateTime);
  const normalized = normalizeScheduleRecurrence(recurrence);
  const previousEpoch = wallClockEpoch(previous);
  const throughEpoch = wallClockEpoch(through);
  if (throughEpoch <= previousEpoch) return null;

  const throughMidnight = Date.UTC(through.year, through.month - 1, through.day);
  const cutoffMidnight = through.hour * 60 + through.minute < previous.hour * 60 + previous.minute
    ? throughMidnight - localDayMs : throughMidnight;
  for (let offset = 0; offset <= 7; offset++) {
    const candidate = partsAtWallClockEpoch(cutoffMidnight - offset * localDayMs, previous.hour, previous.minute);
    const candidateEpoch = wallClockEpoch(candidate);
    if (candidateEpoch <= previousEpoch) return null;
    if (normalized.frequency === 'daily' || normalized.weekdays.includes(isoWeekday(candidate))) return localDateTime(candidate);
  }
  return null;
}

/**
 * Resolves one recurrence occurrence. A DST-gap date is reported explicitly so
 * callers can persist a skipped occurrence and advance without inventing an instant.
 */
export function resolveRecurringScheduleOccurrence(localDateTime: string, timeZone: string,
  disambiguation?: ScheduleDisambiguation): RecurringScheduleOccurrenceResolution {
  try {
    return { kind: 'resolved', dueAt: resolveScheduleInstant(localDateTime, timeZone, disambiguation) };
  } catch (error) {
    if (error instanceof Error && error.message === 'SCHEDULE_LOCAL_TIME_DOES_NOT_EXIST') {
      return { kind: 'gap', localDateTime };
    }
    throw error;
  }
}

/** Converts a canonical UTC instant to the local calendar minute used by a recurrence rule. */
export function scheduleLocalDateTimeAt(instantIso: string, timeZone: string): string {
  if (typeof instantIso !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(instantIso)) {
    throw new Error('INVALID_SCHEDULE_INSTANT');
  }
  const instant = new Date(instantIso);
  if (!Number.isFinite(instant.getTime()) || instant.toISOString() !== instantIso) throw new Error('INVALID_SCHEDULE_INSTANT');
  validateScheduleTimeZone(timeZone);
  return localDateTime(zonedParts(instant.getTime(), timeZone));
}

/**
 * Returns the local cutoff for a recurring wall-clock time, accounting for
 * the repeated hour when local clock ordering differs from instant ordering.
 * A nonexistent occurrence retains the ordinary wall-clock cutoff so it can
 * be accounted for as a skipped calendar occurrence.
 */
export function recurringScheduleCutoffAt(instantIso: string, timeZone: string, occurrenceLocalDateTime: string,
  disambiguation: ScheduleDisambiguation): string {
  const localNow = scheduleLocalDateTimeAt(instantIso, timeZone);
  const now = parseLocalDateTime(localNow);
  const occurrence = parseLocalDateTime(occurrenceLocalDateTime);
  const today = localDateTime({ ...now, hour: occurrence.hour, minute: occurrence.minute });
  const resolution = resolveRecurringScheduleOccurrence(today, timeZone, disambiguation);
  if (resolution.kind === 'gap') return localNow;
  if (Date.parse(resolution.dueAt) <= Date.parse(instantIso)) return localNow < today ? today : localNow;
  if (localNow < today) return localNow;
  // The clock has passed this wall time in the first fold, but its selected
  // later instant is still in the future. Keep it eligible for the next poll.
  const before = wallClockEpoch({ ...now, hour: occurrence.hour, minute: occurrence.minute }) - 60_000;
  return localDateTime(partsAtWallClockEpoch(before, new Date(before).getUTCHours(), new Date(before).getUTCMinutes()));
}

function validateScheduleTimeZone(timeZone: string): void {
  if (typeof timeZone !== 'string' || !timeZone.trim() || timeZone.length > 128 || /[\x00-\x20\x7f]/.test(timeZone)) {
    throw new Error('INVALID_SCHEDULE_TIME_ZONE');
  }
  let formatter: Intl.DateTimeFormat;
  try { formatter = new Intl.DateTimeFormat('en-US', { timeZone }); }
  catch { throw new Error('INVALID_SCHEDULE_TIME_ZONE'); }
  if (formatter.resolvedOptions().timeZone === undefined) throw new Error('INVALID_SCHEDULE_TIME_ZONE');
}

/**
 * Resolves an ISO local wall-clock time against an IANA timezone. DST gaps are
 * rejected. Repeated wall-clock times require an explicit earlier/later choice.
 */
export function resolveScheduleInstant(localDateTime: string, timeZone: string,
  disambiguation?: ScheduleDisambiguation): string {
  const local = parseLocalDateTime(localDateTime);
  validateScheduleTimeZone(timeZone);

  const target = wallClockEpoch(local);
  const offsets = new Set<number>();
  for (let instant = target - 36 * 60 * 60_000; instant <= target + 36 * 60 * 60_000; instant += 3 * 60 * 60_000) {
    const represented = zonedParts(instant, timeZone);
    offsets.add(wallClockEpoch(represented) - Math.floor(instant / 60_000) * 60_000);
  }
  const matches = [...offsets]
    .map(offset => target - offset)
    .filter(instant => sameParts(zonedParts(instant, timeZone), local))
    .sort((left, right) => left - right);
  if (matches.length === 0) throw new Error('SCHEDULE_LOCAL_TIME_DOES_NOT_EXIST');
  if (matches.length > 1 && disambiguation === undefined) throw new Error('SCHEDULE_DST_DISAMBIGUATION_REQUIRED');
  const selected = disambiguation === 'later' ? matches[matches.length - 1]! : matches[0]!;
  return new Date(selected).toISOString();
}
