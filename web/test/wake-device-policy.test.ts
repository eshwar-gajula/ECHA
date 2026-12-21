import assert from 'node:assert/strict';
import test from 'node:test';
import { boundedWakeDeviceCheck, wakeDeviceChangeAction, wakeDeviceRefreshFailure } from '../src/voice/wake-device-policy';

test('active default devices stop immediately, named devices require verification', () => {
  for (const id of ['', 'default', 'communications']) assert.equal(wakeDeviceChangeAction(id, true), 'stop-and-select');
  assert.equal(wakeDeviceChangeAction('headset', true), 'refresh');
  assert.equal(wakeDeviceChangeAction('headset', false), 'refresh');
  assert.equal(wakeDeviceChangeAction('', false), 'none');
});

test('failed checks require reselection whenever capture or a previous choice is involved', () => {
  assert.equal(wakeDeviceRefreshFailure('', false, false), false);
  assert.equal(wakeDeviceRefreshFailure('headset', false, false), true);
  assert.equal(wakeDeviceRefreshFailure('', true, false), true);
  assert.equal(wakeDeviceRefreshFailure('', false, true), true);
});

test('device checks are bounded and late enumeration cannot change the result', async () => {
  assert.deepEqual(await boundedWakeDeviceCheck(Promise.resolve(['headset']), 100), ['headset']);
  let resolve!: (value: string[]) => void;
  const pending = new Promise<string[]>(ok => { resolve = ok; });
  await assert.rejects(boundedWakeDeviceCheck(pending, 5), /MICROPHONE_CHECK_TIMEOUT/u);
  resolve(['late']);
  await assert.rejects(boundedWakeDeviceCheck(Promise.reject(new Error('permission')), 100), /permission/u);
});
