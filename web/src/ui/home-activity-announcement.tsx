import { useEffect, useRef, useState } from 'react';
import type { ActivityEvent } from './activity-center';
import { activityEventLabel } from './activity-events';

/** Announce only newly delivered events after the initial project history is loaded. */
export function newHomeActivity(previous: ReadonlySet<string>, events: readonly ActivityEvent[]): string {
  const added = events.filter(event => !previous.has(event.id)).sort((a, b) => b.sequence - a.sequence);
  const latest = added[0];
  if (!latest) return '';
  const label = activityEventLabel(latest.type, latest.payload);
  return added.length === 1 ? `New activity: ${label}.` : `${added.length} new activity updates. Latest: ${label}.`;
}

export type HomeAnnouncement = { sequence: number; text: string };

/** A distinct sequence also replaces the live-region child when labels repeat. */
export function homeAnnouncementSince(sequence: number, events: readonly ActivityEvent[]): HomeAnnouncement | null {
  const fresh = events.filter(event => event.sequence > sequence);
  if (fresh.length === 0) return null;
  const text = newHomeActivity(new Set(), fresh);
  return text ? { sequence: Math.max(...fresh.map(event => event.sequence)), text } : null;
}

export function HomeActivityAnnouncement({ events, loading }: { events: readonly ActivityEvent[]; loading: boolean }) {
  const latestSequence = useRef<number | null>(null);
  const [announcement, setAnnouncement] = useState<HomeAnnouncement | null>(null);
  useEffect(() => {
    if (loading) return;
    const newest = Math.max(0, ...events.map(event => event.sequence));
    if (latestSequence.current !== null) {
      const message = homeAnnouncementSince(latestSequence.current, events);
      if (message) setAnnouncement(message);
    }
    latestSequence.current = Math.max(latestSequence.current ?? 0, newest);
  }, [events, loading]);
  return <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement && <span key={announcement.sequence}>{announcement.text}</span>}</span>;
}
