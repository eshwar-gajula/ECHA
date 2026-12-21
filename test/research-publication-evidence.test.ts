import assert from 'node:assert/strict';
import { test } from 'node:test';
import { passageCorroboration, publicationEvidence } from '../src/research-publication-evidence.js';

const now = Date.parse('2026-12-18T00:00:00Z');
test('publication evidence identifies publisher metadata and article JSON-LD', () => {
  assert.deepEqual(publicationEvidence('<meta content="2025-05-10" property="article:published_time">', now),
    { date: '2025-05-10T00:00:00.000Z', basis: 'publisher-meta' });
  const json = '<script type="application/ld+json">{"@graph":[{"@type":"NewsArticle","datePublished":"2025-05-10T14:30:00Z"}]}</script>';
  assert.deepEqual(publicationEvidence(json, now), { date: '2025-05-10T14:30:00.000Z', basis: 'article-jsonld' });
});

test('modified, future, invalid and conflicting dates remain unknown', () => {
  for (const html of [
    '<meta property="article:modified_time" content="2025-01-01">',
    '<meta name="pubdate" content="2027-01-01">',
    '<meta name="pubdate" content="2025-02-31">',
    '<meta name="pubdate" content="2025-01-01"><meta name="datepublished" content="2025-02-01">',
    '<script type="application/ld+json">{"@type":"Person","datePublished":"2025-01-01"}</script>'
  ]) assert.equal(publicationEvidence(html, now), null);
  assert.equal(publicationEvidence('x'.repeat(512_001), now), null);
});

test('publication timestamps do not normalize invalid clock values or offsets', () => {
  for (const date of ['2025-05-10T24:00:00Z', '2025-05-10T12:60:00Z', '2025-05-10T12:00:60Z',
    '2025-05-10T12:00:00+14:30', '2025-05-10T12:00:00+25:00']) {
    assert.equal(publicationEvidence(`<meta name="pubdate" content="${date}">`, now), null, date);
  }
  assert.deepEqual(publicationEvidence('<meta name="pubdate" content="2025-05-10T12:30:00+05:30">', now),
    { date: '2025-05-10T07:00:00.000Z', basis: 'publisher-meta' });
});

test('corroboration requires exact substantial sentences on distinct hosts and preserves version binding', () => {
  const excerpt = 'The city opened three new bicycle routes during the summer transport programme.';
  const passages = [
    { sourceId: 'a', sha256: 'hash-a', url: 'https://news.example.org/a', excerpt },
    { sourceId: 'b', sha256: 'hash-b', url: 'https://news.example.org/b', excerpt },
    { sourceId: 'c', sha256: 'hash-c', url: 'https://city.example.net/c', excerpt },
    { sourceId: 'd', sha256: 'hash-d', url: 'https://other.example.com/d', excerpt: 'A different assertion.' }
  ];
  const result = passageCorroboration(passages);
  assert.deepEqual(result[0], { sourceId: 'a', sha256: 'hash-a', matchingSourceIds: ['c'] });
  assert.deepEqual(result[2]?.matchingSourceIds, ['a', 'b']);
  assert.deepEqual(result[3]?.matchingSourceIds, []);
  assert.throws(() => passageCorroboration(Array(33).fill(passages[0])), /EVIDENCE_LIMIT/u);
});

test('corroboration preserves case and scientific notation in source text', () => {
  const excerpt = 'The measured limit was 10⁶ bytes for the HTTP transport protocol.';
  const base = { sourceId: 'a', sha256: 'a'.repeat(64), url: 'https://one.example.org/a', excerpt };
  const result = passageCorroboration([base,
    { ...base, sourceId: 'b', url: 'https://two.example.net/b', excerpt: excerpt.replace('10⁶', '106') },
    { ...base, sourceId: 'c', url: 'https://three.example.com/c', excerpt: excerpt.replace('HTTP', 'http') }]);
  assert.ok(result.every(item => item.matchingSourceIds.length === 0));
});
