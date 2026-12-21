import type { ActivityEvent } from './activity-center';

/** Freeze the loaded timeline while project state and the live connection continue updating. */
export function pauseActivityTimeline(events: readonly ActivityEvent[]) {
  return { events: [...events], lastSequence: events.reduce((max, event) => Math.max(max, event.sequence), -1) };
}

/** Count only updates actually present in the loaded feed. */
export function pendingActivityCount(events: readonly ActivityEvent[], lastSequence: number): number {
  return new Set(events.filter(event => event.sequence > lastSequence).map(event => event.sequence)).size;
}
