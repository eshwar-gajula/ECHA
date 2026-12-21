import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { assessResearchQuoteContext } from '../src/research-quote-context.js';

const citation = (text: string, startLine = 1, endLine = text.split(/\r\n|[\r\n]/u).length) => ({
  sourceId: 'source1', sha256: createHash('sha256').update(text).digest('hex'), startLine, endLine
});

test('identifies complete lines, partial quotations and negation in surrounding context', () => {
  const text = 'The product is not approved for release.\nThe review is pending.';
  assert.deepEqual(assessResearchQuoteContext(text, citation(text), 'approved for release'), {
    kind: 'partial-lines', matches: [{ startLine: 1, endLine: 1, completeLines: false }], additionalMatches: false
  });
  assert.deepEqual(assessResearchQuoteContext(text, citation(text), 'The product is not approved for release.'), {
    kind: 'complete-lines', matches: [{ startLine: 1, endLine: 1, completeLines: true }], additionalMatches: false
  });
});

test('preserves line ranges across wrapped text and rejects word fragments and paragraph joins', () => {
  const text = 'Café is open\r\nevery day.\r\n\r\nThe shop is closed.';
  assert.deepEqual(assessResearchQuoteContext(text, citation(text), 'Cafe\u0301 is open every day.').matches,
    [{ startLine: 1, endLine: 2, completeLines: true }]);
  assert.equal(assessResearchQuoteContext(text, citation(text), 'open every day. The shop').kind, 'not-found');
  assert.equal(assessResearchQuoteContext('disapproved', citation('disapproved'), 'approved').kind, 'not-found');
  assert.equal(assessResearchQuoteContext(text, citation(text, 4, 4), 'Café is open').kind, 'not-found');
});

test('reports repeated matches, caps evidence and rejects mismatched snapshots', () => {
  const text = Array(12).fill('The review is pending.').join('\n');
  const result = assessResearchQuoteContext(text, citation(text), 'The review is pending.');
  assert.equal(result.kind, 'ambiguous');
  assert.equal(result.matches.length, 8);
  assert.equal(result.additionalMatches, true);
  assert.equal(assessResearchQuoteContext(text + '!', citation(text), 'The review is pending.').kind, 'source-unavailable');
  assert.equal(assessResearchQuoteContext(undefined, citation(text), 'The review is pending.').kind, 'source-unavailable');
  assert.equal(assessResearchQuoteContext(text, { ...citation(text), endLine: 200 }, 'The review is pending.').kind, 'source-unavailable');
  assert.throws(() => assessResearchQuoteContext(text, { ...citation(text), endLine: 201 }, 'The review is pending.'), /INVALID_RESEARCH_QUOTE_CONTEXT/u);
  assert.throws(() => assessResearchQuoteContext(text, citation(text), 'tiny'), /INVALID_RESEARCH_QUOTE_CONTEXT/u);
});
