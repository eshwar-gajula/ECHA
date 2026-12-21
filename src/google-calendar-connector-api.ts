import { Hono } from 'hono';
import type { Store } from './storage.js';
import { CalendarConnectorError, GoogleCalendarConnector } from './google-calendar-connector.js';

/** Mount behind the authenticated project API. Tokens are never accepted over HTTP. */
export function createGoogleCalendarConnectorApi(store: Pick<Store, 'getProject' | 'getProjectPrivacyPolicy'>,
  connector = new GoogleCalendarConnector(store)) {
  const app = new Hono();
  app.use('*', async (c, next) => { c.header('cache-control', 'private, no-store'); await next(); });
  const failure = (error: unknown) => {
    const code = error instanceof CalendarConnectorError ? error.code : 'CALENDAR_UNAVAILABLE';
    const status = code === 'PROJECT_NOT_FOUND' ? 404 :
      ['CALENDAR_LOCAL_ONLY', 'CALENDAR_NOT_CONNECTED', 'CALENDAR_AUTH_FAILED', 'CALENDAR_FORBIDDEN'].includes(code) ? 403 :
      code === 'CALENDAR_INVALID_PAGE' ? 400 : code === 'CALENDAR_RATE_LIMITED' ? 429 :
      ['CALENDAR_NOT_CONFIGURED', 'CALENDAR_ALREADY_CONNECTED', 'CALENDAR_BUSY', 'CALENDAR_CAPACITY', 'CALENDAR_OAUTH_REJECTED'].includes(code) ? 409 : 503;
    return { code, status, ...(error instanceof CalendarConnectorError && error.retryAt ? { retryAt: error.retryAt } : {}) };
  };
  app.get('/v1/projects/:projectId/connectors/google-calendar', c => {
    if (new URL(c.req.url).search) return c.json({ error: 'INVALID_CONNECTOR_REQUEST' }, 400);
    try { return c.json(connector.status(c.req.param('projectId'))); }
    catch (error) { const f = failure(error); return c.json({ error: f.code }, f.status as 404); }
  });
  app.post('/v1/projects/:projectId/connectors/google-calendar/connect', async c => {
    const body: unknown = await c.req.json().catch(() => null);
    if (new URL(c.req.url).search || !body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length) {
      return c.json({ error: 'INVALID_CONNECTOR_REQUEST' }, 400);
    }
    try { return c.json(await connector.connect(c.req.param('projectId'), c.req.raw.signal)); }
    catch (error) { const f = failure(error); return c.json({ error: f.code, retryAt: f.retryAt }, f.status as 503); }
  });
  app.delete('/v1/projects/:projectId/connectors/google-calendar', c => {
    if (new URL(c.req.url).search) return c.json({ error: 'INVALID_CONNECTOR_REQUEST' }, 400);
    try { return c.json(connector.disconnect(c.req.param('projectId'))); }
    catch (error) { const f = failure(error); return c.json({ error: f.code }, f.status as 404); }
  });
  app.post('/v1/projects/:projectId/connectors/google-calendar/revoke', async c => {
    const body: unknown = await c.req.json().catch(() => null);
    if (new URL(c.req.url).search || !body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).length !== 1 || !('confirmGrantRevocation' in body) || body.confirmGrantRevocation !== true) {
      return c.json({ error: 'INVALID_CONNECTOR_REQUEST' }, 400);
    }
    try { return c.json(await connector.revoke(c.req.param('projectId'), c.req.raw.signal)); }
    catch (error) { const f = failure(error); return c.json({ error: f.code }, f.status as 503); }
  });
  app.get('/v1/projects/:projectId/connectors/google-calendar/events', async c => {
    const query = new URL(c.req.url).searchParams;
    if ([...query.keys()].some(key => key !== 'page') || query.getAll('page').length > 1 ||
        (query.has('page') && !/^(?:[1-9]|10)$/u.test(query.get('page')!))) return c.json({ error: 'CALENDAR_INVALID_PAGE' }, 400);
    try { return c.json(await connector.events(c.req.param('projectId'), Number(query.get('page') ?? '1'), c.req.raw.signal)); }
    catch (error) { const f = failure(error); return c.json({ error: f.code, retryAt: f.retryAt }, f.status as 503); }
  });
  return { app, dispose: () => connector.dispose() };
}
