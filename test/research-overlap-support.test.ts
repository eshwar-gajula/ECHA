import assert from 'node:assert/strict';
import { test } from 'node:test';
import { researchOverlapSupport } from '../src/research-overlap-support.js';

const sentence = 'The city opened three new bicycle routes during the summer transport programme.';
const a = { sourceId: '4500000000000000', sha256: 'a'.repeat(64), url: 'https://news.example.org/a', startLine: 4,
  excerpt: 'Heading\n' + sentence };
const b = { sourceId: '4500000000000001', sha256: 'b'.repeat(64), url: 'https://city.example.net/b', startLine: 10,
  excerpt: sentence };

test('cross-host overlap retains exact hash-bound line support for review', () => {
  assert.deepEqual(researchOverlapSupport([a, b]), [{ kind: 'repeated-sentence', supports: [
    { sourceId: a.sourceId, sha256: a.sha256, startLine: 5, endLine: 5, quote: sentence },
    { sourceId: b.sourceId, sha256: b.sha256, startLine: 10, endLine: 10, quote: sentence }
  ] }]);
});

test('same host, different statements and invalid source bindings do not produce cues', () => {
  assert.deepEqual(researchOverlapSupport([a, { ...b, url: 'https://www.news.example.org/b' }]), []);
  assert.deepEqual(researchOverlapSupport([a, { ...b, excerpt: 'A different sentence.' }]), []);
  assert.throws(() => researchOverlapSupport([a, { ...b, sha256: 'invalid' }]), /INVALID_RESEARCH_PASSAGES/u);
  assert.throws(() => researchOverlapSupport(Array(21).fill(a)), /RESEARCH_EVIDENCE_LIMIT/u);
});

test('overlap does not conflate case-sensitive acronyms or compatibility notation', () => {
  const quote = 'The measured limit was 10⁶ bytes for the HTTP transport protocol.';
  const first = { ...a, excerpt: quote };
  assert.deepEqual(researchOverlapSupport([first, { ...b, excerpt: quote.replace('10⁶', '106') }]), []);
  assert.deepEqual(researchOverlapSupport([first, { ...b, excerpt: quote.replace('HTTP', 'http') }]), []);
  assert.equal(researchOverlapSupport([first, { ...b, excerpt: quote }]).length, 1);
});
