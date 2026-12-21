import assert from 'node:assert/strict';
import test from 'node:test';
import { createVoiceTurnTiming } from '../src/voice/voice-turn-timing';

test('voice timing reports first events only and separates preview from final transcription', () => {
  let time = 100;
  const timing = createVoiceTurnTiming(() => time);
  assert.deepEqual(timing.snapshot(), { captureToSpeechMs: null, speechToPreviewMs: null, stopToTranscriptMs: null });
  time = 150; timing.speechStarted(); time = 200; timing.speechStarted();
  time = 475; timing.previewReady(); time = 500; timing.previewReady();
  time = 600; timing.stopped(); time = 1000; timing.finished();
  assert.deepEqual(timing.snapshot(), { captureToSpeechMs: 50, speechToPreviewMs: 325, stopToTranscriptMs: 400 });
});

test('missing or out-of-order events are not presented as measured latency', () => {
  let time = 10;
  const timing = createVoiceTurnTiming(() => time);
  timing.previewReady(); time = 20; timing.speechStarted(); timing.stopped(); time = 15; timing.finished();
  assert.deepEqual(timing.snapshot(), { captureToSpeechMs: 10, speechToPreviewMs: null, stopToTranscriptMs: null });
});
