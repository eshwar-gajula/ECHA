import assert from 'node:assert/strict';
import test from 'node:test';
import { listLocalMicrophones, microphoneChoiceValue, parseMicrophoneChoice, reconcileMicrophoneSelection } from '../src/voice/microphone-devices';
import { beginMicrophoneCapture } from '../src/ui/local-microphone-capture';

test('device enumeration filters non-input, duplicate and anonymous devices', async () => {
  const devices = [
    { kind: 'audioinput', deviceId: 'one', label: ' Desk mic ' }, { kind: 'audioinput', deviceId: 'one', label: 'duplicate' },
    { kind: 'audiooutput', deviceId: 'speaker', label: 'Speaker' }, { kind: 'audioinput', deviceId: '', label: '' },
    { kind: 'audioinput', deviceId: 'two', label: '' }
  ];
  const result = await listLocalMicrophones({ enumerateDevices: async () => devices as MediaDeviceInfo[] });
  assert.deepEqual(result, [{ id: 'one', label: 'Desk mic' }, { id: 'two', label: 'Microphone 2' }]);
});

test('invalid selected microphone is rejected before accessing browser hardware', async () => {
  await assert.rejects(beginMicrophoneCapture({ deviceId: '' }), /selected microphone is invalid/u);
  await assert.rejects(beginMicrophoneCapture({ deviceId: 'x'.repeat(1025) }), /selected microphone is invalid/u);
});

test('device refresh retains present inputs and resets removed inputs to system default', () => {
  const devices = [{ id: 'desk', label: 'Desk' }];
  assert.deepEqual(reconcileMicrophoneSelection('desk', devices), { selected: 'desk', removed: false });
  assert.deepEqual(reconcileMicrophoneSelection('headset', devices), { selected: '', removed: true });
  assert.deepEqual(reconcileMicrophoneSelection('', []), { selected: '', removed: false });
});

test('removed microphone requires a fresh explicit choice and rejects stale device options', () => {
  const devices = [{ id: 'desk', label: 'Desk' }, { id: 'default', label: 'Device named default' }];
  assert.equal(microphoneChoiceValue('', true), '');
  assert.equal(microphoneChoiceValue('', false), 'default');
  assert.equal(microphoneChoiceValue('default', false), 'device:default');
  assert.equal(parseMicrophoneChoice('', devices), null);
  assert.equal(parseMicrophoneChoice('device:headset', devices), null);
  assert.equal(parseMicrophoneChoice('default', devices), '');
  assert.equal(parseMicrophoneChoice('device:default', devices), 'default');
  assert.equal(parseMicrophoneChoice('device:desk', devices), 'desk');
});
