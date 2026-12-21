import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { ingestRemoteResearchSource, isPublicResearchIPv4, MAX_RESEARCH_REDIRECTS, validateResearchUrl } from '../src/remote-research-source.js';
import type { RemoteResearchDependencies, ResearchHttpResponse } from '../src/remote-research-source.js';

const url = 'https://docs.example.org/guide';
function response(body = '<html><title>Guide</title><main><h1>Overview</h1><p>Useful evidence.</p><script>ignored()</script></main></html>'): ResearchHttpResponse {
  return { status: 200, contentType: 'text/html; charset=utf-8', body: Buffer.from(body), lastModified: 'Mon, 01 Jan 2024 00:00:00 GMT' };
}
function dependencies(overrides: Partial<RemoteResearchDependencies> = {}): RemoteResearchDependencies {
  return { projectPrivacy: id => id === 'project' ? 'cloud-assisted' : undefined, resolve: async () => ['93.184.216.34'],
    request: async () => response(), ...overrides };
}

test('research URLs and resolved addresses reject private, ambiguous and credential-bearing targets', () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '172.16.0.1', '192.168.1.1',
    '100.64.0.1', '192.0.2.1', '198.18.0.1', '224.0.0.1', '255.255.255.255', '::1', '::ffff:127.0.0.1']) {
    assert.equal(isPublicResearchIPv4(address), false, address);
  }
  assert.equal(isPublicResearchIPv4('93.184.216.34'), true);
  for (const target of ['http://docs.example.org/', 'https://user:pass@docs.example.org/', 'https://docs.example.org:444/',
    'https://docs.example.org/?token=x', 'https://docs.example.org/#fragment', 'https://127.1/',
    'https://2130706433/', 'https://[::1]/', 'https://host.local/', 'https://localhost/',
    `https://docs.example.org/${['sk', 'abcdefghijklmnopqrstuv'].join('-')}`, 'https://docs.example.org/%00', 'https://docs.example.org/%zz']) {
    assert.throws(() => validateResearchUrl(target), /RESEARCH_URL_INVALID/u, target);
  }
});

test('requires explicit consent and an authorized cloud-assisted project before resolving', async () => {
  let calls = 0;
  const deps = dependencies({ resolve: async () => { calls++; return ['93.184.216.34']; } });
  await assert.rejects(ingestRemoteResearchSource('project', url, false, deps), /CONSENT_REQUIRED/u);
  await assert.rejects(ingestRemoteResearchSource('../project', url, true, deps), /PROJECT_INVALID/u);
  await assert.rejects(ingestRemoteResearchSource('unknown', url, true, deps), /PRIVACY_DENIED/u);
  await assert.rejects(ingestRemoteResearchSource('project', url, true, { ...deps, projectPrivacy: () => 'local-only' }), /PRIVACY_DENIED/u);
  assert.equal(calls, 0);
});

test('pins the validated address and returns extracted hash-bound provenance', async () => {
  const result = await ingestRemoteResearchSource('project', url, true, dependencies({
    request: async input => {
      assert.equal(input.url.hostname, 'docs.example.org');
      assert.equal(input.address, '93.184.216.34');
      assert.equal(input.maxBytes, 512_000);
      return response();
    }
  }));
  assert.equal(result.url, url);
  assert.equal(result.title, 'Guide');
  assert.equal(result.publishedAt, null);
  assert.equal(result.modifiedAt, '2024-01-01T00:00:00.000Z');
  assert.match(result.text, /Useful evidence/u);
  assert.doesNotMatch(result.text, /ignored\(\)/u);
  assert.equal(result.sha256, createHash('sha256').update(result.text).digest('hex'));
  assert.ok(result.excerpts.length > 0 && result.excerpts.length <= 10);
});

test('rejects mixed DNS answers and policy changes before network requests', async () => {
  let requests = 0;
  const request = async () => { requests++; return response(); };
  await assert.rejects(ingestRemoteResearchSource('project', url, true, dependencies({
    resolve: async () => ['93.184.216.34', '127.0.0.1'], request
  })), /ADDRESS_REJECTED/u);
  let checks = 0;
  await assert.rejects(ingestRemoteResearchSource('project', url, true, dependencies({
    projectPrivacy: () => ++checks === 1 ? 'cloud-assisted' : 'local-only', request
  })), /PRIVACY_DENIED/u);
  assert.equal(requests, 0);
});

test('does not return content after policy revocation or cancellation', async () => {
  let policy: 'cloud-assisted' | 'local-only' = 'cloud-assisted';
  await assert.rejects(ingestRemoteResearchSource('project', url, true, dependencies({
    projectPrivacy: () => policy, request: async () => { policy = 'local-only'; return response(); }
  })), /PRIVACY_DENIED/u);
  const controller = new AbortController();
  const pending = ingestRemoteResearchSource('project', url, true, dependencies({
    resolve: async () => { controller.abort(new Error('cancelled')); return new Promise(() => {}); }
  }), controller.signal);
  await assert.rejects(pending, /cancelled/u);
});

test('rejects invalid redirects, oversized bodies, unsupported formats, encodings and secret content', async () => {
  const cases: Array<[ResearchHttpResponse, RegExp]> = [
    [{ ...response(), status: 302 }, /HTTP_UNAVAILABLE/u],
    [{ ...response(), body: Buffer.alloc(512_001, 65) }, /SIZE_LIMIT/u],
    [{ ...response(), contentType: 'application/pdf' }, /CONTENT_TYPE_UNSUPPORTED/u],
    [{ ...response(), contentEncoding: 'gzip' }, /ENCODING_UNSUPPORTED/u],
    [{ ...response(), contentType: 'text/plain; charset=iso-8859-1' }, /ENCODING_UNSUPPORTED/u],
    [{ ...response(), body: Uint8Array.from([0xff, 0xfe]) }, /CONTENT_INVALID/u],
    [response(['password', '=', 'synthetic-fixture'].join('')), /CONTENT_REJECTED/u]
  ];
  for (const [value, error] of cases) {
    await assert.rejects(ingestRemoteResearchSource('project', url, true, dependencies({ request: async () => value })), error);
  }
});

test('follows bounded same-origin HTTPS redirects with fresh pinned DNS and final URL provenance', async () => {
  const requests: Array<{ url: string; address: string }> = [];
  let resolutions = 0;
  const result = await ingestRemoteResearchSource('project', url, true, dependencies({
    resolve: async () => [++resolutions === 1 ? '93.184.216.34' : '8.8.8.8'],
    request: async input => {
      requests.push({ url: input.url.href, address: input.address });
      if (requests.length === 1) return { status: 301, location: '/docs/start', body: new Uint8Array() };
      if (requests.length === 2) return { status: 307, location: 'final', body: new Uint8Array() };
      return response();
    }
  }));
  assert.deepEqual(requests, [
    { url, address: '93.184.216.34' },
    { url: 'https://docs.example.org/docs/start', address: '8.8.8.8' },
    { url: 'https://docs.example.org/docs/final', address: '8.8.8.8' }
  ]);
  assert.equal(resolutions, 3); assert.equal(result.url, requests[2]!.url);
});

test('redirect targets cannot escape the approved origin or carry URL secrets', async () => {
  for (const location of ['https://other.example.org/page', '//other.example.org/page', 'http://docs.example.org/page',
    'https://user:pass@docs.example.org/page', '/page?token=x', '/page?', '/page#fragment', '/page#',
    '/%00', '/%zz', '/path\\other', 'https://127.0.0.1/', '']) {
    let calls = 0;
    await assert.rejects(ingestRemoteResearchSource('project', url, true, dependencies({
      request: async () => { calls++; return { status: 302, location, body: new Uint8Array() }; }
    })), /RESEARCH_HTTP_UNAVAILABLE/u, location);
    assert.equal(calls, 1, location);
  }
});

test('redirect cycles and hop limits stop before another request', async () => {
  let calls = 0;
  await assert.rejects(ingestRemoteResearchSource('project', url, true, dependencies({
    request: async () => { calls++; return { status: 308, location: calls === 1 ? '/next' : '/guide', body: new Uint8Array() }; }
  })), /RESEARCH_HTTP_UNAVAILABLE/u);
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(ingestRemoteResearchSource('project', url, true, dependencies({
    request: async () => ({ status: 303, location: `/hop-${++calls}`, body: new Uint8Array() })
  })), /RESEARCH_HTTP_UNAVAILABLE/u);
  assert.equal(calls, MAX_RESEARCH_REDIRECTS + 1);
});

test('every redirect rechecks DNS, privacy and cancellation before opening the next connection', async () => {
  for (const mode of ['dns', 'privacy', 'cancel'] as const) {
    const controller = new AbortController();
    let calls = 0, resolutions = 0, privateMode = false;
    const pending = ingestRemoteResearchSource('project', url, true, dependencies({
      projectPrivacy: () => privateMode ? 'local-only' : 'cloud-assisted',
      resolve: async () => ++resolutions === 2 && mode === 'dns' ? ['127.0.0.1'] : ['93.184.216.34'],
      request: async () => {
        calls++;
        if (mode === 'privacy') privateMode = true;
        if (mode === 'cancel') controller.abort(new Error('cancelled'));
        return { status: 302, location: '/next', body: new Uint8Array() };
      }
    }), controller.signal);
    await assert.rejects(pending, mode === 'dns' ? /ADDRESS_REJECTED/u : mode === 'privacy' ? /PRIVACY_DENIED/u : /cancelled/u);
    assert.equal(calls, 1);
  }
});

test('does not expose resolver or transport error details', async () => {
  await assert.rejects(ingestRemoteResearchSource('project', url, true, dependencies({
    resolve: async () => { throw new Error('sensitive resolver details'); }
  })), /^Error: RESEARCH_DNS_FAILED$/u);
  await assert.rejects(ingestRemoteResearchSource('project', url, true, dependencies({
    request: async () => { throw new Error('sensitive transport details'); }
  })), /^Error: RESEARCH_NETWORK_FAILED$/u);
});

test('distinguishes access barriers from missing pages without saving response content', async () => {
  for (const status of [401, 402, 403, 407, 451]) {
    await assert.rejects(ingestRemoteResearchSource('project', url, true, dependencies({
      request: async () => ({ ...response(), status })
    })), /^Error: RESEARCH_ACCESS_RESTRICTED$/u);
  }
  for (const status of [301, 302, 404, 410, 429, 500]) {
    await assert.rejects(ingestRemoteResearchSource('project', url, true, dependencies({
      request: async () => ({ ...response(), status })
    })), /^Error: RESEARCH_HTTP_UNAVAILABLE$/u);
  }
});

test('rejects invisible directional controls in extracted research while preserving ordinary RTL text', async () => {
  for (const body of [
    '<html><title>Guide&#x202e;txt</title><main>Safe text</main></html>',
    '<html><title>Guide</title><main>Evidence &#x2066;changed&#x2069;</main></html>'
  ]) {
    await assert.rejects(ingestRemoteResearchSource('project', url, true, dependencies({ request: async () => response(body) })),
      /^Error: RESEARCH_CONTENT_REJECTED$/u);
  }
  const result = await ingestRemoteResearchSource('project', url, true, dependencies({
    request: async () => response('<html><title>שלום</title><main>مرحبا بالعالم</main></html>')
  }));
  assert.equal(result.title, 'שלום');
  assert.match(result.text, /مرحبا بالعالم/u);
});
