import { useLayoutEffect, useRef, useState } from 'react';
import type { createApi } from '../api';
import { shouldRestoreConfirmationFocus } from './inbox-focus';

type Client = ReturnType<typeof createApi>;
type Receipt = { projectId: string; eventId: string; state: 'pending' | 'cleaned' | 'conflict' };

export function NotificationReceiptSettings({ client }: { client: Client | null }) {
  const [receipts, setReceipts] = useState<Receipt[] | null>(null);
  const [target, setTarget] = useState<Receipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const group = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const restore = useRef(false);
  useLayoutEffect(() => {
    if (target && !busy && shouldRestoreConfirmationFocus(document.activeElement, opener.current, group.current, document.body)) {
      cancel.current?.focus();
    }
    if (!target && restore.current) {
      restore.current = false;
      const trigger = opener.current;
      opener.current = null;
      if (shouldRestoreConfirmationFocus(document.activeElement, trigger, group.current, document.body)) {
        (trigger?.isConnected ? trigger : heading.current)?.focus();
      }
    }
  }, [target, busy]);
  function closeConfirmation() {
    restore.current = true;
    setTarget(null);
  }
  async function refresh() {
    if (!client || busy) return;
    setBusy(true); setMessage(''); setError(''); setTarget(null); opener.current = null;
    try { setReceipts((await client.orphanNotificationReceipts()).receipts); }
    catch { setError('Could not load orphaned receipt records. Try again.'); }
    finally { setBusy(false); }
  }
  async function remove() {
    if (!client || !target || busy) return;
    setBusy(true); setMessage(''); setError('');
    try {
      const result = await client.cleanNotificationLocalReceipt(target.projectId, target.eventId);
      setReceipts(current => current?.flatMap(item => item.projectId === target.projectId && item.eventId === target.eventId
        ? result.state === 'cleaned' ? [] : [{ ...item, state: 'conflict' as const }] : [item]) ?? null);
      setMessage(result.state === 'cleaned' ? 'Managed receipt removed.' : 'The file differs from the recorded receipt and was preserved.');
      closeConfirmation();
    } catch { setError('Cleanup could not be confirmed. Refresh before retrying.'); }
    finally { setBusy(false); }
  }
  return <section className="inspector-section" aria-labelledby="orphan-receipts-title">
    <h3 id="orphan-receipts-title" ref={heading} tabIndex={-1}>Orphaned notification receipts</h3>
    <p>Review managed receipts retained after a project was deleted. Cleanup checks the recorded hash and preserves changed files.</p>
    <button type="button" className="text-button" disabled={!client || busy} onClick={() => void refresh()}>Find orphaned receipts</button>
    {receipts && (receipts.length ? <ul>{receipts.map(item => <li key={`${item.projectId}:${item.eventId}`}>
      <p>Project {item.projectId} · Receipt {item.eventId} · {item.state}</p>
      <button type="button" className="text-button" disabled={busy} aria-label={`Review cleanup for receipt ${item.eventId}`}
        onClick={event => { opener.current = event.currentTarget; setTarget(item); }}>Review cleanup</button>
    </li>)}</ul> : <p role="status">No orphaned receipts found.</p>)}
    {target && <div ref={group} role="group" aria-label="Confirm orphan receipt cleanup" onKeyDown={event => {
      if (event.key === 'Escape' && !busy) { event.preventDefault(); event.stopPropagation(); closeConfirmation(); }
    }}>
      <p>Remove this managed receipt if its contents still match?</p>
      <button type="button" ref={cancel} disabled={busy} onClick={closeConfirmation}>Cancel</button>{' '}
      <button type="button" disabled={busy} onClick={() => void remove()}>Confirm removal</button>
    </div>}
    {message && <p role="status" aria-live="polite">{message}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
