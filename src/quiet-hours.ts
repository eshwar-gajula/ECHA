import { resolveScheduleInstant } from './schedule-time.js';

export type QuietHours = { start: string; end: string; timeZone: string };

function parseClock(value: string): number {
  if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value)) throw new Error('INVALID_QUIET_HOURS');
  const [hour, minute] = value.split(':').map(Number);
  return hour! * 60 + minute!;
}

function localClock(value: string, timeZone: string): { date: string; minute: number } {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    formatter.format(new Date(value));
  } catch { throw new Error('INVALID_QUIET_HOURS_TIME_ZONE'); }
  const parts = Object.fromEntries(formatter.formatToParts(new Date(value)).map(part => [part.type, part.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const hour = Number(parts.hour); const minute = Number(parts.minute);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(hour) || !Number.isInteger(minute)) {
    throw new Error('INVALID_QUIET_HOURS_TIME_ZONE');
  }
  return { date, minute: hour * 60 + minute };
}

function addLocalMinutes(date: string, minute: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const dayShift = Math.floor(minute / 1_440);
  const withinDay = ((minute % 1_440) + 1_440) % 1_440;
  const shiftedDate = new Date(Date.UTC(year!, month! - 1, day! + dayShift));
  const localDate = `${String(shiftedDate.getUTCFullYear()).padStart(4, '0')}-${String(shiftedDate.getUTCMonth() + 1).padStart(2, '0')}-${String(shiftedDate.getUTCDate()).padStart(2, '0')}`;
  const hour = String(Math.floor(withinDay / 60)).padStart(2, '0');
  const minutes = String(withinDay % 60).padStart(2, '0');
  return `${localDate}T${hour}:${minutes}`;
}

/** Return when an in-app notification may be surfaced, honoring a local wall-clock quiet window. */
export function notificationAvailableAt(now: string, quietHours: QuietHours | null): string {
  return availableAfterQuietHours(now, quietHours, 0);
}

function availableAfterQuietHours(now: string, quietHours: QuietHours | null, attempts: number): string {
  if (attempts > 3) throw new Error('QUIET_HOURS_END_UNRESOLVABLE');
  const nowMs = Date.parse(now);
  if (!Number.isFinite(nowMs)) throw new Error('INVALID_QUIET_HOURS_INSTANT');
  const instant = new Date(nowMs).toISOString();
  if (!quietHours) return instant;
  const timeZone = quietHours.timeZone;

  const start = parseClock(quietHours.start);
  const end = parseClock(quietHours.end);
  if (start === end) throw new Error('INVALID_QUIET_HOURS');
  const local = localClock(instant, quietHours.timeZone);
  const inQuietHours = start < end
    ? local.minute >= start && local.minute < end
    : local.minute >= start || local.minute < end;
  if (!inQuietHours) return instant;

  const crossesMidnight = start > end && local.minute >= start;
  const endDate = crossesMidnight ? addLocalMinutes(local.date, 1_440).slice(0, 10) : local.date;
  function resolveEnd(shift: number): string | undefined {
    const localEnd = addLocalMinutes(endDate, end + shift);
    try {
      const resolved = resolveScheduleInstant(localEnd, timeZone, 'later');
      if (Date.parse(resolved) > nowMs) return resolved;
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'SCHEDULE_LOCAL_TIME_DOES_NOT_EXIST') throw error;
    }
    return undefined;
  }
  // Some timezone changes skip an entire local day. Probe hourly to bound
  // expensive timezone resolution, then find the first valid minute in the gap.
  const immediate = resolveEnd(0);
  if (immediate) return immediate;
  for (let high = 60; high <= 1_620; high += 60) {
    const candidate = resolveEnd(high);
    if (!candidate) continue;
    let low = high - 60;
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      if (resolveEnd(middle)) high = middle;
      else low = middle;
    }
    const firstValid = resolveEnd(high) ?? candidate;
    // A skipped local date can land inside the next day's quiet window.
    // Re-evaluate that window before making the notification available.
    return availableAfterQuietHours(firstValid, quietHours, attempts + 1);
  }
  throw new Error('QUIET_HOURS_END_UNRESOLVABLE');
}
