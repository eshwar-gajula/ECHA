import type { ActivityEvent } from './activity-center';

/** Only announce newly arrived visible updates during a connected, unpaused timeline. */
export function nextActivityAnnouncement(previousSequence: number | null, events: readonly ActivityEvent[],
  visible: readonly ActivityEvent[], live: boolean): { sequence: number | null; event: ActivityEvent | null } {
  const newest = events.reduce<number | null>((max, event) => max === null ? event.sequence : Math.max(max, event.sequence), previousSequence);
  if (!live || previousSequence === null) return { sequence: newest ?? (live ? 0 : null), event: null };
  const event = visible.filter(item => item.sequence > previousSequence)
    .reduce<ActivityEvent | null>((latest, item) => !latest || item.sequence > latest.sequence ? item : latest, null);
  return { sequence: newest, event };
}
