import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { backgroundDaemonStatusSchema, backgroundDaemonUpdateSchema, backgroundDaemonUnavailableSchema, daemonRuntimeOpenApiPaths } from '../src/daemon-runtime-contracts.js';
import { Store } from '../src/storage.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';
import type { PersonalAgentBackgroundDaemonManager } from '../src/personal-agent-background-daemon-manager.js';

const token = 'daemon-runtime-contract-test-token-'.repeat(2);
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
const initial = { enabled: false, running: false, activeTaskId: null, activeProjectId: null,
  lastHeartbeatAt: null, errorCode: null, authorizedQueuedTasks: 0 };

test('daemon schemas enforce bounded status shape and explicit opt-in', () => {
  assert.ok(Value.Check(backgroundDaemonStatusSchema, initial));
  assert.equal(Value.Check(backgroundDaemonStatusSchema, { ...initial, authorizedQueuedTasks: -1 }), false);
  assert.equal(Value.Check(backgroundDaemonStatusSchema, { ...initial, token: 'private' }), false);
  assert.ok(Value.Check(backgroundDaemonUpdateSchema, { enabled: true }));
  for (const invalid of [{}, { enabled: 1 }, { enabled: true, extra: true }]) assert.equal(Value.Check(backgroundDaemonUpdateSchema, invalid), false);
  assert.ok(Value.Check(backgroundDaemonUnavailableSchema, { error: 'BACKGROUND_DAEMON_NOT_CONFIGURED' }));
  assert.ok(Value.Check(backgroundDaemonUnavailableSchema, { error: 'BACKGROUND_DAEMON_START_FAILED', status: initial }));
});

test('daemon API validates authenticated updates and exposes only contract status', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, token);
  const endpoint = '/v1/system/background-daemon';
  const update = (body: unknown) => app.request(endpoint, { method: 'PUT', headers, body: JSON.stringify(body) });
  try {
    assert.equal((await app.request(endpoint)).status, 401);
    assert.equal((await app.request(endpoint, { method: 'PUT', body: '{"enabled":false}' })).status, 401);
    const read = await app.request(endpoint, { headers });
    assert.equal(read.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await read.json(), initial);
    for (const invalid of [{}, { enabled: 1 }, { enabled: false, extra: true }]) assert.equal((await update(invalid)).status, 400);
    const unconfigured = await update({ enabled: true });
    assert.equal(unconfigured.status, 503);
    assert.ok(Value.Check(backgroundDaemonUnavailableSchema, await unconfigured.json()));
    const disabled = await update({ enabled: false });
    assert.equal(disabled.status, 200);
    assert.ok(Value.Check(backgroundDaemonStatusSchema, await disabled.json()));
    const operation = generateGatewayOpenApi().paths[endpoint as keyof ReturnType<typeof generateGatewayOpenApi>['paths']];
    assert.deepEqual(operation, daemonRuntimeOpenApiPaths[endpoint]);
  } finally { app.dispose(); store.close(); }
});

test('daemon manager failure returns bounded error and current status', async () => {
  const store = new Store(':memory:');
  const manager = { async setEnabled() { throw new Error('private diagnostic'); }, dispose() {} } as unknown as PersonalAgentBackgroundDaemonManager;
  const app = createApi(store, token, undefined, undefined, undefined, undefined, undefined, manager);
  try {
    const response = await app.request('/v1/system/background-daemon', { method: 'PUT', headers, body: '{"enabled":true}' });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'BACKGROUND_DAEMON_START_FAILED', status: initial });
  } finally { app.dispose(); store.close(); }
});
