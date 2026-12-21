import assert from 'node:assert/strict';
import test from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';
import { Store } from '../src/storage.js';

const token = 'browser-runtime-status-test-token-with-at-least-32-characters';
const headers = { authorization: `Bearer ${token}` };

test('local browser connection status is authenticated, truthful, and omits executable paths', async () => {
  const store = new Store(':memory:');
  const registry = new ModelRegistry([]);
  const unavailableApi = createApi(store, token, registry);
  const availableApi = createApi(store, token, registry, undefined,
    new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, 'C:\\Browser\\chrome.exe'));
  try {
    assert.equal((await unavailableApi.request('/v1/system/browser/status')).status, 401);
    const unavailableResponse = await unavailableApi.request('/v1/system/browser/status', { headers });
    assert.equal(unavailableResponse.headers.get('cache-control'), 'no-store');
    const unavailable = await unavailableResponse.json();
    assert.deepEqual(unavailable, {
      available: false, accessScope: 'one-task-at-a-time', networkScope: 'loopback-only', sessionLifetime: 'task'
    });

    const available = await (await availableApi.request('/v1/system/browser/status', { headers })).json();
    assert.deepEqual(available, {
      available: true, accessScope: 'one-task-at-a-time', networkScope: 'loopback-only', sessionLifetime: 'task'
    });
    assert.doesNotMatch(JSON.stringify(available), /chrome\.exe|C:\\\\Browser/u);

    const contract = generateGatewayOpenApi();
    const operation = contract.paths['/v1/system/browser/status']?.get;
    assert.equal(operation?.operationId, 'getLocalBrowserStatus');
    assert.ok(operation?.responses[200]);
    const schema = operation?.responses[200]?.content['application/json'].schema;
    assert.equal(Value.Check(schema, available), true);
    assert.equal(Value.Check(schema, { ...available, persistent: true }), false);
  } finally {
    unavailableApi.dispose();
    availableApi.dispose();
    store.close();
  }
});
