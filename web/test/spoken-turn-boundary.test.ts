import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSpokenTurnBoundary } from '../src/voice/spoken-turn-boundary';

test('an opted-in turn ends once after speech and a completed segment', () => {
  const turn = createSpokenTurnBoundary(true);
  assert.equal(turn.segmentEnded(), false, 'initial silence cannot end capture');
  turn.speechStarted();
  assert.equal(turn.segmentEnded(), true);
  assert.equal(turn.segmentEnded(), false, 'a duplicate segment cannot stop twice');
});

test('manual mode never ends automatically', () => {
  const turn = createSpokenTurnBoundary(false);
  turn.speechStarted();
  assert.equal(turn.segmentEnded(), false);
});

test('cancelled captures reject late speech and segment callbacks', () => {
  const previous = createSpokenTurnBoundary(true);
  previous.speechStarted();
  previous.dispose();
  previous.speechStarted();
  assert.equal(previous.segmentEnded(), false);
  const current = createSpokenTurnBoundary(true);
  assert.equal(current.segmentEnded(), false, 'a previous capture cannot arm the next one');
});
