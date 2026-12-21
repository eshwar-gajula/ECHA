import assert from 'node:assert/strict';
import test from 'node:test';
import { createSpeechPlaybackCoordinator } from '../src/voice/speech-playback';

test('local speech interruption pauses the active player and publishes state once', () => {
  const playback = createSpeechPlaybackCoordinator();
  let pauses = 0, updates = 0;
  const player = { pause: () => { pauses++; } };
  const unsubscribe = playback.subscribe(() => { updates++; });
  playback.start(player); assert.equal(playback.getSnapshot(), true);
  assert.equal(playback.interrupt(), true); assert.equal(pauses, 1);
  assert.equal(playback.getSnapshot(), false); assert.equal(playback.interrupt(), false);
  assert.equal(updates, 2); unsubscribe();
});

test('capture interrupts playback, rejects concurrent playback and only its owner can release it', () => {
  const playback = createSpeechPlaybackCoordinator();
  const owner = {}, other = {};
  let first = 0, second = 0;
  const a = { pause: () => { first++; } }, b = { pause: () => { second++; } };
  playback.start(a); playback.beginCapture(owner); assert.equal(first, 1);
  playback.endCapture(other); playback.start(b); assert.equal(second, 1); assert.equal(playback.getSnapshot(), false);
  playback.endCapture(owner); playback.start(b); assert.equal(playback.getSnapshot(), true);
  playback.stopped(a); assert.equal(playback.getSnapshot(), true);
  playback.stopped(b); assert.equal(playback.getSnapshot(), false);
});

test('starting a second local player pauses the first and ignores its later pause event', () => {
  const playback = createSpeechPlaybackCoordinator();
  let pauses = 0;
  const first = { pause: () => { pauses++; } }, second = { pause: () => {} };
  playback.start(first); playback.start(second); playback.stopped(first);
  assert.equal(pauses, 1); assert.equal(playback.getSnapshot(), true);
  playback.stopped(second); assert.equal(playback.getSnapshot(), false);
});

test('opt-in capture can interrupt the current player while blocking new playback', () => {
  const playback = createSpeechPlaybackCoordinator();
  const owner = {}, other = {};
  let firstPauses = 0, secondPauses = 0;
  const first = { pause: () => { firstPauses++; } }, second = { pause: () => { secondPauses++; } };
  playback.start(first);
  assert.equal(playback.beginCapture(owner, { keepPlaying: true }), true);
  assert.equal(playback.getSnapshot(), true);
  assert.equal(firstPauses, 0);
  assert.equal(playback.beginCapture(other), false);
  playback.endCapture(other);
  playback.start(second);
  assert.equal(secondPauses, 1);
  assert.equal(playback.interrupt(), true);
  assert.equal(firstPauses, 1);
  assert.equal(playback.getSnapshot(), false);
  playback.endCapture(owner);
  playback.start(second);
  assert.equal(playback.getSnapshot(), true);
});

test('falling back to exclusive capture pauses existing playback immediately', () => {
  const playback = createSpeechPlaybackCoordinator();
  const owner = {};
  let pauses = 0;
  playback.start({ pause: () => { pauses++; } });
  playback.beginCapture(owner, { keepPlaying: true });
  playback.beginCapture(owner);
  assert.equal(pauses, 1);
  assert.equal(playback.getSnapshot(), false);
});

test('local file preview and generated speech share playback ownership during microphone capture', () => {
  const playback = createSpeechPlaybackCoordinator();
  const capture = {};
  const calls: string[] = [];
  const preview = { pause() { calls.push('preview'); } };
  const answer = { pause() { calls.push('answer'); } };
  playback.start(preview);
  playback.start(answer);
  assert.deepEqual(calls, ['preview']);
  playback.stopped(preview); // A delayed pause event cannot release the newer player.
  assert.equal(playback.getSnapshot(), true);
  playback.beginCapture(capture);
  assert.deepEqual(calls, ['preview', 'answer']);
  playback.start(preview); // Native controls can request play during capture.
  assert.deepEqual(calls, ['preview', 'answer', 'preview']);
  assert.equal(playback.getSnapshot(), false);
  playback.endCapture(capture);
  playback.start(preview);
  assert.equal(playback.getSnapshot(), true);
  playback.stopped(preview); // Preview cleanup releases ownership.
  assert.equal(playback.getSnapshot(), false);
});
