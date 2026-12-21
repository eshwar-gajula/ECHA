import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WindowsUiaAdmission } from '../src/windows-uia-admission.js';
import { WindowsUiaError, WindowsUiaService, type WindowsUiaTransport } from '../src/windows-uia.js';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';

test('native admission bounds concurrent work and sliding windows across projects', () => {
  let now = 1000;
  const gate = new WindowsUiaAdmission(() => now, {
    windowMs: 100, projectStarts: 2, globalStarts: 3, projectConcurrent: 1, globalConcurrent: 2
  });
  const releaseA = gate.acquire('a')!, releaseB = gate.acquire('b')!;
  assert.equal(gate.acquire('a'), null, 'per-project concurrency');
  assert.equal(gate.acquire('c'), null, 'global concurrency');
  releaseA(); releaseA();
  const releaseA2 = gate.acquire('a')!;
  releaseA2(); releaseB();
  assert.equal(gate.acquire('a'), null, 'project start budget');
  assert.equal(gate.acquire('c'), null, 'global start budget');
  now = 999;
  assert.equal(gate.acquire('c'), null, 'clock rollback cannot reset the window');
  now = 1100;
  const releaseC = gate.acquire('c'); assert.ok(releaseC); releaseC();
});

test('native admission rejects invalid configuration and clock values', () => {
  assert.throws(() => new WindowsUiaAdmission(Date.now, {
    windowMs: 0, projectStarts: 1, globalStarts: 1, projectConcurrent: 1, globalConcurrent: 1
  }), RangeError);
  assert.equal(new WindowsUiaAdmission(() => NaN).acquire('project'), null);
});

test('gateway limits native dispatch, frees capacity on cancellation and permits emergency stop under load', async () => {
  let calls = 0;
  const transport: WindowsUiaTransport = {
    enumerate: async signal => {
      calls++;
      return new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }));
    },
    inspect: async () => { throw new Error('unexpected'); }, act: async () => { throw new Error('unexpected'); }
  };
  const store = new Store(':memory:');
  const project = store.createProject('Native rate limit');
  const service = new WindowsUiaService(transport, 'win32');
  const token = 'native-admission-test-token-'.repeat(3);
  const app = createApi(store, token, undefined, undefined, undefined, undefined, service);
  const headers = { authorization: `Bearer ${token}` };
  try {
    const first = service.listWindows(project.id), second = service.listWindows(project.id);
    const response = await app.request(`/v1/projects/${project.id}/computer/windows`, { method: 'POST', headers });
    assert.equal(response.status, 429);
    assert.deepEqual(await response.json(), { error: 'WINDOWS_UIA_RATE_LIMITED' });
    assert.equal(calls, 2, 'rejected requests never start native workers');
    const stop = await app.request(`/v1/projects/${project.id}/computer/windows/emergency-stop`, { method: 'POST', headers });
    assert.equal(stop.status, 200);
    assert.equal((await stop.json() as { cancelledRequests: number }).cancelledRequests, 2);
    await Promise.all([first, second].map(operation => assert.rejects(operation, (error: unknown) =>
      error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_CANCELLED')));
    const controller = new AbortController();
    const next = service.listWindows(project.id, controller.signal);
    assert.equal(calls, 3, 'capacity is released after stop');
    controller.abort(); service.emergencyStop(project.id);
    await assert.rejects(next);
  } finally { await app.dispose(); store.close(); }
});
