import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';

test('search API requires consent and scoped privacy before contacting the configured provider', async () => {
  let calls = 0;
  const server = createServer(async (req, res) => {
    calls++;
    assert.equal(req.url, '/search'); assert.equal(req.method, 'POST');
    let body = ''; for await (const chunk of req) body += String(chunk);
    assert.equal(new URLSearchParams(body).get('q'), 'latency');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ results: [{ url: 'https://nodejs.org/api/https.html', title: 'HTTPS', content: 'Reference' }] }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const previous = process.env.ECHA_SEARXNG_ORIGIN;
  process.env.ECHA_SEARXNG_ORIGIN = `http://127.0.0.1:${address.port}`;
  const store = new Store(':memory:'), project = store.createProject('Search'), privateProject = store.createProject('Private');
  store.setProjectPrivacyPolicy(privateProject.id, 0, 'local-only');
  const token = 'search-test-token-000000000000000000000000';
  const app = createApi(store, token);
  const send = (id: string, body: unknown) => app.request(`/v1/projects/${id}/research/search`, { method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    assert.equal((await app.request(`/v1/projects/${project.id}/research/search`, { method: 'POST' })).status, 401);
    assert.equal((await send(project.id, { query: 'latency', consent: false })).status, 400);
    assert.equal((await send(privateProject.id, { query: 'latency', consent: true })).status, 403);
    assert.equal(calls, 0);
    const response = await send(project.id, { query: 'latency', consent: true });
    assert.equal(response.status, 200);
    assert.equal((await response.json() as { results: Array<{ title: string }> }).results[0]?.title, 'HTTPS');
    assert.equal(calls, 1);
  } finally {
    app.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_SEARXNG_ORIGIN; else process.env.ECHA_SEARXNG_ORIGIN = previous;
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
