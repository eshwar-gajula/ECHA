import assert from 'node:assert/strict';
import test from 'node:test';
import { searchSearxng, searxngOrigin, type SearxResearchOptions } from '../src/searxng-research.js';

const options = (overrides: Partial<SearxResearchOptions> = {}): SearxResearchOptions => ({
  origin: 'http://127.0.0.1:8888', projectPrivacy: id => id === 'p1' ? 'cloud-assisted' : undefined,
  fetch: (async () => Response.json({ results: [] })) as typeof fetch, ...overrides
});

test('only explicit literal loopback origins are accepted', () => {
  assert.equal(searxngOrigin('http://127.0.0.1:8888'), 'http://127.0.0.1:8888');
  assert.equal(searxngOrigin('http://[::1]:8888/'), 'http://[::1]:8888');
  for (const origin of ['http://localhost:8888', 'http://127.1:8888', 'http://2130706433', 'http://127.0.0.1@evil.test',
    'http://user@127.0.0.1', 'https://127.0.0.1', 'http://127.0.0.1/path', 'http://127.0.0.1/?q=x']) {
    assert.equal(searxngOrigin(origin), undefined, origin);
  }
});

test('no network for unapproved, local-only, invalid or secret queries', async () => {
  let calls = 0;
  const opts = options({ fetch: (async () => { calls++; return Response.json({}); }) as typeof fetch });
  await assert.rejects(searchSearxng('p1', 'release', false, opts), /CONSENT_REQUIRED/u);
  await assert.rejects(searchSearxng('p2', 'release', true, opts), /PRIVACY_DENIED/u);
  await assert.rejects(searchSearxng('p1', 'release', true, { ...opts, projectPrivacy: () => 'local-only' }), /PRIVACY_DENIED/u);
  await assert.rejects(searchSearxng('p1', ['password', 'fixture'].join('='), true, opts), /QUERY_INVALID/u);
  await assert.rejects(searchSearxng('p1', 'x'.repeat(301), true, opts), /QUERY_INVALID/u);
  await assert.rejects(searchSearxng('p1', 'release', true, { ...opts, origin: undefined }), /NOT_CONFIGURED/u);
  assert.equal(calls, 0);
});

test('posts bounded query to fixed endpoint and returns sanitized source metadata', async () => {
  const opts = options({ fetch: (async (url, init) => {
    assert.equal(String(url), 'http://127.0.0.1:8888/search');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    assert.equal((init?.body as URLSearchParams).get('q'), 'release evidence');
    assert.equal((init?.body as URLSearchParams).get('format'), 'json');
    return Response.json({ results: [
      { url: 'https://docs.example.org/guide', title: 'Guide', content: 'Evidence', engines: ['wikipedia'], publishedDate: '2024-01-01' },
      { url: 'https://docs.example.org/guide', title: 'Duplicate' },
      { url: 'http://127.0.0.1/', title: 'Private' },
      { url: 'https://docs.example.org/other', title: ['password', 'fixture'].join('=') }
    ] });
  }) as typeof fetch });
  const results = await searchSearxng('p1', ' release evidence ', true, opts);
  assert.equal(results.length, 1);
  assert.deepEqual(results[0], { url: 'https://docs.example.org/guide', title: 'Guide', snippet: 'Evidence',
    engines: ['wikipedia'], publishedAt: '2024-01-01T00:00:00.000Z' });
});

test('rejects directional queries before dispatch and unsafe full provider fields before truncation', async () => {
  let calls = 0;
  const opts = options({ fetch: async () => {
    calls++;
    return Response.json({ results: [
      { url: 'https://docs.example.org/control', title: 'Safe title', content: 'x'.repeat(1001) + '\u202e' },
      { url: 'https://docs.example.org/secret', title: 'x'.repeat(201) + ' ' + ['password', 'fixture'].join('=') },
      { url: 'https://docs.example.org/good', title: 'Safe title', content: 'Line one\nLine two' }
    ] });
  } });
  for (const query of ['abc\u202edef', 'abc\u2066def', 'abc\u0085def', 'abc\u2028def']) {
    await assert.rejects(searchSearxng('p1', query, true, opts), /QUERY_INVALID/u);
  }
  assert.equal(calls, 0);
  const results = await searchSearxng('p1', 'safe query', true, opts);
  assert.equal(calls, 1);
  assert.deepEqual(results.map(result => [result.url, result.snippet]), [['https://docs.example.org/good', 'Line one Line two']]);
});

test('rejects policy revocation, malformed and oversized responses and redacts errors', async () => {
  let allowed = true;
  await assert.rejects(searchSearxng('p1', 'release', true, options({
    projectPrivacy: () => allowed ? 'cloud-assisted' : 'local-only',
    fetch: (async () => { allowed = false; return Response.json({ results: [] }); }) as typeof fetch
  })), /PRIVACY_DENIED/u);
  for (const response of [new Response('denied', { status: 403 }), Response.json({ wrong: true }),
    new Response('{', { headers: { 'content-type': 'application/json' } })]) {
    await assert.rejects(searchSearxng('p1', 'release', true, options({ fetch: (async () => response) as typeof fetch })), /UNAVAILABLE/u);
  }
  await assert.rejects(searchSearxng('p1', 'release', true, options({
    fetch: (async () => new Response('x'.repeat(512001), { headers: { 'content-type': 'application/json' } })) as typeof fetch
  })), /SEARCH_LIMIT/u);
  await assert.rejects(searchSearxng('p1', 'release', true, options({
    fetch: (async () => { throw new Error('private query details'); }) as typeof fetch
  })), /^Error: RESEARCH_SEARCH_UNAVAILABLE$/u);
  const controller = new AbortController(); controller.abort(new Error('cancelled'));
  await assert.rejects(searchSearxng('p1', 'release', true, options(), controller.signal), /cancelled/u);
});
