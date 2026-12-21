import { useEffect, useRef, type ReactNode } from 'react';
import type { ActivityEvent } from './activity-center';

/** Keep the list available immediately and load animation support only for populated activity. */
export function HomeActivityList({ events, renderEvent }: {
  events: readonly ActivityEvent[];
  renderEvent: (event: ActivityEvent) => ReactNode;
}) {
  const rows = useRef(new Map<string, HTMLLIElement>());
  const previousIds = useRef(new Set<string>());
  const ids = JSON.stringify(events.map(event => event.id));
  useEffect(() => {
    const current = new Set<string>(JSON.parse(ids) as string[]);
    const added = [...current].filter(id => !previousIds.current.has(id));
    previousIds.current = current;
    if (!added.length || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let cancelled = false;
    const cleanup: Array<() => void> = [];
    void import('motion/mini').then(({ animate }) => {
      if (cancelled || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      for (const id of added) {
        const row = rows.current.get(id);
        if (!row) continue;
        const animation = animate(row, { opacity: [0, 1], transform: ['translateY(-4px)', 'translateY(0px)'] },
          { duration: 0.18, ease: 'easeOut' });
        cleanup.push(() => { animation.stop(); row.style.removeProperty('opacity'); row.style.removeProperty('transform'); });
      }
    }).catch(() => { /* Activity remains visible if animation loading fails. */ });
    return () => {
      cancelled = true;
      for (const stop of cleanup) stop();
    };
  }, [ids]);
  return <ol className="home-event-list">{events.map(event => <li key={event.id} ref={node => {
    if (node) rows.current.set(event.id, node);
    else rows.current.delete(event.id);
  }}>{renderEvent(event)}</li>)}</ol>;
}
