import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { researchQueryCandidates, retrieveResearchCandidates } from '../src/research-retrieval.js';
import { synchronizeProjectKnowledge } from '../src/knowledge-index.js';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import type { ModelRegistry } from '../src/models.js';
import { fuseKnowledgeResults } from '../src/knowledge-semantic.js';
import type { KnowledgeSearchResult } from '../src/storage.js';
import { runModelQualityEvaluation } from '../src/model-quality-evaluation.js';

function candidate(id: string, hash: string): KnowledgeSearchResult {
  return { sourceId: id, path: id + '.md', sha256: hash.repeat(64), excerpt: 'fixture', bytes: 7,
    modifiedAt: '2026-01-01T00:00:00.000Z', indexedAt: '2026-01-01T00:00:00.000Z', startLine: 1, endLine: 1 };
}

test('research overfetches bounded candidates and gives identical copies no extra votes', () => {
  const a = candidate('1', 'a'), copy = candidate('2', 'a'), b = candidate('3', 'b'), c = candidate('4', 'c');
  const calls: number[] = [];
  const result = retrieveResearchCandidates('latency reliability', (_query, limit) => {
    calls.push(limit);
    return [a, copy, ...Array.from({ length: 5 }, (_, i) => candidate(String(i + 10), 'a')), b, c];
  });
  assert.deepEqual(result, [a, b, c]);
  assert.ok(calls.every(limit => limit === 16));
  assert.deepEqual(fuseKnowledgeResults([a, copy, b], [copy, c, b]), [a, b, c]);
});

test('different hashes retain distinct versions even when source IDs match', () => {
  const a = candidate('1', 'a'), version = candidate('1', 'b');
  assert.deepEqual(fuseKnowledgeResults([a], [version]), [a, version]);
});

test('real project indexes retain independent sources despite duplicate files', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-research-dedup-'));
  const store = new Store(':memory:');
  try {
    const project = store.createProject('A'), other = store.createProject('B');
    for (let i = 0; i < 35; i++) writeFileSync(join(directory, `a-copy-${String(i).padStart(2, '0')}.md`), 'Latency is 24 milliseconds.');
    writeFileSync(join(directory, 'z-independent.md'), 'Latency measurements depend on network distance.');
    await synchronizeProjectKnowledge(store, project.id, directory, { allowedRoot: directory });
    const regular = store.searchKnowledgeDocuments(project.id, 'latency', 16)!;
    assert.equal(new Set(regular.map(result => result.sha256)).size, 1);
    const results = retrieveResearchCandidates('latency', (query, limit) => store.searchDistinctKnowledgeDocuments(project.id, query, limit));
    assert.equal(results.length, 2);
    assert.equal(new Set(results.map(result => result.sha256)).size, 2);
    assert.deepEqual(store.searchDistinctKnowledgeDocuments(project.id, 'latency', 16), results);
    assert.deepEqual(store.searchDistinctKnowledgeDocuments(project.id, 'latency', 16), results, 'representative selection is deterministic');
    assert.deepEqual(retrieveResearchCandidates('latency', (query, limit) => store.searchDistinctKnowledgeDocuments(other.id, query, limit)), []);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('quality evaluation uses the distinct-content SQLite search', async t => {
  const original = Store.prototype.searchDistinctKnowledgeDocuments;
  let calls = 0;
  t.mock.method(Store.prototype, 'searchDistinctKnowledgeDocuments', function(this: Store, projectId: string, query: string, limit?: number) {
    calls++;
    return original.call(this, projectId, query, limit);
  });
  const report = await runModelQualityEvaluation({ evidence: 'controlled-fixture', async execute() { return {}; } }, true);
  assert.equal(report.retrieval.length, 2);
  assert.ok(calls > 0);
});

test('research plans bounded searches across later facets and respects cancellation', () => {
  const queries = researchQueryCandidates('Compare latency, reliability, cost and accessibility for release');
  assert.ok(queries.includes('reliability cost'));
  assert.ok(queries.length <= 16 && queries.every(query => query.length <= 200));
  const abort = new AbortController();
  abort.abort();
  assert.throws(() => retrieveResearchCandidates('latency', () => [], abort.signal));
});

test('research planning preserves whole Unicode terms and bounds every query', () => {
  const identifier = 'abcdefghijklmnopqrstuvwxy';
  const queries = researchQueryCandidates(`${identifier} CAFÉ cafe\u0301 reliability`);
  assert.equal(queries[0], `${identifier} café reliability`);
  assert.ok(queries.includes(identifier));
  assert.ok(!queries.includes('abcdefghijklmnopqrst'));
  assert.deepEqual(researchQueryCandidates('x'.repeat(65)), []);
  assert.deepEqual(researchQueryCandidates(' '.repeat(9990) + 'unfinishedidentifier'), []);
  const long = researchQueryCandidates(Array.from({ length: 8 }, (_, i) => String(i) + 'a'.repeat(63)).join(' '));
  assert.ok(long.length > 0 && long.length <= 16 && long.every(query => query.length <= 200));
});

test('research API includes independently matched project sources with dates and hash-bound citations', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-research-facets-'));
  const oldRoot = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = directory;
  writeFileSync(join(directory, 'latency.md'), 'Latency is 24 milliseconds.');
  for (let i = 0; i < 35; i++) writeFileSync(join(directory, `latency-copy-${String(i).padStart(2, '0')}.md`), 'Latency is 24 milliseconds.');
  writeFileSync(join(directory, 'reliability.md'), 'Reliability is 99.9 percent.');
  const store = new Store(':memory:');
  let context = '';
  const registry = { chat: async (_privacy: unknown, messages: Array<{ content: string }>) => {
    context = messages.map(message => message.content).join('\n');
    return { choices: [{ message: { role: 'assistant', content: 'Latency [[ECHA-CITATION:S1]] and reliability [[ECHA-CITATION:S2]].' } }] };
  } } as unknown as ModelRegistry;
  const token = randomBytes(32).toString('hex');
  const app = createApi(store, token, registry);
  try {
    const project = store.createProject('Research');
    const conversation = store.createConversation(project.id, 'Compare', null, false, 'research');
    await synchronizeProjectKnowledge(store, project.id, directory, { allowedRoot: directory });
    const response = await app.request('/v1/chat', { method: 'POST', headers: {
      authorization: `Bearer ${token}`, 'content-type': 'application/json'
    }, body: JSON.stringify({ projectId: project.id, conversationId: conversation.id, privacy: 'local-only',
      messages: [{ role: 'user', content: 'Compare latency and reliability.' }] }) });
    assert.equal(response.status, 200);
    const result = await response.json() as { citations: Array<{ sha256: string; sourceId: string }> };
    assert.equal(result.citations.length, 2);
    assert.notEqual(result.citations[0]?.sourceId, result.citations[1]?.sourceId);
    assert.ok(result.citations.every(citation => /^[a-f0-9]{64}$/u.test(citation.sha256)));
    assert.match(context, /Latency is 24 milliseconds/u);
    assert.match(context, /Reliability is 99.9 percent/u);
    assert.match(context, /fileModifiedAt="\d{4}-\d{2}-\d{2}T/u);
    assert.doesNotMatch(JSON.stringify(result), new RegExp(directory.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'));
  } finally {
    app.dispose(); store.close(); rmSync(directory, { recursive: true, force: true });
    if (oldRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = oldRoot;
  }
});

test('research chat skips stale high-ranked hits and uses verified reserve sources', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-research-stale-'));
  const oldRoot = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = directory;
  const store = new Store(':memory:');
  let context = '';
  const registry = { chat: async (_privacy: unknown, messages: Array<{ content: string }>) => {
    context = messages.map(message => message.content).join('\n');
    return { choices: [{ message: { role: 'assistant', content: 'Current source [[ECHA-CITATION:S1]].' } }] };
  } } as unknown as ModelRegistry;
  const token = randomBytes(32).toString('hex');
  const app = createApi(store, token, registry);
  try {
    const project = store.createProject('Research');
    const conversation = store.createConversation(project.id, 'Research', null, false, 'research');
    for (let i = 0; i < 8; i++) writeFileSync(join(directory, `source-${i}.md`), `Latency observation ${i} records an independent measurement.`);
    await synchronizeProjectKnowledge(store, project.id, directory, { allowedRoot: directory });
    const ranked = retrieveResearchCandidates('latency', (query, limit) => store.searchDistinctKnowledgeDocuments(project.id, query, limit), undefined, 16);
    assert.equal(ranked.length, 8);
    for (const hit of ranked.slice(0, 4)) writeFileSync(join(directory, hit.path), 'Changed after indexing.');
    const result = await app.request('/v1/chat', { method: 'POST', headers: {
      authorization: `Bearer ${token}`, 'content-type': 'application/json'
    }, body: JSON.stringify({ projectId: project.id, conversationId: conversation.id, privacy: 'local-only',
      messages: [{ role: 'user', content: 'Latency' }] }) });
    assert.equal(result.status, 200);
    const body = await result.json() as { citations: Array<{ sourceId: string }> };
    assert.equal(body.citations.length, 1);
    assert.equal(body.citations[0]?.sourceId, ranked[4]?.sourceId);
    for (const hit of ranked.slice(0, 4)) assert.ok(!context.includes(`path=${JSON.stringify(hit.path)}`));
    for (const hit of ranked.slice(4)) assert.ok(context.includes(`path=${JSON.stringify(hit.path)}`));
  } finally {
    app.dispose(); store.close(); rmSync(directory, { recursive: true, force: true });
    if (oldRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = oldRoot;
  }
});
