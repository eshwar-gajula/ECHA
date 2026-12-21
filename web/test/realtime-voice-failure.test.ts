import assert from 'node:assert/strict';
import test from 'node:test';
import { realtimeVoiceFailureMessage } from '../src/voice/realtime-voice-failure.js';

test('microphone failures give actionable guidance and never expose exception details', () => {
  for (const [name, expected] of [['NotAllowedError', /permissions/u], ['NotFoundError', /Connect an input/u],
    ['NotReadableError', /other applications/u], ['OverconstrainedError', /Choose an input/u], ['TimeoutError', /timed out/u]] as const) {
    const error = new Error('private device identifier'); error.name = name;
    const message = realtimeVoiceFailureMessage(error);
    assert.match(message, expected); assert.doesNotMatch(message, /private device identifier/u);
  }
  assert.match(realtimeVoiceFailureMessage(null), /could not continue/u);
  assert.match(realtimeVoiceFailureMessage(new Error('VOICE_CAPTURE_BUSY')), /Another voice input is active/u);
});
