import assert from 'node:assert/strict';
import test from 'node:test';
import { assessResearchEvidence, type EvidenceSource } from '../src/research-evidence-quality.js';

const now = Date.parse('2025-01-01T00:00:00Z');
const source = (sourceId: string, passage: string, overrides: Partial<EvidenceSource> = {}): EvidenceSource => ({
  sourceId, sha256: 'a'.repeat(64), location: { kind: 'https', url: 'https://docs.example.org/guide' }, passage, ...overrides
});

test('identical content versions warn across origins even for short passages', () => {
  const result = assessResearchEvidence([
    source('1', 'Rate: 5', { location: { kind: 'https', url: 'https://one.example.org/a' } }),
    source('2', 'Rate: 5', { location: { kind: 'https', url: 'https://two.example.net/b' } }),
    source('3', 'Different', { sha256: 'b'.repeat(64) })
  ], now);
  assert.match(result.sources[0]?.observations.join(' ') ?? '', /hash also appears in source 2/u);
  assert.match(result.sources[1]?.observations.join(' ') ?? '', /hash also appears in source 1/u);
  assert.doesNotMatch(result.sources[2]?.observations.join(' ') ?? '', /Identical saved content/u);
  assert.deepEqual(result.sharedOrigins, []);
});

test('keeps publisher, index and modification dates distinct and groups shared origins', () => {
  const report = assessResearchEvidence([
    source('1', '', { publishedAt: '2024-01-01', publicationBasis: 'publisher-metadata', modifiedAt: '2024-02-01' }),
    source('2', '', { publishedAt: '2024-03-01', publicationBasis: 'search-index' }),
    source('3', '', { location: { kind: 'project-file' }, modifiedAt: '2024-04-01', publishedAt: '2024-05-01' })
  ], now);
  assert.deepEqual(report.sources[0]?.publication, { date: '2024-01-01T00:00:00.000Z', basis: 'publisher-metadata' });
  assert.equal(report.sources[1]?.publication.basis, 'search-index');
  assert.deepEqual(report.sources[2]?.publication, { date: null, basis: 'unknown' });
  assert.match(report.sources[2]?.observations.join(' ') ?? '', /does not establish publication/u);
  assert.deepEqual(report.sharedOrigins, [['1', '2']]);
});

test('flags differing explicit numeric statements for review without inferring truth', () => {
  const report = assessResearchEvidence([
    source('1', 'Latency is 24 ms.\nCapacity: 100 GB\nThis may vary with load.'),
    source('2', 'Latency is 30 ms.\nCapacity: 100 GB'),
    source('3', 'Latency is 24 ms.\nLatency is 30 seconds.')
  ], now);
  assert.deepEqual(report.disagreements.map(({ subject, unit, statements }) => ({ subject, unit,
    statements: statements.map(({ sourceId, value }) => ({ sourceId, value })) })), [{ subject: 'latency', unit: 'ms', statements: [
      { sourceId: '1', value: '24' }, { sourceId: '2', value: '30' }, { sourceId: '3', value: '24' }, { sourceId: '3', value: '30000' }
    ] }]);
  assert.deepEqual(report.disagreements[0]?.statements[0]?.support, { sourceId: '1', sha256: 'a'.repeat(64),
    startLine: 1, endLine: 1, quote: 'Latency is 24 ms.' });
});

test('compares compatible quantities without false disagreements from unit conversion', () => {
  const equivalent = assessResearchEvidence([
    source('1', 'Latency is 24 ms.\nCapacity is 1 MB.\nUtilization is 12.5%.'),
    source('2', 'Latency is 0.024 seconds.\nCapacity is 1000 KB.\nUtilization is 12.500 percent.')
  ], now);
  assert.deepEqual(equivalent.disagreements, []);
  const different = assessResearchEvidence([
    source('1', 'Capacity is 1 MB.\nLatency is 24 ms.'),
    source('2', 'Capacity is 1 MiB.\nLatency is 0.025 seconds.')
  ], now);
  assert.deepEqual(different.disagreements.map(({ subject, unit, statements }) => ({ subject, unit, values: statements.map(s => s.value) })), [
    { subject: 'capacity', unit: 'bytes', values: ['1000000', '1048576'] },
    { subject: 'latency', unit: 'ms', values: ['24', '25'] }
  ]);
  assert.equal(different.disagreements[0]?.statements[1]?.support.quote, 'Capacity is 1 MiB.');
  assert.deepEqual(assessResearchEvidence([source('1', 'Capacity is 1 Mb.'), source('2', 'Capacity is 2 MB.')], now).disagreements, []);
});

test('numeric evidence preserves original line offsets and exact source versions', () => {
  const result = assessResearchEvidence([
    source('1', 'Intro\r\n  Latency is 24 ms.  ', { startLine: 42 }),
    source('2', 'Latency is 30 ms.', { startLine: 100, sha256: 'b'.repeat(64) })
  ], now);
  assert.deepEqual(result.disagreements[0]?.statements.map(statement => statement.support), [
    { sourceId: '1', sha256: 'a'.repeat(64), startLine: 43, endLine: 43, quote: 'Latency is 24 ms.' },
    { sourceId: '2', sha256: 'b'.repeat(64), startLine: 100, endLine: 100, quote: 'Latency is 30 ms.' }
  ]);
  assert.throws(() => assessResearchEvidence([source('1', '', { startLine: 0 })], now));
});

test('separates historical measurements from current values and skips conditional statements', () => {
  const result = assessResearchEvidence([
    source('1', 'Latency was 24 ms.\nIf latency is 80 ms.\nCapacity was 1 GB.'),
    source('2', 'Latency is 30 ms.\nIf latency is 90 ms.\nCapacity: 2 GB.')
  ], now);
  assert.deepEqual(result.disagreements, []);
  const comparable = assessResearchEvidence([
    source('1', 'Latency was 24 ms.\nCapacity equals 1 GB.'),
    source('2', 'Latency was 30 ms.\nCapacity: 2 GB.')
  ], now);
  assert.deepEqual(comparable.disagreements.map(({ subject }) => subject), ['latency', 'capacity']);
});

test('rejects invalid evidence and ignores impossible or future publication dates', () => {
  assert.throws(() => assessResearchEvidence([source('1', ''), source('1', '')], now), /INVALID_RESEARCH_EVIDENCE/u);
  assert.throws(() => assessResearchEvidence([source('1', '', { location: { kind: 'https', url: 'http://127.0.0.1/' } })], now));
  assert.throws(() => assessResearchEvidence([source('1', 'x'.repeat(12001))], now));
  for (const publishedAt of ['2024-02-31', '2030-01-01', 'yesterday']) {
    const result = assessResearchEvidence([source('1', '', { publishedAt, publicationBasis: 'publisher-metadata' })], now);
    assert.equal(result.sources[0]?.publication.date, null);
  }
});
