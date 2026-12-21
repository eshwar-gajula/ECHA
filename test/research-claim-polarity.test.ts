import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { hasOpposingResearchStatement } from '../src/research-claim-polarity.js';
import { auditResearchCitationQuotes } from '../src/research-citation-support.js';

test('opposing explicit statements require the same literal subject, verb and predicate', () => {
  for (const [claim, source] of [
    ['The service is available.', 'The service is not available.'],
    ['The service is not available.', 'The service is available.'],
    ['The services were ready.', 'The services were not ready.'],
    ['The café is open.', 'The cafe\u0301 is not open.']
  ]) assert.equal(hasOpposingResearchStatement(claim!, source!), true);
  for (const [claim, source] of [
    ['The service is available.', 'The service was not available.'],
    ['The service is available.', 'The other service is not available.'],
    ['The service is available?', 'The service is not available.'],
    ['The service is available.', 'The service is not always available.'],
    ['The service is available.', 'The service is not available unless approved.'],
    ['The service is available.', 'The service is not available or ready.'],
    ['The service is available.', 'The service is not available. Another source disagrees.'],
    ['The service is available.', 'The service is available.']
  ]) assert.equal(hasOpposingResearchStatement(claim!, source!), false);
});

test('only a uniquely located quote can bind a conflicting source line', async () => {
  const text = 'The service is not available.\nThe service is available.\nThe service is not available.';
  const citation = { sourceId: 'source', sha256: createHash('sha256').update(text).digest('hex'), startLine: 1, endLine: 3 };
  const claim = 'The service is available.';
  const results = await auditResearchCitationQuotes([
    { claim, quote: 'not available', citation: { ...citation, endLine: 1 } },
    { claim, quote: 'not available', citation },
    { claim, quote: 'not available', citation: { ...citation, sha256: '0'.repeat(64) } }
  ], async () => text);
  assert.deepEqual(results.map(result => result.claimEvidence), ['contradicted-statement', 'review-required', 'unverified']);
});
