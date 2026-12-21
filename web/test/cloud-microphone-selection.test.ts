import assert from 'node:assert/strict';
import test from 'node:test';
import { CloudMicrophoneCatalog, cloudMicrophoneConstraints, initialCloudMicrophoneState } from '../src/voice/cloud-microphone-selection.js';

const device = (id: string) => ({ kind: 'audioinput', deviceId: id, label: id } as MediaDeviceInfo);

test('explicit refresh enumerates without capture, and choice uses exact constraints', async () => {
  let enumerations = 0, revoked = 0;
  const catalog = new CloudMicrophoneCatalog({ enumerateDevices: async () => { enumerations++; return [device('desk')]; } },
    () => {}, () => { revoked++; });
  assert.equal(enumerations, 0);
  assert.deepEqual(cloudMicrophoneConstraints(catalog.getState()), { audio: true, video: false });
  await catalog.refresh(); catalog.choose('device:desk');
  assert.deepEqual(cloudMicrophoneConstraints(catalog.getState()), { audio: { deviceId: { exact: 'desk' } }, video: false });
  assert.equal(enumerations, 1); assert.equal(revoked, 0);
  catalog.dispose();
});

test('removal or selection change revokes an active session and requires an explicit choice', async () => {
  let devices = [device('desk'), device('headset')], revoked = 0;
  const catalog = new CloudMicrophoneCatalog({ enumerateDevices: async () => devices }, () => {}, () => { revoked++; });
  await catalog.refresh(); catalog.choose('device:desk'); catalog.setActive(true);
  devices = [device('headset')]; await catalog.refresh();
  assert.equal(revoked, 1); assert.equal(catalog.getState().needsSelection, true);
  assert.equal(cloudMicrophoneConstraints(catalog.getState()), null);
  catalog.choose('device:headset'); catalog.setActive(true); catalog.choose('default');
  assert.equal(revoked, 2); assert.deepEqual(cloudMicrophoneConstraints(catalog.getState()), { audio: true, video: false });
  catalog.dispose();
});

test('stale enumeration and disposed results cannot override a newer selection', async () => {
  let resolve!: (value: MediaDeviceInfo[]) => void, calls = 0, updates = 0;
  const catalog = new CloudMicrophoneCatalog({ enumerateDevices: () => ++calls === 1
    ? new Promise(ok => { resolve = ok; }) : Promise.resolve([device('new')]) }, () => { updates++; }, () => {});
  const old = catalog.refresh(); await catalog.refresh(); catalog.choose('device:new');
  resolve([device('old')]); await old;
  assert.equal(catalog.getState().selected, 'new');
  const before = updates; catalog.dispose(); await catalog.refresh(); assert.equal(updates, before);
});

test('enumeration failure and changed default stop active capture without fallback', async () => {
  let fail = false, revoked = 0;
  const catalog = new CloudMicrophoneCatalog({ enumerateDevices: async () => {
    if (fail) throw Error('permission'); return [device('desk')];
  } }, () => {}, () => { revoked++; });
  catalog.setActive(true); catalog.deviceChanged();
  assert.equal(revoked, 1); assert.equal(cloudMicrophoneConstraints(catalog.getState()), null);
  catalog.choose('default'); await catalog.refresh(); catalog.choose('device:desk'); catalog.setActive(true);
  fail = true; await catalog.refresh(); assert.equal(revoked, 2);
  assert.equal(cloudMicrophoneConstraints(catalog.getState()), null);
  assert.equal(initialCloudMicrophoneState.needsSelection, false); catalog.dispose();
});
