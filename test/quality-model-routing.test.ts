import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { AGENT_EVALUATION_DATASET } from '../src/agent-evaluation-dataset.js';
import { QualityModelRouting } from '../src/quality-model-routing.js';
import { ModelRegistry } from '../src/models.js';

const now = Date.parse('2026-12-21T12:00:00.000Z');
const digest = createHash('sha256').update(JSON.stringify(AGENT_EVALUATION_DATASET)).digest('hex');
const origin = 'http://127.0.0.1:11411';
const hashes = ['a'.repeat(64), 'b'.repeat(64)];
function report(modelId: string, modelDigest: string, correct: number) {
  return { schemaVersion: 1, datasetVersion: AGENT_EVALUATION_DATASET.version, datasetSha256: digest,
    adapter: `ollama:${modelId}`, evidence: 'live', localIdentity: { modelId, modelDigest, endpointOrigin: origin,
      evaluatedAt: new Date(now).toISOString() }, results: AGENT_EVALUATION_DATASET.cases.map((item, index) => ({ id: item.id,
      correct: index < correct, completed: index < correct, error: false, timedOut: false, unnecessaryActions: 0,
      reasons: index < correct ? [] : ['answer-mismatch'] })) };
}

test('quality routing accepts complete comparable live reports and binds ranking to origin and manifest', () => {
  let clock = now;
  const router = new QualityModelRouting(() => clock);
  const low = report('small', hashes[0]!, 2), high = report('large', hashes[1]!, 12);
  router.replace([low, high]);
  const routes = [{ id: 'small', providerId: 'ollama', localModelDigest: hashes[0], origin },
    { id: 'large', providerId: 'ollama', localModelDigest: hashes[1], origin }];
  const rank = () => router.rank(routes, route => ({ model: route, origin: route.origin })).map(route => route.id);
  assert.deepEqual(rank(), ['large', 'small']);
  routes[1]!.localModelDigest = 'c'.repeat(64);
  assert.deepEqual(rank(), ['small', 'large']);
  routes[1]!.localModelDigest = hashes[1]; routes[1]!.origin = 'http://127.0.0.1:11412';
  assert.deepEqual(rank(), ['small', 'large']);
  routes[1]!.origin = origin; clock += 8 * 86400_000;
  assert.deepEqual(rank(), ['small', 'large']);
});

test('quality routing rejects synthetic, partial, stale, mismatched and duplicate evidence atomically', () => {
  const router = new QualityModelRouting(() => now);
  const valid = report('small', hashes[0]!, 2);
  router.replace([valid]);
  for (const invalid of [ { ...valid, evidence: 'controlled-fixture' }, { ...valid, datasetSha256: '0'.repeat(64) },
    { ...valid, results: valid.results.slice(1) }, { ...valid, results: valid.results.map(() => valid.results[0]) },
    { ...valid, localIdentity: { ...valid.localIdentity, evaluatedAt: '2000-01-01T00:00:00.000Z' } },
    { ...valid, localIdentity: { ...valid.localIdentity, endpointOrigin: 'http://example.com:11411' } },
    { ...valid, adapter: 'ollama:other' } ]) assert.throws(() => router.replace([invalid]), /INVALID_QUALITY_REPORTS/u);
  assert.throws(() => router.replace([valid, valid]), /INVALID_QUALITY_REPORTS/u);
});

test('registry quality preference is opt-in and cannot override explicit model selection or local privacy', async () => {
  const models = [{ id: 'small', digest: hashes[0]! }, { id: 'large', digest: hashes[1]! }];
  const calls: string[] = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname === '/v1/models') return Response.json({ data: models.map(model => ({ id: model.id })) });
    if (url.pathname === '/api/tags') return Response.json({ models: models.map(model => ({ name: model.id, digest: model.digest })) });
    if (url.pathname === '/api/show') return Response.json({ capabilities: ['completion', 'tools'] });
    if (url.pathname === '/v1/chat/completions') {
      const request = input instanceof Request ? input : new Request(input, init);
      return request.json().then((body: { model: string }) => {
        calls.push(body.model);
        return Response.json({ choices: [{ message: { content: 'ok' } }] });
      });
    }
    throw new Error('unexpected request');
  }) as typeof fetch;
  // Exercise the public setter and identity discovery. Routing ordering is
  // checked through actual inference requests below.
  const registry = new ModelRegistry([{ id: 'ollama', kind: 'local', baseUrl: origin + '/v1' }], fetcher);
  try {
    const current = Date.now();
    const stamp = new Date(current - 1000).toISOString();
    registry.setLocalAgentQualityReports([report('small', hashes[0]!, 2), report('large', hashes[1]!, 12)]
      .map(item => ({ ...item, localIdentity: { ...item.localIdentity, evaluatedAt: stamp } })));
    const catalogs = await registry.discoverForPrivacy('local-only');
    assert.deepEqual(catalogs[0]?.models.map(model => model.localModelDigest), hashes);
    const tools = [{ type: 'function' as const, function: { name: 'finish', parameters: { type: 'object', properties: {} } } }];
    await registry.chatWithTools('local-only', [{ role: 'user', content: 'test' }], tools);
    await registry.chatWithTools('local-only', [{ role: 'user', content: 'test' }], tools, 'small', 'ollama');
    assert.deepEqual(calls, ['large', 'small']);
    assert.throws(() => registry.setLocalAgentQualityReports([{ evidence: 'live' }]), /INVALID_QUALITY_REPORTS/u);
    registry.setLocalAgentQualityReports([]);
  } finally { registry.dispose(); }
});
