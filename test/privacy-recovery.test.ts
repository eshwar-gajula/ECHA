import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { recoverDatabase } from '../src/database-recovery.js';
import { synchronizeProjectKnowledge } from '../src/knowledge-index.js';
import { Store } from '../src/storage.js';

test('deletion persists in the active database while an earlier recovery snapshot retains its own data', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-privacy-recovery-'));
  const activePath = join(directory, 'active.db');
  const workspace = join(directory, 'workspace');
  mkdirSync(workspace);
  writeFileSync(join(workspace, 'notes.md'), 'privateindexmarker searchable content');
  let active: Store | undefined = new Store(activePath);
  let restored: Store | undefined;
  const countIndex = (store: Store, projectId: string) => Number(store.db.prepare(
    'SELECT count(*) AS n FROM knowledge_fts WHERE project_id=? AND knowledge_fts MATCH ?'
  ).get(projectId, 'privateindexmarker')?.n);
  try {
    const project = active.createProject('Private');
    const other = active.createProject('Other');
    const memory = active.createMemory(project.id, 'Private memory content', 'user-note');
    active.createMemory(other.id, 'Other memory', 'user-note');
    await synchronizeProjectKnowledge(active, project.id, workspace);
    await synchronizeProjectKnowledge(active, other.id, workspace);
    const snapshot = await recoverDatabase(activePath, join(directory, 'backup'));
    assert.equal(active.deleteMemory(project.id, memory.id), true);
    assert.equal(active.clearKnowledgeIndex(project.id), true);
    active.close(); active = undefined;

    active = new Store(activePath);
    assert.equal(active.getMemory(project.id, memory.id), undefined);
    assert.deepEqual(active.listMemories(project.id), []);
    assert.deepEqual(active.searchKnowledgeDocuments(project.id, 'privateindexmarker'), []);
    assert.equal(countIndex(active, project.id), 0);
    assert.equal(countIndex(active, other.id), 1);
    assert.equal(active.listMemories(other.id)?.length, 1);
    const events = active.db.prepare("SELECT payload FROM events WHERE scope_id=? AND type LIKE 'memory.%'").all(project.id);
    assert.ok(!JSON.stringify(events).includes('Private memory content'));

    restored = new Store(await recoverDatabase(snapshot, join(directory, 'restore')));
    assert.equal(restored.getMemory(project.id, memory.id)?.content, 'Private memory content');
    assert.equal(restored.searchKnowledgeDocuments(project.id, 'privateindexmarker').length, 1);
    assert.equal(countIndex(restored, project.id), 1);
    assert.equal(active.getMemory(project.id, memory.id), undefined);
  } finally {
    restored?.close();
    active?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
