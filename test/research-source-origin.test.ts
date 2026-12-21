import assert from 'node:assert/strict';
import { test } from 'node:test';
import { researchSourceOrigin } from '../src/research-source-origin.js';
import { assessResearchEvidence } from '../src/research-evidence-quality.js';
import { diversifyResearchOrigins } from '../src/research-multi-search.js';
import { passageCorroboration } from '../src/research-publication-evidence.js';

test('www aliases share diversity identity while original URLs remain intact', () => {
  assert.equal(researchSourceOrigin('https://WWW.news.example.org/a'), 'https://news.example.org');
  assert.equal(researchSourceOrigin('https://news.example.org/b'), 'https://news.example.org');
  assert.notEqual(researchSourceOrigin('https://science.example.org/b'), 'https://news.example.org');
  assert.throws(() => researchSourceOrigin('https://user@news.example.org/a'));
  const ranked = ['https://news.example.org/a', 'https://www.news.example.org/b', 'https://other.example.net/c'].map(url => ({ url }));
  assert.deepEqual(diversifyResearchOrigins(ranked, 2), [ranked[0], ranked[2]]);
  assert.deepEqual(diversifyResearchOrigins(ranked, 3), [ranked[0], ranked[2], ranked[1]]);
});

test('evidence groups aliases but retains exact publisher origins in assessments', () => {
  const sources = ['https://news.example.org/a', 'https://www.news.example.org/b', 'https://other.example.net/c'].map((url, i) => ({
    sourceId: String(i + 1), sha256: String(i + 1).repeat(64), location: { kind: 'https' as const, url }, passage: 'Evidence.'
  }));
  const report = assessResearchEvidence(sources);
  assert.deepEqual(report.sharedOrigins, [['1', '2']]);
  assert.deepEqual(report.sources.map(s => s.origin), ['https://news.example.org', 'https://www.news.example.org', 'https://other.example.net']);
});

test('alias copies cannot be counted as cross-host corroboration', () => {
  const excerpt = 'The city opened three new bicycle routes during the summer transport programme.';
  const passages = ['https://news.example.org/a', 'https://www.news.example.org/b', 'https://other.example.net/c'].map((url, i) => ({
    sourceId: String(i + 1), sha256: String(i + 1).repeat(64), url, excerpt
  }));
  assert.deepEqual(passageCorroboration(passages).map(p => p.matchingSourceIds), [['3'], ['3'], ['1', '2']]);
});
