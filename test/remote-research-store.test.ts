import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Store } from '../src/storage.js';
import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import { isRemoteResearchId, RemoteResearchStore } from '../src/remote-research-store.js';
import type { RemoteResearchSource } from '../src/remote-research-source.js';

function source(text = 'Latency is 24 milliseconds.\nReliability is 99 percent.'): RemoteResearchSource {
  return { url: 'https://docs.example.org/guide', title: 'Guide', text, excerpts: [text],
    sha256: createHash('sha256').update(text).digest('hex'), fetchedAt: '2024-01-02T00:00:00.000Z',
    publishedAt: null, modifiedAt: null };
}

test('unsafe directional controls cannot be saved or surfaced from historical source rows', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Direction'), remote = new RemoteResearchStore(store);
    assert.throws(() => remote.save(project.id, { ...source(), title: 'Guide\u202etxt' }, 0), /SOURCE_INVALID/u);
    assert.throws(() => remote.save(project.id, source('Evidence\u2066changed\u2069'), 0), /SOURCE_INVALID/u);
    const safe = remote.save(project.id, { ...source('مرحبا بالعالم'), title: 'שלום' }, 0);
    assert.equal(remote.readFullVerified(project.id, safe.sourceId), 'مرحبا بالعالم');
    store.db.prepare('UPDATE remote_research_sources SET title=? WHERE id=?').run('Guide\u202etxt', Number(safe.sourceId));
    assert.deepEqual(remote.list(project.id), []);
    assert.equal(remote.readFullVerified(project.id, safe.sourceId), undefined);
    assert.deepEqual(remote.search(project.id, 'مرحبا'), []);
  } finally { store.close(); }
});

test('deleting a saved remote source checkpoints its WAL when no reader is active', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-research-delete-')), path = join(directory, 'store.db');
  const store = new Store(path);
  try {
    const project = store.createProject('Deletion'), remote = new RemoteResearchStore(store);
    const saved = remote.save(project.id, source(), 0);
    assert.ok(existsSync(path + '-wal') && statSync(path + '-wal').size > 0);
    assert.equal(remote.delete(project.id, saved.sourceId), true);
    assert.equal(statSync(path + '-wal').size, 0);
    assert.equal(remote.readReportSource(project.id, saved.sourceId), undefined);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('remote versions persist, remain project scoped and provide hash-bound citation previews', () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-remote-research-'));
  const path = join(dir, 'store.db');
  let store = new Store(path);
  try {
    const project = store.createProject('One'), other = store.createProject('Two');
    let remote = new RemoteResearchStore(store);
    const saved = remote.save(project.id, source(), 0);
    assert.ok(isRemoteResearchId(saved.sourceId));
    assert.equal(remote.save(project.id, source(), 0).sourceId, saved.sourceId);
    assert.deepEqual(remote.list(other.id), []);
    assert.equal(remote.read(other.id, saved.sourceId, saved.sha256), undefined);
    assert.equal(remote.read(project.id, saved.sourceId, '0'.repeat(64)), undefined);
    assert.equal(remote.read(project.id, saved.sourceId, saved.sha256, 2, 2)?.content, 'Reliability is 99 percent.');
    assert.throws(() => remote.read(project.id, saved.sourceId, saved.sha256, 3, 3), /INVALID_KNOWLEDGE_LOCATION/u);
    assert.equal(remote.search(project.id, 'reliability')[0]?.sourceId, saved.sourceId);
    assert.deepEqual(remote.search(other.id, 'reliability'), []);
    store.close(); store = new Store(path); remote = new RemoteResearchStore(store);
    assert.equal(remote.list(project.id)[0]?.sha256, saved.sha256);
    assert.equal(remote.delete(other.id, saved.sourceId), false);
    assert.equal(remote.delete(project.id, saved.sourceId), true);
    assert.equal(remote.read(project.id, saved.sourceId, saved.sha256), undefined);
    const later = remote.save(project.id, source(), 0);
    assert.notEqual(later.sourceId, saved.sourceId);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('privacy revisions, corrupted content and source limits fail closed', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Privacy'), remote = new RemoteResearchStore(store);
    assert.throws(() => remote.save(project.id, { ...source(), sha256: '0'.repeat(64) }, 0), /INVALID/u);
    const saved = remote.save(project.id, source(), 0);
    store.setProjectPrivacyPolicy(project.id, 0, 'local-only');
    assert.throws(() => remote.save(project.id, source('New text'), 0), /PRIVACY_DENIED/u);
    store.setProjectPrivacyPolicy(project.id, 1, 'cloud-assisted');
    assert.throws(() => remote.save(project.id, source('New text'), 0), /PRIVACY_DENIED/u);
    store.db.prepare('UPDATE remote_research_sources SET content=? WHERE id=?').run('tampered', Number(saved.sourceId));
    assert.equal(remote.read(project.id, saved.sourceId, saved.sha256), undefined);
    assert.deepEqual(remote.list(project.id), []);
    assert.deepEqual(remote.search(project.id, 'tampered'), []);
    for (let i = 1; i < 32; i++) remote.save(project.id, source('Version ' + i), 2);
    assert.throws(() => remote.save(project.id, source('Overflow'), 2), /SOURCE_LIMIT/u);
  } finally { store.close(); }
});

test('remote search counts distinct verified content before limiting results', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Distinct evidence'), other = store.createProject('Other');
    const remote = new RemoteResearchStore(store);
    const independent = remote.save(project.id, source('Latency varies with network distance.'), 0);
    for (let i = 0; i < 12; i++) {
      remote.save(project.id, { ...source('Latency is 24 milliseconds.'), url: `https://docs.example.org/copy-${i}` }, 0);
    }
    remote.save(other.id, source('Latency is private to another project.'), 0);
    const results = remote.search(project.id, 'latency', 2);
    assert.equal(results.length, 2);
    assert.equal(new Set(results.map(result => result.sha256)).size, 2);
    assert.ok(results.some(result => result.sourceId === independent.sourceId));
    assert.ok(results.some(result => result.path === 'https://docs.example.org/copy-11'));
    assert.ok(results.every(result => !result.excerpt.includes('private')));
    assert.deepEqual(remote.search(project.id, 'latency', 2), results);
  } finally { store.close(); }
});

test('schema upgrade reserves disjoint citation IDs and enforces local ID ceiling', () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-remote-migrate-'));
  const path = join(dir, 'store.db');
  let store: Store | undefined = new Store(path);
  try {
    const project = store.createProject('Migration');
    store.db.exec(`DROP TRIGGER knowledge_document_id_range_insert; DROP TRIGGER knowledge_document_id_range_update;
      DROP TABLE remote_research_sources; PRAGMA user_version=60`);
    store.close(); store = undefined;
    store = new Store(path);
    assert.equal(Number(store.db.prepare('PRAGMA user_version').get()?.user_version), DATABASE_SCHEMA_VERSION);
    const remote = new RemoteResearchStore(store).save(project.id, source(), 0);
    assert.equal(remote.sourceId, '4500000000000000');
    store.syncKnowledgeDocuments(project.id, dir, [], null);
    assert.throws(() => store!.db.prepare(`INSERT INTO knowledge_documents(id,project_id,relative_path,sha256,content,byte_length,modified_at,indexed_at)
      VALUES(?,?,?,?,?,?,?,?)`).run(4500000000000000, project.id, 'x', '0'.repeat(64), 'x', 1, 'now', 'now'), /KNOWLEDGE_SOURCE_ID_RANGE/u);
    assert.equal(store.db.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally { store?.close(); rmSync(dir, { recursive: true, force: true }); }
});
