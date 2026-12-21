import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApi, type Probe } from '../src/api';
import { capabilitySourceLabel, ModelCatalogDetails } from '../src/ui/model-catalog-details';
import { semanticStatusDescription } from '../src/ui/knowledge-search-controls';

test('catalog details distinguish declaration, report and unknown provenance', () => {
  assert.equal(capabilitySourceLabel('operator-declared'), 'Operator-declared');
  assert.equal(capabilitySourceLabel('provider-reported'), 'Provider-reported');
  assert.equal(capabilitySourceLabel(undefined), 'Unknown');
  assert.equal(semanticStatusDescription({ state: 'missing', configured: false, configurationError: true }), 'Local semantic service configuration is invalid.');
});

test('catalog details expose failure and successful history without inventing removal counts', () => {
  const providers: Probe[] = [{ providerId: 'local', status: 'auth-required', models: [], health: {
    checkedAt: '2026-12-15T10:00:00Z', lastSuccessfulAt: '2026-12-14T10:00:00Z', failure: 'authentication-required',
    historyAvailable: true, lastSuccessfulModelCount: 4, removedModelCount: null
  } }];
  const html = renderToStaticMarkup(createElement(ModelCatalogDetails, { providers, loading: false, error: '',
    selectedModel: { id: 'model', providerId: 'local', kind: 'local', capabilities: ['chat'], capabilitySource: 'provider-reported' } }));
  assert.match(html, /Provider-reported/u);
  assert.match(html, /Last checked/u);
  assert.match(html, /Last successful check/u);
  assert.match(html, /Authentication required/u);
  assert.match(html, /Last successful model count/u);
  assert.doesNotMatch(html, /Models removed/u);
  assert.match(renderToStaticMarkup(createElement(ModelCatalogDetails, { providers: [], loading: false, error: 'Refresh failed' })), /role="alert"/u);
});

test('explicit model refresh requests the selected privacy scope with authentication and cancellation', async () => {
  const original = globalThis.fetch, controller = new AbortController();
  const calls: Array<{ path: string; options: RequestInit }> = [];
  globalThis.fetch = async (input, options = {}) => {
    calls.push({ path: String(input), options });
    return new Response(JSON.stringify({ providers: [] }), { headers: { 'content-type': 'application/json' } });
  };
  try {
    const api = createApi('test-token');
    await api.models('local-only', controller.signal, true);
    await api.models('cloud-assisted', controller.signal);
    assert.equal(calls[0]!.path, '/v1/models?privacy=local-only&refresh=true');
    assert.equal(calls[1]!.path, '/v1/models?privacy=cloud-assisted');
    assert.equal(calls[0]!.options.signal, controller.signal);
    assert.equal(new Headers(calls[0]!.options.headers).get('authorization'), 'Bearer test-token');
  } finally { globalThis.fetch = original; }
});
