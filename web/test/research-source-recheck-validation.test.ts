import assert from 'node:assert/strict';
import test from 'node:test';
import { isCurrentResearchSourceRecheck } from '../src/ui/research-source-recheck-validation.js';

const source = { sourceId: '4500000000000001', sha256: 'a'.repeat(64) };
const valid = { ...source, status: 'unchanged', observedSha256: source.sha256, checkedAt: '2026-12-20T12:00:00.000Z', metadataChanges: [] };

test('accepts only a recheck bound to the exact saved source version', () => {
  assert.equal(isCurrentResearchSourceRecheck(valid, source), true);
  assert.equal(isCurrentResearchSourceRecheck({ ...valid, status: 'changed', observedSha256: 'b'.repeat(64), metadataChanges: ['title'] }, source), true);
  for (const result of [null, [], { ...valid, sourceId: 'other' }, { ...valid, sha256: 'b'.repeat(64) },
    { ...valid, observedSha256: 'not-a-hash' }, { ...valid, status: 'changed' },
    { ...valid, status: 'unchanged', observedSha256: 'b'.repeat(64) }, { ...valid, checkedAt: 'invalid' }])
    assert.equal(isCurrentResearchSourceRecheck(result, source), false);
});

test('rejects malformed or duplicate metadata changes', () => {
  for (const metadataChanges of [undefined, null, ['title', 'title'], ['unknown'], ['title', 'publication', 'modified', 'title']])
    assert.equal(isCurrentResearchSourceRecheck({ ...valid, metadataChanges }, source), false);
});
