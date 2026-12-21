import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { Value } from 'typebox/value';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { diversifyResearchOrigins, researchMultiSearchResponse, searchResearchQueries } from '../src/research-multi-search.js';
import { Store } from '../src/storage.js';

test('origin diversification preserves rank within each origin and fills remaining slots', () => {
  const ranked = ['https://a.org/1', 'https://a.org/2', 'https://a.org/3', 'https://b.org/1', 'https://c.org/1', 'https://b.org/2']
    .map((url, rank) => ({ url, rank }));
  assert.deepEqual(diversifyResearchOrigins(ranked, 5).map(item => item.rank), [0, 3, 4, 1, 5]);
  assert.deepEqual(diversifyResearchOrigins(ranked.slice(0, 3), 2).map(item => item.rank), [0, 1]);
  assert.throws(() => diversifyResearchOrigins([{ url: 'http://localhost/private' }], 1), /INVALID_RESEARCH_SEARCH_RESULT/u);
  assert.throws(() => diversifyResearchOrigins(ranked, 0), /INVALID_RESEARCH_SEARCH_LIMIT/u);
});

test('deep search retains independent origin leads when one origin dominates the top ranks', async () => {
  const results = Array.from({ length: 10 }, (_, i) => ({ url: `https://a.org/page-${i}`, title: `A ${i}` }));
  let calls = 0;
  const response = await searchResearchQueries('project', ['first', 'second', 'third'], true, {
    origin: 'http://127.0.0.1:1234', projectPrivacy: () => 'cloud-assisted',
    fetch: async (_input, init) => {
      calls++;
      const query = new URLSearchParams(String(init?.body)).get('q');
      return Response.json({ results: query === 'third'
        ? [{ url: 'https://b.org/independent', title: 'B' }, ...results] : results });
    }
  });
  assert.equal(calls, 3);
  assert.equal(response.results[1]?.url, 'https://b.org/independent');
  assert.deepEqual(response.results[1]?.matchedQueries, [2]);
});

test('multi-query API limits concurrency, deduplicates sources and retains query provenance and failures', async () => {
  let active = 0, peak = 0;
  const received: string[] = [];
  const server = createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += String(chunk);
    const query = new URLSearchParams(body).get('q')!;
    received.push(query); active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 30)); active--;
    if (query === 'unavailable') { res.writeHead(503).end(); return; }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ results: [
      { url: 'https://nodejs.org/api/https.html', title: 'Shared source' },
      { url: query === 'latency' ? 'https://nodejs.org/api/net.html' : 'https://nodejs.org/api/http.html', title: query }
    ] }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const prior = process.env.ECHA_SEARXNG_ORIGIN;
  process.env.ECHA_SEARXNG_ORIGIN = `http://127.0.0.1:${address.port}`;
  const store = new Store(':memory:'), project = store.createProject('Deep search'), local = store.createProject('Local');
  store.setProjectPrivacyPolicy(local.id, 0, 'local-only');
  const token = randomBytes(32).toString('hex');
  const app = createApi(store, token);
  const request = (id: string, body: unknown) => app.request(`/v1/projects/${id}/research/search/multiple`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  try {
    const spec = await (await app.request('/v1/openapi.json', { headers: { authorization: `Bearer ${token}` } })).json() as { paths: Record<string, unknown> };
    assert.ok(spec.paths['/v1/projects/{projectId}/research/search/multiple']);
    assert.equal((await request(project.id, { queries: ['latency'], consent: false })).status, 400);
    assert.equal((await request(local.id, { queries: ['latency'], consent: true })).status, 403);
    assert.equal((await request(project.id, { queries: ['latency', ' LATENCY '], consent: true })).status, 400);
    assert.equal((await request(project.id, { queries: [['password', 'secret'].join('=')], consent: true })).status, 400);
    assert.deepEqual(received, []);
    const response = await request(project.id, { queries: ['latency', 'reliability', 'unavailable'], consent: true });
    assert.equal(response.status, 200);
    const result = await response.json() as { queries: Array<{ state: string }>; results: Array<{ url: string; matchedQueries: number[] }> };
    assert.ok(Value.Check(researchMultiSearchResponse, result));
    assert.deepEqual(result.queries.map(item => item.state), ['complete', 'complete', 'unavailable']);
    assert.deepEqual(result.results[0]?.matchedQueries, [0, 1]);
    assert.equal(result.results.length, 3);
    assert.equal(peak, 2);
    assert.deepEqual(received.sort(), ['latency', 'reliability', 'unavailable']);
  } finally {
    app.dispose(); store.close();
    if (prior === undefined) delete process.env.ECHA_SEARXNG_ORIGIN; else process.env.ECHA_SEARXNG_ORIGIN = prior;
    server.close(); await once(server, 'close');
  }
});

test('multi-query search stops scheduling and withholds results after privacy revocation', async () => {
  let privacy: 'cloud-assisted' | 'local-only' = 'cloud-assisted';
  let calls = 0;
  const fetcher: typeof fetch = async () => {
    calls++; privacy = 'local-only';
    return Response.json({ results: [] });
  };
  await assert.rejects(searchResearchQueries('project', ['one', 'two', 'three'], true, {
    origin: 'http://127.0.0.1:1234', projectPrivacy: () => privacy, fetch: fetcher
  }), /RESEARCH_PRIVACY_DENIED/u);
  assert.equal(calls, 1);
});

test('multi-query search respects cancellation before sending any requests', async () => {
  const controller = new AbortController(); controller.abort();
  let calls = 0;
  await assert.rejects(searchResearchQueries('project', ['one'], true, {
    origin: 'http://127.0.0.1:1234', projectPrivacy: () => 'cloud-assisted',
    fetch: async () => { calls++; return Response.json({ results: [] }); }
  }, controller.signal));
  assert.equal(calls, 0);
});

test('multi-search validates every query before disclosing any of them', async () => {
  let calls = 0;
  await assert.rejects(searchResearchQueries('project', ['safe', 'hidden\u202eorder'], true, {
    origin: 'http://127.0.0.1:1234', projectPrivacy: () => 'cloud-assisted',
    fetch: async () => { calls++; return Response.json({ results: [] }); }
  }), /QUERY_INVALID/u);
  assert.equal(calls, 0);
});
