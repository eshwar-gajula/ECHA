import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { researchCitationAuditResponseSchema, researchCompareSchema, researchOpenApiPaths, researchSearchInputSchema, researchSourceInputSchema, researchSourceSchema } from '../src/research-api-contracts.js';
import { Store } from '../src/storage.js';

test('research request schemas require explicit consent and reject unexpected properties', () => {
  assert.equal(Value.Check(researchSearchInputSchema, { query: 'research', consent: true }), true);
  assert.equal(Value.Check(researchSourceInputSchema, { url: 'https://example.org/', consent: true }), true);
  for (const input of [{ query: '', consent: true }, { query: 'x'.repeat(301), consent: true },
    { query: 'research', consent: false }, { query: 'research' }, { query: 'research', consent: true, extra: 1 }]) {
    assert.equal(Value.Check(researchSearchInputSchema, input), false);
  }
  for (const input of [{ url: '', consent: true }, { url: 'x'.repeat(2049), consent: true },
    { url: 'https://example.org/', consent: false }, { url: 'https://example.org/', consent: true, extra: 1 }]) {
    assert.equal(Value.Check(researchSourceInputSchema, input), false);
  }
});

test('research OpenAPI describes live authenticated responses and privacy rejection', async () => {
  const store = new Store(':memory:');
  const token = 'research-contract-token-'.repeat(3);
  const app = createApi(store, token);
  const request = (path: string, method = 'GET', body?: unknown) => app.request(path, { method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  try {
    const doc = await (await request('/v1/openapi.json')).json() as any;
    for (const path of Object.keys(researchOpenApiPaths)) assert.ok(doc.paths[path], `Missing published path ${path}`);
    const project = store.createProject('Research contracts');
    const base = `/v1/projects/${project.id}/research`;
    for (const [suffix, method] of [['/sources', 'GET'], ['/sources', 'POST'], ['/search', 'POST'],
      ['/search/status', 'GET'], ['/compare', 'GET'], ['/citation-audit', 'POST'], ['/sources/4500000000000001', 'DELETE']] as const) {
      assert.equal((await app.request(base + suffix, { method })).status, 401);
    }
    assert.equal((await request(base + '/search', 'POST', { query: 'x', consent: false })).status, 400);
    assert.equal((await request(base + '/sources', 'POST', { url: 'https://example.org/', consent: false })).status, 400);
    const repeated = 'The documented service provides a reliable response to every request.';
    const text = `The service is available.\nLatency is 24 milliseconds.\nThe service is ready.\n${repeated}`;
    const remote = new RemoteResearchStore(store);
    const source = remote.save(project.id, { url: 'https://example.org/guide', title: 'Guide', text,
      sha256: createHash('sha256').update(text).digest('hex'), excerpts: [text], fetchedAt: new Date().toISOString(),
      modifiedAt: null, publishedAt: null }, 0);
    const conflictingText = `The service is not ready.\nLatency is 30 milliseconds.\n${repeated}`;
    const second = remote.save(project.id, { url: 'https://other.example.org/guide', title: 'Other guide', text: conflictingText,
      sha256: createHash('sha256').update(conflictingText).digest('hex'), excerpts: [conflictingText], fetchedAt: new Date().toISOString(),
      modifiedAt: null, publishedAt: null }, 0);
    const otherProject = store.createProject('Other research project');
    const citation = { sourceId: source.sourceId, sha256: source.sha256, startLine: 1, endLine: 1 };
    const claim = { claim: 'The service is available.', quote: 'The service is available.', citation };
    const audit = await (await request(base + '/citation-audit', 'POST', { claims: [claim, { ...claim, quote: 'The service is unavailable.' }] })).json() as { results: Array<{ status: string }> };
    assert.equal(Value.Check(researchCitationAuditResponseSchema, audit), true);
    assert.deepEqual(audit.results.map(result => result.status), ['supported-quote', 'unsupported-quote']);
    const contradicted = await (await request(base + '/citation-audit', 'POST', {
      claims: [{ ...claim, claim: 'The service is not available.' }]
    })).json() as { results: Array<{ claimEvidence: string; status: string }> };
    assert.equal(contradicted.results[0]?.status, 'supported-quote');
    assert.equal(contradicted.results[0]?.claimEvidence, 'contradicted-statement');
    const foreign = await (await request(`/v1/projects/${otherProject.id}/research/citation-audit`, 'POST', { claims: [claim] })).json() as typeof audit;
    assert.equal(foreign.results[0]?.status, 'source-unavailable');
    assert.equal((await request(base + '/citation-audit', 'POST', { claims: [{ ...claim, extra: true }] })).status, 400);
    assert.equal(Value.Check(researchSourceSchema, source), true);
    const listing = await (await request(base + '/sources')).json() as { sources: unknown[] };
    assert.deepEqual(listing.sources, [second, source]);
    const comparison = await (await request(base + '/compare')).json() as { disagreements: Array<{ statements: Array<{ support: {
      sourceId: string; sha256: string; startLine: number; endLine: number; quote: string } }> }>; passageComparisons: unknown[]; passageOverlaps: unknown[] };
    assert.equal(Value.Check(researchCompareSchema, comparison), true);
    assert.equal(comparison.disagreements.length, 1);
    const numeric = comparison.disagreements[0]!.statements.map(statement => statement.support);
    assert.deepEqual(numeric.map(item => item.startLine), [2, 2]);
    assert.deepEqual(new Set(numeric.map(item => item.sha256)), new Set([source.sha256, second.sha256]));
    for (const item of numeric) {
      const audit = await (await request(base + '/citation-audit', 'POST', { claims: [{ claim: item.quote, quote: item.quote,
        citation: { sourceId: item.sourceId, sha256: item.sha256, startLine: item.startLine, endLine: item.endLine } }] })).json() as { results: Array<{ status: string }> };
      assert.equal(audit.results[0]?.status, 'supported-quote');
    }
    assert.equal(comparison.passageComparisons.length, 1);
    assert.equal(comparison.passageOverlaps.length, 1);
    assert.equal(store.setProjectPrivacyPolicy(project.id, 0, 'local-only')?.privacy, 'local-only');
    assert.equal((await request(base + '/compare')).status, 403);
    assert.equal((await request(base + '/citation-audit', 'POST', { claims: [claim] })).status, 403);
    assert.equal((await request(base + '/search', 'POST', { query: 'x', consent: true })).status, 403);
    assert.equal((await request(base + '/sources', 'POST', { url: 'https://example.org/', consent: true })).status, 403);
    assert.equal((await request(base + '/sources/' + source.sourceId, 'DELETE')).status, 200);
    assert.ok(researchOpenApiPaths['/v1/projects/{projectId}/research/citation-audit'].post);
    assert.equal(researchOpenApiPaths['/v1/projects/{projectId}/research/search'].post.requestBody.content['application/json'].schema, researchSearchInputSchema);
  } finally { app.dispose(); store.close(); }
});
