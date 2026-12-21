import assert from 'node:assert/strict';
import test from 'node:test';
import { citationAuditLabel, quoteContextWarning } from '../src/ui/research-citation-audit';

test('citation review warns about partial and repeated quotes without changing support status', () => {
  const partial = { kind: 'partial-lines' as const, matches: [{ startLine: 2, endLine: 2, completeLines: false }], additionalMatches: false };
  assert.match(quoteContextWarning(partial), /Surrounding wording may change/u);
  assert.match(quoteContextWarning({ ...partial, kind: 'ambiguous' }), /multiple times/u);
  assert.equal(quoteContextWarning({ ...partial, kind: 'complete-lines' }), '');
  assert.match(citationAuditLabel({ status: 'supported-quote', claimEvidence: 'review-required', quoteContext: partial }), /Surrounding wording/u);
});
