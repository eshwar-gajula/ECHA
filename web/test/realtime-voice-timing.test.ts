import assert from 'node:assert/strict';
import test from 'node:test';
import { createRealtimeVoiceTiming } from '../src/voice/realtime-voice-timing.js';

test('reports browser event latency and measures only acknowledged interruptions', () => {
  let clock = 10;
  const timing = createRealtimeVoiceTiming(() => clock);
  assert.deepEqual(timing.snapshot(), { requestToListeningMs: null, requestToPlaybackMs: null, interruptAcknowledgmentMs: null,
    speechStopToPlaybackMs: null });
  clock = 35; timing.listening(); timing.ingest({ type: 'response.created', response: { id: 'r1' } });
  clock = 80; timing.ingest({ type: 'output_audio_buffer.started', response_id: 'r1' });
  clock = 100; timing.listening(); timing.interruptRequested();
  assert.equal(timing.snapshot().interruptAcknowledgmentMs, null);
  clock = 117; timing.ingest({ type: 'output_audio_buffer.cleared', response_id: 'r1' });
  clock = 200; timing.ingest({ type: 'output_audio_buffer.stopped', response_id: 'r1' });
  assert.deepEqual(timing.snapshot(), { requestToListeningMs: 25, requestToPlaybackMs: 70, interruptAcknowledgmentMs: 17,
    speechStopToPlaybackMs: null });
  timing.ingest({ type: 'response.created', response: { id: 'r2' } });
  timing.ingest({ type: 'output_audio_buffer.started', response_id: 'r2' });
  timing.interruptRequested(); clock = 195; timing.ingest({ type: 'output_audio_buffer.cleared', response_id: 'r2' });
  assert.equal(timing.snapshot().interruptAcknowledgmentMs, null, 'A clock reversal cannot produce a latency');
});

test('pairs speech stops with matching response playback and ignores stale or duplicate events', () => {
  let clock = 0;
  const timing = createRealtimeVoiceTiming(() => clock);
  const emit = (event: unknown) => timing.ingest(event);
  emit({ type: 'input_audio_buffer.speech_started', item_id: 'item1' });
  clock = 100; emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'other' });
  emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'item1' });
  clock = 120; emit({ type: 'response.created', response: { id: 'resp1' } });
  clock = 150; emit({ type: 'output_audio_buffer.started', response_id: 'old' });
  assert.equal(timing.snapshot().speechStopToPlaybackMs, null);
  clock = 180; emit({ type: 'output_audio_buffer.started', response_id: 'resp1' });
  assert.equal(timing.snapshot().speechStopToPlaybackMs, 80);
  timing.interruptRequested(); clock = 200;
  emit({ type: 'output_audio_buffer.cleared', response_id: 'old' });
  assert.equal(timing.snapshot().interruptAcknowledgmentMs, null);
  clock = 210; emit({ type: 'output_audio_buffer.cleared', response_id: 'resp1' });
  assert.equal(timing.snapshot().interruptAcknowledgmentMs, 30);
  emit({ type: 'input_audio_buffer.speech_started', item_id: 'item2' });
  clock = 230; emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'item2' });
  emit({ type: 'response.created', response: { id: 'resp1' } });
  emit({ type: 'output_audio_buffer.started', response_id: 'resp1' });
  assert.equal(timing.snapshot().speechStopToPlaybackMs, 80);
  emit({ type: 'response.created', response: { id: 'resp2' } });
  clock = 260; emit({ type: 'output_audio_buffer.started', response_id: 'resp2' });
  assert.equal(timing.snapshot().speechStopToPlaybackMs, 30);
});

test('overlapping and cancelled turns do not produce a latency measurement', () => {
  let clock = 0;
  const timing = createRealtimeVoiceTiming(() => clock);
  const emit = (event: unknown) => timing.ingest(event);
  emit({ type: 'input_audio_buffer.speech_started', item_id: 'a' });
  clock = 5; emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'a' });
  emit({ type: 'response.created', response: { id: 'ra' } });
  emit({ type: 'input_audio_buffer.speech_started', item_id: 'b' });
  emit({ type: 'output_audio_buffer.started', response_id: 'ra' });
  clock = 20; emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'b' });
  emit({ type: 'response.created', response: { id: 'rb' } });
  emit({ type: 'response.done', response: { id: 'rb', status: 'cancelled' } });
  clock = 30; emit({ type: 'output_audio_buffer.started', response_id: 'rb' });
  assert.equal(timing.snapshot().speechStopToPlaybackMs, null);
});
