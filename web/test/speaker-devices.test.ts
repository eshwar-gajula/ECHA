import assert from 'node:assert/strict';
import test from 'node:test';
import { listLocalSpeakers, routeLocalSpeaker, type SpeakerOutput } from '../src/voice/speaker-devices';

test('speaker enumeration excludes inputs, duplicates and anonymous outputs', async () => {
  const devices = [
    { kind: 'audioinput', deviceId: 'mic', label: 'Microphone' },
    { kind: 'audiooutput', deviceId: 'one', label: ' Headset ' },
    { kind: 'audiooutput', deviceId: 'one', label: 'duplicate' },
    { kind: 'audiooutput', deviceId: '', label: '' },
    { kind: 'audiooutput', deviceId: 'two', label: '' }
  ] as MediaDeviceInfo[];
  assert.deepEqual(await listLocalSpeakers({ enumerateDevices: async () => devices }), [
    { id: 'one', label: 'Headset' }, { id: 'two', label: 'Speaker 2' }
  ]);
});

test('speaker routing supports default fallback and fails closed for unavailable selected outputs', async () => {
  const unsupported = {} as SpeakerOutput;
  await routeLocalSpeaker(unsupported, '');
  await assert.rejects(routeLocalSpeaker(unsupported, 'headset'), /SPEAKER_ROUTING_UNAVAILABLE/u);
  const requests: string[] = [];
  const supported = { async setSinkId(id: string) { requests.push(id); } } as SpeakerOutput;
  await routeLocalSpeaker(supported, 'headset'); await routeLocalSpeaker(supported, '');
  assert.deepEqual(requests, ['headset', '']);
  const failure = { async setSinkId() { throw new Error('private device details'); } } as unknown as SpeakerOutput;
  await assert.rejects(routeLocalSpeaker(failure, 'headset'), /^Error: SPEAKER_ROUTING_FAILED$/u);
  await assert.rejects(routeLocalSpeaker(supported, 'x'.repeat(1025)), /SPEAKER_INVALID/u);
});
