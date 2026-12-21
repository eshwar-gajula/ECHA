import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { Store } from '../src/storage.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';

function fixture(change: (db: DatabaseSync) => void, check: (path: string) => void) {
  const directory = mkdtempSync(join(tmpdir(), 'echa-publication-replay-')), path = join(directory, 'test.db');
  try {
    const store = new Store(path);
    const project = store.createProject('Replay fixture');
    const text = 'A retained source snapshot.';
    new RemoteResearchStore(store).save(project.id, { url: 'https://news.example.org/report', title: 'Report',
      text, sha256: createHash('sha256').update(text).digest('hex'), excerpts: [text], fetchedAt: '2026-12-18T00:00:00.000Z',
      modifiedAt: null, publishedAt: '2025-01-01T00:00:00.000Z', publicationBasis: 'article-jsonld' }, 0);
    store.close();
    const db = new DatabaseSync(path);
    try { change(db); db.exec('PRAGMA user_version=63'); } finally { db.close(); }
    check(path);
  } finally { rmSync(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }); }
}

function replaceTable(db: DatabaseSync, columns: string) {
  db.exec(`DROP TABLE remote_research_sources;
    CREATE TABLE remote_research_sources(id INTEGER PRIMARY KEY, content TEXT, ${columns});`);
}

function expectRejected(path: string) {
  assert.throws(() => new Store(path), /RESEARCH_PUBLICATION_SCHEMA_INCONSISTENT/u);
  const db = new DatabaseSync(path);
  try { assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 63); }
  finally { db.close(); }
}

test('partial publication columns fail closed without advancing schema', () => {
  for (const column of ['published_at TEXT', 'publication_basis TEXT NOT NULL DEFAULT \'unknown\'']) {
    fixture(db => replaceTable(db, column), expectRejected);
  }
});

test('unconstrained publication columns fail closed', () => {
  fixture(db => replaceTable(db, "published_at TEXT, publication_basis TEXT NOT NULL DEFAULT 'unknown'"), expectRejected);
});

test('replaying schema 63 over a complete schema 64 retains existing data and constraints', () => {
  fixture(() => {}, path => {
    const store = new Store(path);
    try {
      assert.equal(store.db.prepare('PRAGMA user_version').get()?.user_version, DATABASE_SCHEMA_VERSION);
      const retained = store.db.prepare('SELECT content,published_at,publication_basis FROM remote_research_sources').get();
      assert.equal(retained?.content, 'A retained source snapshot.');
      assert.equal(retained?.published_at, '2025-01-01T00:00:00.000Z');
      assert.equal(retained?.publication_basis, 'article-jsonld');
      const sql = String(store.db.prepare("SELECT sql FROM sqlite_schema WHERE name='remote_research_sources'").get()?.sql);
      assert.match(sql, /publication_basis\s+TEXT\s+NOT\s+NULL/iu);
      assert.match(sql, /CHECK\s*\(publication_basis\s+IN\s*\(/iu);
      assert.match(sql, /CHECK\s*\(\(publication_basis\s*=\s*'unknown'/iu);
      assert.throws(() => store.db.exec("INSERT INTO remote_research_sources(project_id,url,title,sha256,content,byte_length,fetched_at,published_at,publication_basis) VALUES('unused','url','title','hash','x',1,'now',NULL,'publisher-meta')"));
    } finally { store.close(); }
  });
});
