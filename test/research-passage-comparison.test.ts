import assert from 'node:assert/strict';
import test from 'node:test';
import { compareResearchPassages, type ResearchPassage } from '../src/research-passage-comparison.js';

const passage = (sourceId: string, content: string, startLine = 1): ResearchPassage => ({
  sourceId, sha256: (sourceId === 'S1' ? 'a' : 'b').repeat(64), startLine, content
});

test('opposing statements link to exact original source versions and lines', () => {
  const result = compareResearchPassages([
    passage('S1', 'Introduction\nThe service is available.\nOther notes', 10),
    passage('S2', 'The service is not available.', 45)
  ]);
  assert.equal(result.length, 1);
  assert.equal(result[0]?.subject, 'the service');
  assert.deepEqual(result[0]?.statements.map(s => [s.polarity, s.support]), [
    ['affirmed', { sourceId: 'S1', sha256: 'a'.repeat(64), startLine: 11, endLine: 11, quote: 'The service is available.' }],
    ['negated', { sourceId: 'S2', sha256: 'b'.repeat(64), startLine: 45, endLine: 45, quote: 'The service is not available.' }]
  ]);
});

test('hedges, conditions, different subjects and same-source contradictions are not flagged', () => {
  assert.deepEqual(compareResearchPassages([
    passage('S1', 'The service is available.\nThe service is not available.\nThe service is usually available.'),
    passage('S2', 'The service is not available when offline.\nThe client is not available.\nThe service is possibly available.')
  ]), []);
});

test('deduplicates statements and rejects invalid source bindings', () => {
  const result = compareResearchPassages([
    passage('S1', 'The feature was enabled.\nThe feature was enabled.'),
    passage('S2', 'The feature was not enabled.')
  ]);
  assert.equal(result[0]?.statements.length, 2);
  assert.throws(() => compareResearchPassages([passage('S1', ''), passage('S1', '')]), /INVALID_RESEARCH_PASSAGES/u);
  assert.throws(() => compareResearchPassages([{ ...passage('S1', ''), startLine: -1 }]));
  assert.throws(() => compareResearchPassages([{ ...passage('S1', ''), sha256: 'invalid' }]));
  assert.throws(() => compareResearchPassages([passage('S1', 'x'.repeat(12001))]));
});

test('different tenses and qualified statements do not establish a disagreement', () => {
  assert.deepEqual(compareResearchPassages([
    passage('S1', 'The service was available.\nThe feature is enabled.'),
    passage('S2', 'The service is not available.\nThe feature is not enabled unless approved.\nThe feature is not enabled or ready.')
  ]), []);
  assert.equal(compareResearchPassages([
    passage('S1', 'The service was available.'), passage('S2', 'The service was not available.')
  ]).length, 1);
});
