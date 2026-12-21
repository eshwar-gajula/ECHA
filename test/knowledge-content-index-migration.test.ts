import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import { Store } from '../src/storage.js';
import { knowledgeCandidateAlternates } from '../src/knowledge-candidate-alternates.js';

test('v78 recovery preserves knowledge and indexes bounded same-project alternate lookups', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-knowledge-index-migration-'));
  const path = join(directory, 'store.sqlite');
  let store: Store | undefined;
  try {
    store = new Store(path);
    const project = store.createProject('Project'), other = store.createProject('Other');
    const hash = createHash('sha256').update('same').digest('hex'), now = new Date().toISOString();
    const docs = ['a.md', 'b.md', 'c.md', 'd.md', 'e.md'].map(path => ({ path, sha256: hash, content: 'same', bytes: 4, modifiedAt: now }));
    store.syncKnowledgeDocuments(project.id, directory, docs, null);
    store.syncKnowledgeDocuments(other.id, directory, docs, null);
    const candidate = store.searchDistinctKnowledgeDocuments(project.id, 'same')![0]!;
    store.db.exec('DROP INDEX knowledge_documents_content_paths; PRAGMA user_version=78');
    store.close(); store = undefined;
    store = new Store(path);
    assert.equal(Number(store.db.prepare('PRAGMA user_version').get()?.user_version), DATABASE_SCHEMA_VERSION);
    assert.equal(store.getKnowledgeSource(project.id, candidate.sourceId)?.path, candidate.path);
    const plan = store.db.prepare(`EXPLAIN QUERY PLAN SELECT CAST(id AS TEXT) AS sourceId,relative_path AS path,sha256,
      byte_length AS bytes,modified_at AS modifiedAt,indexed_at AS indexedAt FROM knowledge_documents
      WHERE project_id=? AND sha256=? AND id<>? ORDER BY relative_path,id LIMIT 3`).all(project.id, hash, Number(candidate.sourceId));
    const details = plan.map(row => String(row.detail)).join('\n');
    assert.match(details, /SEARCH .*knowledge_documents_content_paths/u);
    assert.doesNotMatch(details, /TEMP B-TREE|SCAN knowledge_documents/u);
    const alternatives = knowledgeCandidateAlternates(store, project.id, candidate);
    assert.equal(alternatives.length, 3);
    assert.ok(alternatives.every(item => store!.getKnowledgeSource(project.id, item.sourceId)?.sha256 === hash));
    const otherIds = new Set(store.searchKnowledgeDocuments(other.id, 'same', 50)!.map(item => item.sourceId));
    assert.ok(alternatives.every(item => !otherIds.has(item.sourceId)));
  } finally { store?.close(); rmSync(directory, { recursive: true, force: true }); }
});
