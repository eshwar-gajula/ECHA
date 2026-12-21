import assert from 'node:assert/strict';
import test from 'node:test';
import { captionDrafts, MAX_CAPTION_IMPORT_BYTES, parseSpeechWebVtt, reviewedSpeechCaptions, speechCaptions, speechWebVtt } from '../src/voice/speech-captions.js';

test('validated captions export WebVTT with escaped text and precise timestamps', () => {
  const cues = [{ text: ' Hello <world> & friends ', timestamp: [0, 1.234] }, { text: 'Next', timestamp: [1.234, 2] }];
  assert.deepEqual(speechCaptions(cues, 2)?.[0], { text: 'Hello <world> & friends', timestamp: [0, 1.234] });
  assert.equal(speechWebVtt(cues, 2), 'WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.234\nHello &lt;world&gt; &amp; friends\n\n2\n00:00:01.234 --> 00:00:02.000\nNext\n');
});

test('caption export rejects missing, overlapping, invalid and out-of-bounds timing', () => {
  for (const cues of [null, [], [{ text: 'x', timestamp: [0, null] }], [{ text: 'x', timestamp: [0, 3] }],
    [{ text: 'x', timestamp: [0, 1] }, { text: 'y', timestamp: [.5, 2] }],
    [{ text: '-->\n', timestamp: [1, 1] }], [{ text: '\u0000', timestamp: [0, 1] }]])
    assert.equal(speechWebVtt(cues, 2), null);
  assert.equal(speechWebVtt([{ text: 'x', timestamp: [0, 1] }], Infinity), null);
});

test('caption edits are independent, bounded and revalidated before export', () => {
  const cues = [{ text: 'Original', timestamp: [0, .5] as [number, number] }, { text: 'Next', timestamp: [.5, .9996] as [number, number] }];
  const drafts = captionDrafts(cues, .9996);
  assert.equal(drafts[1]?.end, '0.999');
  drafts[0]!.text = 'Corrected'; drafts[0]!.end = '0.4';
  const edited = reviewedSpeechCaptions(drafts, .9996);
  assert.equal(edited?.[0]?.text, 'Corrected'); assert.equal(cues[0]?.text, 'Original');
  for (const end of ['0.6', '1', '-1', '1e0', '0.0001', '']) {
    assert.equal(reviewedSpeechCaptions([{ ...drafts[0]!, end }, drafts[1]!], .9996), null);
  }
  assert.equal(reviewedSpeechCaptions([{ ...drafts[0]!, text: '\0' }], 1), null);
});

test('plain WebVTT imports round-trip escaped captions and support CRLF and identifiers', () => {
  const cues = [{ text: 'A < B & C', timestamp: [0, .5] as [number, number] }];
  const vtt = speechWebVtt(cues, 1)!;
  assert.deepEqual(parseSpeechWebVtt('\uFEFF' + vtt.replace(/\n/gu, '\r\n'), 1), cues);
  assert.deepEqual(parseSpeechWebVtt('WEBVTT\n\n00:00.000 --> 00:00.500\nHello\n', 1),
    [{ text: 'Hello', timestamp: [0, .5] }]);
});

test('WebVTT import rejects unsupported markup, settings, malformed and out-of-range cues', () => {
  for (const vtt of ['not vtt', 'WEBVTT\n\n', 'WEBVTT\n\n00:00.000 --> 00:02.000\nHello',
    'WEBVTT\n\n00:00.000 --> 00:00.500 align:start\nHello', 'WEBVTT\n\n00:00.000 --> 00:00.500\n<b>Hello</b>',
    'WEBVTT\n\n00:00.000 --> 00:00.500\nOne\n\n00:00.400 --> 00:00.600\nTwo',
    'WEBVTT\n\n00:99.000 --> 00:00.500\nHello', 'WEBVTT\n\n00:00.000 --> 00:00.500\n' + 'x'.repeat(MAX_CAPTION_IMPORT_BYTES)])
    assert.equal(parseSpeechWebVtt(vtt, 1), null);
});
