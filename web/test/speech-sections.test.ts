import assert from 'node:assert/strict';
import test from 'node:test';
import { LOCAL_SPEECH_REVIEW_SECTION_CHARACTERS, speechSections } from '../src/voice/speech-sections';

test('speech sections preserve order and prefer sentence and paragraph boundaries', () => {
  assert.deepEqual(speechSections('  First sentence. Second sentence. Third sentence.  ', 20),
    ['First sentence.', 'Second sentence.', 'Third sentence.']);
  assert.deepEqual(speechSections('First text.\n\nSecond text.\n\nThird text.', 20),
    ['First text.', 'Second text.', 'Third text.']);
  assert.deepEqual(speechSections('  short answer  ', 20), ['short answer']);
  assert.deepEqual(speechSections('  ', 20), []);
});

test('hard boundaries preserve surrogate pairs and bound every section', () => {
  const text = 'a'.repeat(9) + '😀' + 'b'.repeat(20);
  const parts = speechSections(text, 10);
  assert.equal(parts.join(''), text);
  assert.ok(parts.every(part => part.length <= 10 && !/[\uD800-\uDBFF]$|^[\uDC00-\uDFFF]/u.test(part)));
});

test('speech section limits reject invalid and oversized inputs', () => {
  for (const limit of [0, 1, 1.5, Infinity, 6_001]) assert.throws(() => speechSections('text', limit), /INVALID_SPEECH_SECTION_LIMIT/u);
  assert.throws(() => speechSections('x'.repeat(256_001), 6_000), /SPEECH_TEXT_TOO_LONG/u);
});

test('large answers produce bounded, ordered sections for direct navigation', () => {
  const text = 'A useful sentence for local reading. '.repeat(6_000).trim();
  const sections = speechSections(text, LOCAL_SPEECH_REVIEW_SECTION_CHARACTERS);
  assert.ok(sections.length > 500);
  assert.ok(sections.every(section => section.length <= LOCAL_SPEECH_REVIEW_SECTION_CHARACTERS));
  assert.equal(sections.join(' '), text);
});
