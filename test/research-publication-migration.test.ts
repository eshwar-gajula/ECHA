import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { RESEARCH_PUBLICATION_MIGRATION, validSnapshotPublication } from '../src/research-publication-migration.js';

test('migration preserves legacy snapshot content and leaves publication unknown', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec("CREATE TABLE remote_research_sources(id INTEGER PRIMARY KEY,content TEXT NOT NULL,modified_at TEXT); INSERT INTO remote_research_sources VALUES(1,'original','2024-01-01'); PRAGMA user_version=63;");
    db.exec(RESEARCH_PUBLICATION_MIGRATION);
    const row = db.prepare('SELECT * FROM remote_research_sources').get();
    assert.equal(row?.content, 'original'); assert.equal(row?.modified_at, '2024-01-01');
    assert.equal(row?.published_at, null); assert.equal(row?.publication_basis, 'unknown');
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 64);
    assert.throws(() => db.exec("UPDATE remote_research_sources SET publication_basis='publisher-meta' WHERE id=1"));
    assert.throws(() => db.exec("UPDATE remote_research_sources SET published_at='2025-01-01' WHERE id=1"));
    db.exec("UPDATE remote_research_sources SET published_at='2025-01-01T00:00:00.000Z',publication_basis='publisher-meta' WHERE id=1");
    assert.equal(db.prepare('SELECT content FROM remote_research_sources').get()?.content, 'original');
  } finally { db.close(); }
});

test('publication binding rejects invalid, future and unknown dates', () => {
  const fetched = '2026-12-18T00:00:00.000Z';
  assert.equal(validSnapshotPublication(null, 'unknown', fetched), true);
  assert.equal(validSnapshotPublication('2025-01-01T00:00:00.000Z', 'publisher-meta', fetched), true);
  assert.equal(validSnapshotPublication('2027-01-01T00:00:00.000Z', 'article-jsonld', fetched), false);
  assert.equal(validSnapshotPublication('2025-02-31T00:00:00.000Z', 'publisher-meta', fetched), false);
  assert.equal(validSnapshotPublication('2025-01-01T00:00:00.000Z', 'unknown', fetched), false);
});
