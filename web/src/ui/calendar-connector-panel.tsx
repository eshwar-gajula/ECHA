import { useEffect, useRef, useState } from 'react';
import { ApiError, type createApi, type CalendarConnectorStatus, type CalendarEventPage } from '../api';
import { Button } from './button';

type Props = { projectId: string; client: ReturnType<typeof createApi> | null };

/** Calendar all-day end dates are exclusive and must not be shifted by the viewer's time zone. */
export function calendarEventTimeLabel(event: CalendarEventPage['events'][number], locale?: string): string {
  const dateOnly = (value: string) => {
    const date = new Date(value + 'T00:00:00Z');
    return /^\d{4}-\d\d-\d\d$/u.test(value) && Number.isFinite(date.getTime())
      ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(date) : null;
  };
  const timed = (value: string) => {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date) : null;
  };
  if (event.allDay) {
    const start = dateOnly(event.start);
    if (!start) return 'Date unavailable · All day';
    if (!event.end || !dateOnly(event.end) || event.end <= event.start) return `${start} · All day`;
    const lastDay = new Date(Date.parse(event.end + 'T00:00:00Z') - 86_400_000).toISOString().slice(0, 10);
    return lastDay === event.start ? `${start} · All day` : `${start} – ${dateOnly(lastDay)} · All day`;
  }
  const start = timed(event.start), end = event.end ? timed(event.end) : null;
  return start ? end ? `${start} – ${end}` : start : 'Time unavailable';
}

export function CalendarConnectorPanel(props: Props) {
  return <CalendarConnectorContent key={props.projectId} {...props} />;
}

function CalendarConnectorContent({ projectId, client }: Props) {
  const [status, setStatus] = useState<CalendarConnectorStatus | null>(null);
  const [events, setEvents] = useState<CalendarEventPage | null>(null);
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useRef<AbortController | null>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!client) return;
    const controller = new AbortController();
    current.current = controller;
    setBusy(true);
    void client.calendarConnector(projectId, controller.signal).then(result => {
      if (!controller.signal.aborted) setStatus(result);
    }).catch(() => {
      if (!controller.signal.aborted) setError('Calendar status could not be loaded.');
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => { controller.abort(); current.current?.abort(); };
  }, [client, projectId]);
  async function run(operation: (signal: AbortSignal) => Promise<void>) {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setBusy(true); setError(null);
    try { await operation(controller.signal); }
    catch (problem) {
      if (controller.signal.aborted) return;
      const code = problem instanceof ApiError ? problem.code : '';
      if (['CALENDAR_LOCAL_ONLY', 'CALENDAR_AUTH_FAILED', 'CALENDAR_NOT_CONNECTED', 'CALENDAR_NOT_CONFIGURED'].includes(code)) {
        setEvents(null); setStatus(null); setConsent(false);
      }
      setError(code === 'CALENDAR_RATE_LIMITED' ? 'Google has rate-limited requests. Try again later.' :
        code === 'CALENDAR_AUTH_FAILED' || code === 'CALENDAR_OAUTH_REJECTED' ? 'Google rejected the credential. Check the local OAuth configuration and reconnect.' :
        'The calendar request could not be completed. Refresh status or try again.');
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }
  const refresh = () => { if (client) void run(async signal => {
    const result = await client.calendarConnector(projectId, signal);
    if (!signal.aborted) { setStatus(result); if (!result.connected) setEvents(null); }
  }); };
  const connect = () => { if (client && consent) void run(async signal => {
    const result = await client.connectCalendar(projectId, signal);
    if (!signal.aborted) { setStatus(result); setConsent(false); setEvents(null); }
  }); };
  const disconnect = () => { if (client) void run(async signal => {
    await client.disconnectCalendar(projectId, signal);
    if (!signal.aborted) { setStatus(current => current ? { ...current, connected: false, expiresAt: undefined } : current); setEvents(null); }
  }); };
  const revoke = () => { if (client && confirmRevoke) void run(async signal => {
    await client.revokeCalendarGrant(projectId, signal);
    const result = await client.calendarConnector(projectId, signal);
    if (!signal.aborted) { setStatus(result); setEvents(null); setConsent(false); setConfirmRevoke(false); }
  }); };
  const load = (page: number) => { if (client) void run(async signal => {
    const result = await client.calendarEvents(projectId, page, signal);
    if (!signal.aborted) {
      setEvents(result);
      requestAnimationFrame(() => { if (!signal.aborted) resultsHeading.current?.focus(); });
    }
  }); };
  return <section className="apps-section" aria-labelledby="calendar-connector-title">
    <div className="apps-section-heading"><div><p className="apps-eyebrow">EXTERNAL SERVICE</p><h2 id="calendar-connector-title" tabIndex={-1}>Google Calendar</h2></div>
      <span className={`app-status ${busy && !status ? 'checking' : status?.connected ? 'enabled' : 'disabled'}`} role="status">
        {busy && !status ? 'Checking' : status?.connected ? 'Connected' : status?.configured ? 'Disconnected' : status ? 'Not configured' : 'Unknown'}
      </span></div>
    <article className="browser-connection-card">
      <h3>Upcoming events</h3>
      <p>Read the next seven days of your primary calendar. Access expires after 15 minutes or when the configured token expires.</p>
      {!client && <p role="status">Connect to the ECHA server to check this integration.</p>}
      {status && !status.configured && <p>Configure a calendar read-only OAuth grant or a short-lived access token on the server. See the connector setup documentation.</p>}
      {status?.privacy === 'local-only' && <p role="note">This project is local-only. Calendar access requires cloud-assisted privacy.</p>}
      {status?.expiresAt && <p>Access expires {new Date(status.expiresAt).toLocaleString()}.</p>}
      {status?.retryAt && <p>Requests can resume after {new Date(status.retryAt).toLocaleString()}.</p>}
      {error && <p role="alert" className="apps-error">{error}</p>}
      {client && <Button variant="outline" disabled={busy} onClick={refresh}>Refresh calendar status</Button>}
      {status?.configured && status.privacy === 'cloud-assisted' && !status.connected && <>
        <label><input type="checkbox" checked={consent} disabled={busy} onChange={event => setConsent(event.target.checked)} /> I agree to verify the configured credential with Google and allow read-only access for this project.</label>
        <Button variant="outline" disabled={busy || !consent} onClick={connect}>Connect Google Calendar</Button>
      </>}
      {status?.connected && <>
        <Button variant="outline" disabled={busy} onClick={() => load(1)}>List upcoming events</Button>
        <Button variant="outline" disabled={busy} onClick={disconnect}>Disconnect calendar</Button>
      </>}
      {status?.canRevokeGrant && status.privacy === 'cloud-assisted' && <>
        <Button variant="ghost" disabled={busy} aria-expanded={confirmRevoke} onClick={() => setConfirmRevoke(value => !value)}>Revoke Google grant</Button>
        {confirmRevoke && <div role="group" aria-label="Confirm Google grant revocation">
          <p role="alert">Revoking this grant can remove access for other clients in the same Google Cloud project. This affects every ECHA session using the configured grant.</p>
          <Button variant="destructive" disabled={busy} onClick={revoke}>Confirm grant revocation</Button>
          <Button variant="outline" disabled={busy} onClick={() => setConfirmRevoke(false)}>Cancel revocation</Button>
        </div>}
      </>}
      {busy && <p role="status">Working…</p>}
      {events && <section aria-labelledby="calendar-events-title" aria-busy={busy}>
        <h4 id="calendar-events-title" ref={resultsHeading} tabIndex={-1}>Upcoming events · Page {events.page}</h4>
        <p>Window <time dateTime={events.windowStart}>{new Date(events.windowStart).toLocaleString()}</time> to <time dateTime={events.windowEnd}>{new Date(events.windowEnd).toLocaleString()}</time>. Timed events use your device’s time zone.</p>
        {events.events.length ? <ul aria-label="Calendar events">{events.events.map(event => <li key={event.id}>
          <strong>{event.title}</strong> · <span>{calendarEventTimeLabel(event)}</span>
        </li>)}</ul> : <p role="status">No upcoming events on this page.</p>}
        <nav aria-label="Calendar event pages">
          {events.page > 1 && <Button variant="outline" disabled={busy} onClick={() => load(events.page - 1)}>Previous events page</Button>}
          {events.nextPage && <Button variant="outline" disabled={busy} onClick={() => load(events.nextPage!)}>Next events page</Button>}
        </nav>
        {events.truncated && <p>Additional events were omitted after the page limit.</p>}
      </section>}
    </article>
  </section>;
}
