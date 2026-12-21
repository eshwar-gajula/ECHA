import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { Value } from 'typebox/value';
import { planResearchSearch } from '../src/research-search-plan.js';
import { researchPlanResponseSchema } from '../src/research-api-contracts.js';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';

test('local research planning keeps the original and bounded focused suggestions', () => {
  const plan = planResearchSearch(' Compare latency reliability cost accessibility deployment security maintenance ');
  assert.ok(Value.Check(researchPlanResponseSchema, plan));
  assert.equal(plan.queries[0]?.query, 'Compare latency reliability cost accessibility deployment security maintenance');
  assert.equal(plan.queries[0]?.purpose, 'objective');
  assert.ok(plan.queries.length > 1 && plan.queries.length <= 4);
  assert.equal(new Set(plan.queries.map(item => item.query.toLowerCase())).size, plan.queries.length);
  assert.ok(plan.queries.slice(1).every(item => item.purpose === 'focused'));
  assert.equal(planResearchSearch('Latency').queries.length, 1);
});

test('planning rejects sensitive, empty, oversized and control-character objectives', () => {
  for (const input of ['', '   ', 'x'.repeat(301), 'two\nlines', 'hidden\u202eorder', 'two\u2028lines', ['api', 'key'].join('_') + '=' + 'sensitive-value']) {
    assert.throws(() => planResearchSearch(input), /RESEARCH_SEARCH_QUERY_INVALID/u);
  }
});

test('authenticated project planning works locally without granting remote search consent', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Local research');
  store.setProjectPrivacyPolicy(project.id, 0, 'local-only');
  const token = randomBytes(32).toString('hex');
  const api = createApi(store, token);
  const post = (id: string, body: unknown, authorized = true) => api.request(`/v1/projects/${id}/research/plan`, {
    method: 'POST', headers: { ...(authorized ? { authorization: 'Bearer ' + token } : {}), 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  try {
    assert.equal((await post(project.id, { objective: 'Compare latency reliability' }, false)).status, 401);
    assert.equal((await post('missing', { objective: 'Compare latency reliability' })).status, 404);
    assert.equal((await post(project.id, { objective: 'test', extra: true })).status, 400);
    const response = await post(project.id, { objective: 'Compare latency reliability' });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/u);
    assert.ok(Value.Check(researchPlanResponseSchema, await response.json()));
    const search = await api.request(`/v1/projects/${project.id}/research/search`, { method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'latency', consent: true }) });
    assert.equal(search.status, 403);
  } finally { await api.dispose(); store.close(); }
});
