import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeTranscript } from '../src/voice/realtime-transcript.js';

const input = (id: string, text: string, index = 0) => ({ type: 'conversation.item.input_audio_transcription.completed', item_id: id, content_index: index, transcript: text });
const output = (id: string, text: string, index = 0) => ({ type: 'response.output_audio_transcript.done', item_id: id, content_index: index, transcript: text });
const link = (id: string, previous: string | null) => ({ type: 'conversation.item.added', item: { id }, previous_item_id: previous });

test('completed transcripts are ordered by conversation item links despite asynchronous transcription', () => {
  const transcript = new RealtimeTranscript();
  transcript.ingest(link('a', null)); transcript.ingest(link('b', 'a')); transcript.ingest(link('c', 'b'));
  transcript.ingest(output('c', 'Third')); transcript.ingest(input('a', 'First')); transcript.ingest(output('b', 'Second'));
  assert.deepEqual(transcript.snapshot().map(entry => entry.text), ['First', 'Second', 'Third']);
  assert.deepEqual(transcript.snapshot().map(entry => entry.role), ['user', 'assistant', 'assistant']);
  assert.equal(transcript.ingest(input('a', 'Duplicate')), false);
  transcript.ingest(input('a', 'Another part', 1));
  assert.deepEqual(transcript.snapshot().slice(0, 2).map(entry => entry.id), ['a:0', 'a:1']);
});

test('ignores partial, malformed, unsafe and duplicate events and removes truncated items', () => {
  const transcript = new RealtimeTranscript();
  for (const event of [null, [], {}, { ...input('a', 'Hi'), type: 'conversation.item.input_audio_transcription.delta' },
    input('../bad', 'Hi'), input('a', 'Hi', -1), input('a', 'Hi', 32), input('a', '\u0000\u202e'), { ...input('a', 'Hi'), transcript: 3 }])
    assert.equal(transcript.ingest(event), false);
  assert.equal(transcript.ingest(output('a', 'Hi\u0000 there\u202e')), true);
  assert.equal(transcript.snapshot()[0]?.text, 'Hi there');
  assert.equal(transcript.ingest({ type: 'conversation.item.truncated', item_id: 'a' }), true);
  assert.equal(transcript.ingest(output('a', 'Late')), false);
  assert.deepEqual(transcript.snapshot(), []);
});

test('limits individual text, total text and item count and clears all state', () => {
  const transcript = new RealtimeTranscript();
  for (let i = 0; i < 100; i++) transcript.ingest(input(`item_${i}`, 'x'.repeat(5000)));
  const snapshot = transcript.snapshot();
  assert.ok(snapshot.length <= 40);
  assert.ok(snapshot.every(entry => entry.text.length <= 4000));
  assert.ok(snapshot.reduce((sum, entry) => sum + entry.text.length, 0) <= 32000);
  snapshot[0] && Object.assign(snapshot[0], { text: 'mutated' });
  assert.notEqual(transcript.snapshot()[0]?.text, 'mutated');
  transcript.clear(); assert.deepEqual(transcript.snapshot(), []);
});

test('handles missing and cyclic links without recursion loops', () => {
  const transcript = new RealtimeTranscript();
  transcript.ingest(link('a', 'b')); transcript.ingest(link('b', 'a'));
  transcript.ingest(input('a', 'A')); transcript.ingest(output('b', 'B'));
  assert.equal(transcript.snapshot().length, 2);
});
