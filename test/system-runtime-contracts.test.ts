import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { browserRuntimeStatusSchema, windowsUiaRuntimeStatusSchema, systemRuntimeOpenApiPaths } from '../src/system-runtime-contracts.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';
import { WindowsUiaService } from '../src/windows-uia.js';

test('runtime status schemas restrict scopes, reasons and private native metadata', () => {
  const browser = { available: false, accessScope: 'one-task-at-a-time', networkScope: 'loopback-only', sessionLifetime: 'task' };
  assert.ok(Value.Check(browserRuntimeStatusSchema, browser));
  assert.ok(Value.Check(browserRuntimeStatusSchema, { ...browser, available: true }));
  for (const invalid of [{ ...browser, networkScope: 'internet' }, { ...browser, executable: 'private' }, { ...browser, sessionLifetime: 'persistent' }])
    assert.equal(Value.Check(browserRuntimeStatusSchema, invalid), false);
  const windows = { available: true, actionApprovalRequired: true, interactiveSessionRequired: true };
  assert.ok(Value.Check(windowsUiaRuntimeStatusSchema, windows));
  for (const reason of ['WINDOWS_UIA_UNAVAILABLE', 'WINDOWS_UIA_UNSUPPORTED'])
    assert.ok(Value.Check(windowsUiaRuntimeStatusSchema, { ...windows, available: false, reason }));
  for (const invalid of [{ ...windows, available: false }, { ...windows, actionApprovalRequired: false },
    { ...windows, reason: 'private' }, { ...windows, processId: 123 }]) assert.equal(Value.Check(windowsUiaRuntimeStatusSchema, invalid), false);
});

test('invalid native status is withheld from authenticated clients', async () => {
  class InvalidStatusService extends WindowsUiaService {
    override status() {
      return { available: true, actionApprovalRequired: true as const, interactiveSessionRequired: true as const, processId: 123 };
    }
  }
  const store = new Store(':memory:');
  const token = 'invalid-native-status-token-'.repeat(3);
  const app = createApi(store, token, undefined, undefined, undefined, undefined, new InvalidStatusService());
  try {
    const response = await app.request('/v1/system/windows-uia/status', { headers: { authorization: `Bearer ${token}` } });
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: 'WINDOWS_UIA_STATUS_CONTRACT_INVALID' });
  } finally { app.dispose(); store.close(); }
});

test('authenticated browser and Windows runtime status match published schemas', async () => {
  const store = new Store(':memory:');
  const token = 'system-runtime-contract-token-'.repeat(3);
  const registry = new ModelRegistry([]);
  const unavailable = createApi(store, token, registry, undefined, undefined, undefined, new WindowsUiaService(undefined, 'linux'));
  const available = createApi(store, token, registry, undefined,
    new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, 'C:\\Browser\\chrome.exe'), undefined,
    new WindowsUiaService({ available: () => true,
      enumerate: async () => { throw new Error('STATUS_ONLY_FIXTURE'); },
      inspect: async () => { throw new Error('STATUS_ONLY_FIXTURE'); },
      act: async () => { throw new Error('STATUS_ONLY_FIXTURE'); }
    }, 'win32'));
  const headers = { authorization: `Bearer ${token}` };
  try {
    for (const [path, schema] of [['/v1/system/browser/status', browserRuntimeStatusSchema],
      ['/v1/system/windows-uia/status', windowsUiaRuntimeStatusSchema]] as const) {
      assert.equal((await unavailable.request(path)).status, 401);
      assert.equal((await available.request(path, { headers: { authorization: 'Bearer invalid' } })).status, 401);
      for (const app of [unavailable, available]) {
        const response = await app.request(path, { headers });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        const body = await response.json();
        assert.ok(Value.Check(schema, body));
        assert.equal(body.available, app === available);
      }
    }
    const doc = generateGatewayOpenApi();
    for (const [path, operation] of Object.entries(systemRuntimeOpenApiPaths)) {
      const published = doc.paths[path as keyof typeof doc.paths];
      assert.equal(published?.get?.operationId, operation.get.operationId);
      assert.deepEqual(published?.get?.responses[200]?.content['application/json'].schema,
        operation.get.responses[200].content['application/json'].schema);
    }
  } finally { unavailable.dispose(); available.dispose(); store.close(); }
});
