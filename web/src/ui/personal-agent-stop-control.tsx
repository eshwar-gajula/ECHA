import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from './button';

/** Confirm stopping future automation before invoking the scoped mutation. */
export function PersonalAgentStopControl({ kind, name, pending, onConfirm }: {
  kind: 'schedule' | 'trigger'; name: string; pending: boolean; onConfirm: () => Promise<boolean>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [failed, setFailed] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null), cancel = useRef<HTMLButtonElement>(null);
  const group = useRef<HTMLDivElement>(null);
  const restore = useRef(false);
  const action = kind === 'schedule' ? 'Disable schedule' : 'Revoke trigger';
  useLayoutEffect(() => {
    if (confirming) cancel.current?.focus();
    else if (restore.current) { restore.current = false; trigger.current?.focus(); }
  }, [confirming]);
  function close() { restore.current = true; setConfirming(false); setFailed(false); }
  async function confirm() {
    if (pending) return;
    setFailed(false);
    const cardHeading = group.current?.closest('article')?.querySelector<HTMLElement>('h3');
    const hadFocus = group.current?.contains(document.activeElement);
    try { if (await onConfirm()) {
      setConfirming(false);
      // The stopped control disappears when the refreshed card is rendered.
      if (hadFocus) window.requestAnimationFrame(() => {
        if (document.activeElement === document.body || group.current?.contains(document.activeElement)) cardHeading?.focus();
      });
      return;
    } } catch { /* Keep confirmation available for retry. */ }
    setFailed(true);
  }
  return confirming ? <div ref={group} role="group" aria-label={`${action} for ${name}`} onKeyDown={event => {
    if (event.key === 'Escape' && !pending) { event.preventDefault(); event.stopPropagation(); close(); }
  }}>
    <p>{kind === 'schedule' ? 'Stop future occurrences? Tasks already created remain in history.' : 'Stop watching this event? Queued follow-up work is stopped and active triggered work may be cancelled.'}</p>
    <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => void confirm()}>{pending ? 'Stopping…' : `Confirm ${action.toLowerCase()}`}</Button>{' '}
    <Button ref={cancel} type="button" size="sm" variant="outline" disabled={pending} onClick={close}>Keep {kind}</Button>
    {failed && <p role="alert">Could not confirm the change. Refresh the list before retrying if the connection was interrupted.</p>}
  </div> : <Button ref={trigger} type="button" size="sm" variant="outline" disabled={pending} aria-label={`${action}: ${name}`}
    onClick={() => { setFailed(false); setConfirming(true); }}>{action}</Button>;
}
