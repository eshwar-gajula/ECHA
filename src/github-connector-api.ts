import { Hono } from 'hono';
import type { Store } from './storage.js';
import { GitHubConnector, GitHubConnectorError } from './github-connector.js';

/** Mount behind the authenticated /v1 gateway. No credentials are accepted over HTTP. */
export function createGitHubConnectorApi(store: Pick<Store, 'getProject' | 'getProjectPrivacyPolicy'>, connector = new GitHubConnector(store)) {
  const app = new Hono();
  const failure = (error: unknown) => {
    const code = error instanceof GitHubConnectorError ? error.code : 'GITHUB_UNAVAILABLE';
    const status = code === 'PROJECT_NOT_FOUND' ? 404 : code === 'GITHUB_NOT_CONNECTED' || code === 'GITHUB_AUTH_FAILED' || code === 'GITHUB_LOCAL_ONLY' ? 403 :
      code === 'GITHUB_RATE_LIMITED' ? 429 : code === 'GITHUB_INVALID_PAGE' ? 400 :
      ['GITHUB_NOT_CONFIGURED', 'GITHUB_ALREADY_CONNECTED', 'GITHUB_BUSY', 'GITHUB_CAPACITY'].includes(code) ? 409 : 503;
    return { code, status, ...(error instanceof GitHubConnectorError && error.retryAt ? { retryAt: error.retryAt } : {}) };
  };
  app.use('*', async (c, next) => { c.header('cache-control', 'private, no-store'); await next(); });
  app.get('/v1/projects/:projectId/connectors/github', c => {
    if (new URL(c.req.url).search) return c.json({ error: 'INVALID_CONNECTOR_REQUEST' }, 400);
    try { return c.json(connector.status(c.req.param('projectId'))); }
    catch (error) { const f = failure(error); return c.json({ error: f.code }, f.status as 404); }
  });
  app.post('/v1/projects/:projectId/connectors/github/connect', async c => {
    const body: unknown = await c.req.json().catch(() => null);
    if (new URL(c.req.url).search || !body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length) {
      return c.json({ error: 'INVALID_CONNECTOR_REQUEST' }, 400);
    }
    try { return c.json(await connector.connect(c.req.param('projectId'), c.req.raw.signal)); }
    catch (error) { const f = failure(error); return c.json({ error: f.code, retryAt: f.retryAt }, f.status as 503); }
  });
  app.delete('/v1/projects/:projectId/connectors/github', c => {
    if (new URL(c.req.url).search) return c.json({ error: 'INVALID_CONNECTOR_REQUEST' }, 400);
    try { return c.json(connector.disconnect(c.req.param('projectId'))); }
    catch (error) { const f = failure(error); return c.json({ error: f.code }, f.status as 404); }
  });
  app.get('/v1/projects/:projectId/connectors/github/repositories', async c => {
    const query = new URL(c.req.url).searchParams;
    if ([...query.keys()].some(key => key !== 'page') || query.getAll('page').length > 1 ||
        (query.has('page') && !/^[1-9][0-9]{0,3}$/u.test(query.get('page')!))) return c.json({ error: 'GITHUB_INVALID_PAGE' }, 400);
    try { return c.json(await connector.repositories(c.req.param('projectId'), Number(query.get('page') ?? '1'), c.req.raw.signal)); }
    catch (error) { const f = failure(error); return c.json({ error: f.code, retryAt: f.retryAt }, f.status as 503); }
  });
  return { app, dispose: () => connector.dispose() };
}
