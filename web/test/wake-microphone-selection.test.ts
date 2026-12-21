import { randomUUID as fixtureRandomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createWakeListener } from '../src/voice/wake-listener';
import type { BeginMicrophoneCaptureOptions } from '../src/ui/local-microphone-capture';

const tick = () => new Promise<void>(resolve => setImmediate(resolve));

test('wake and consented follow-up use the same explicitly selected microphone', async () => {
  const captures: BeginMicrophoneCaptureOptions[] = [];
  const listener = createWakeListener({ apiToken: fixtureRandomUUID(), onState() {}, onWake() {}, onTranscript() {},
    dependencies: {
      beginCapture: () => true, endCapture() {},
      async capture(options) {
        captures.push(options);
        return { active: true, cancel() {}, async stop() { throw new Error('Unexpected stop'); } };
      },
      recognizer: () => ({ async transcribeAudio() { return { text: 'Hey ECHA' }; }, cancel() {}, dispose() {} })
    } });
  try {
    await listener.start(true, 'selected-input');
    assert.equal(captures[0]?.deviceId, 'selected-input');
    const samples = new Float32Array([0.2, 0.3]);
    captures[0]!.onLiveSpeechSegment!({ samples, sampleRate: 16000, durationMs: 1 });
    await tick();
    assert.equal(captures.length, 2);
    assert.equal(captures[1]?.deviceId, 'selected-input');
    assert.deepEqual([...samples], [0, 0]);
  } finally { listener.dispose(); }
});

test('default wake capture does not supply a device override', async () => {
  let capture: BeginMicrophoneCaptureOptions | undefined;
  const listener = createWakeListener({ apiToken: fixtureRandomUUID(), onState() {}, onWake() {},
    dependencies: { beginCapture: () => true, endCapture() {}, async capture(options) {
      capture = options;
      return { active: true, cancel() {}, async stop() { throw new Error(); } };
    } } });
  try {
    await listener.start();
    assert.equal(capture?.deviceId, undefined);
  } finally { listener.dispose(); }
});
