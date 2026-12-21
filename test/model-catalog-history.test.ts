import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { ModelCatalogHistory } from '../src/model-catalog-history.js';
import { ModelRegistry, type ProviderConfig } from '../src/models.js';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';

const config: ProviderConfig = { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1',
  modelCapabilities: { declared: { capabilities: ['chat', 'tools'] } } };

test('catalog provenance, health and removed-model history persist without routing stale entries', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-catalog-history-'));
  const path = join(directory, 'history.db');
  let history = new ModelCatalogHistory(path);
  let catalog: unknown[] = [{ id: 'declared', capabilities: ['embedding'] },
    { id: 'reported', capabilities: ['chat'] }, { id: 'unknown' }];
  let unavailable = false;
  let calls: string[] = [];
  const fetcher = (async (url: string | URL | Request) => {
    calls.push(String(url));
    if (String(url).endsWith('/models')) return unavailable ? new Response(null, { status: 401 }) : Response.json({ data: catalog });
    return Response.json({ choices: [{ message: { content: 'ok' } }] });
  }) as typeof fetch;
  const cloud: ProviderConfig = { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://example.test/v1', apiKey: 'secret-fixture' };
  let registry = new ModelRegistry([config, cloud], fetcher, { catalogHistory: history });
  try {
    const first = (await registry.discoverForPrivacy('local-only', true))[0]!;
    assert.deepEqual(first.models.map(model => model.capabilitySource), ['operator-declared', 'provider-reported', 'unknown']);
    assert.deepEqual(first.models[0]?.capabilities, ['chat', 'tools']);
    assert.ok(first.health?.historyAvailable);
    assert.equal(first.health?.lastSuccessfulAt, first.health?.checkedAt);
    assert.equal(first.health?.removedModelCount, null);
    assert.ok(calls.every(url => !url.includes('example.test')));
    history.close(); history = new ModelCatalogHistory(path);
    registry = new ModelRegistry([config, cloud], fetcher, { catalogHistory: history });
    catalog = [{ id: 'reported', capabilities: ['chat'] }];
    const second = (await registry.discoverForPrivacy('local-only', true))[0]!;
    assert.equal(second.health?.removedModelCount, 2);
    assert.equal(second.health?.lastSuccessfulModelCount, 1);
    await assert.rejects(registry.chat('local-only', [{ role: 'user', content: 'test' }], 'declared'), /MODEL_UNAVAILABLE_OR_FORBIDDEN/);
    unavailable = true;
    const failed = (await registry.discoverForPrivacy('local-only', true))[0]!;
    assert.equal(failed.status, 'auth-required');
    assert.equal(failed.health?.failure, 'authentication-required');
    assert.equal(failed.health?.lastSuccessfulAt, second.health?.lastSuccessfulAt);
    assert.equal(failed.health?.lastSuccessfulModelCount, 1);
    assert.deepEqual(failed.models, []);
    assert.ok(calls.every(url => !url.includes('example.test')));
    history.close();
    const db = new DatabaseSync(path);
    try {
      const rows = JSON.stringify(db.prepare('SELECT * FROM catalog_history').all());
      for (const value of ['127.0.0.1', 'example.test', 'secret-fixture', '"declared"', '"reported"']) assert.ok(!rows.includes(value));
    } finally { db.close(); }
  } finally { history.close(); registry.dispose(); rmSync(directory, { recursive: true, force: true }); }
});

test('closed history and canceled discovery fail safely without leaking errors or writing history', async () => {
  const history = new ModelCatalogHistory(':memory:');
  history.close();
  const registry = new ModelRegistry([config], (async () => Response.json({ data: [{ id: 'declared' }] })) as typeof fetch,
    { catalogHistory: history });
  const result = (await registry.discoverForPrivacy('local-only', true))[0]!;
  assert.equal(result.status, 'available');
  assert.equal(result.health?.historyAvailable, false);
  const controller = new AbortController(); controller.abort(new Error('cancelled'));
  await assert.rejects(registry.discoverForPrivacy('local-only', true, controller.signal), /cancelled/);
});

test('unverified OpenAI catalog capabilities do not become operator declarations', async () => {
  const registry = new ModelRegistry([{ id: 'openai', kind: 'cloud-gateway', protocol: 'openai-responses',
    baseUrl: 'https://example.test/v1', apiKey: 'fixture' }],
  (async () => Response.json({ data: [{ id: 'model', capabilities: ['chat', 'tools'] }] })) as typeof fetch);
  const model = (await registry.discoverForPrivacy('cloud-assisted'))[0]?.models[0];
  assert.equal(model?.capabilitySource, 'unknown');
  assert.deepEqual(model?.capabilities, []);
});

test('authenticated model API exposes safe health and provenance without contacting cloud in local-only mode', async () => {
  const history = new ModelCatalogHistory(':memory:');
  const store = new Store(':memory:');
  const calls: string[] = [];
  const registry = new ModelRegistry([config, { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://example.test/v1', apiKey: 'secret-fixture' }],
    (async (url: string | URL | Request) => { calls.push(String(url)); return Response.json({ data: [{ id: 'declared' }] }); }) as typeof fetch,
    { catalogHistory: history });
  const token = 'catalog-api-test-token-00000000000000000000';
  const app = createApi(store, token, registry);
  try {
    assert.equal((await app.request('/v1/models')).status, 401);
    assert.equal(calls.length, 0);
    const response = await app.request('/v1/models', { headers: { authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json() as any;
    assert.equal(body.providers[0].models[0].capabilitySource, 'operator-declared');
    assert.ok(body.providers[0].health.checkedAt);
    assert.equal(body.providers[0].health.historyAvailable, true);
    assert.ok(!JSON.stringify(body).includes('secret-fixture'));
    assert.deepEqual(calls, ['http://127.0.0.1:11434/v1/models']);
  } finally { app.dispose(); registry.dispose(); history.close(); store.close(); }
});
