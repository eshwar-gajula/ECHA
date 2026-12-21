import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Store } from '../src/storage.js';
import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';

test('active search reaches older messages, scopes projects and treats syntax as literal text', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Search project');
    const other = store.createProject('Other project');
    const chat = store.createConversation(project.id, 'Old conversation');
    const foreign = store.createConversation(other.id, 'Other conversation');
    const old = store.addMessage(project.id, chat.id, 'user', 'Old needle: "alpha OR beta" 100% [x].');
    store.addMessage(other.id, foreign.id, 'user', 'Old needle: "alpha OR beta" 100% [x].');
    const insert = store.db.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?)');
    store.db.exec('BEGIN IMMEDIATE');
    try {
      for (let i = 0; i < 2100; i++) insert.run(randomUUID(), chat.id, 'user', `unrelated ${i}`, null, '2099-01-01T00:00:00.000Z');
      store.db.exec('COMMIT');
    } catch (error) { store.db.exec('ROLLBACK'); throw error; }
    for (const query of ['needle', '"alpha OR beta"', '100%', '[x]', 'NeEdLe', 'ne']) {
      assert.deepEqual(store.searchConversationMessages(project.id, query)?.matches.map(hit => hit.messageId), [old.id], query);
    }
    assert.deepEqual(store.searchConversationMessages(project.id, '\0')?.matches, []);
    assert.equal(store.searchConversationMessages('missing', 'needle'), undefined);
  } finally { store.close(); }
});

test('edits and conversation lifecycle keep private content out of the active index', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Lifecycle');
    assert.equal((store.db.prepare("SELECT v FROM active_message_search_fts_config WHERE k='secure-delete'").get() as { v: number }).v, 1);
    const chat = store.createConversation(project.id, 'Chat');
    const message = store.addMessage(project.id, chat.id, 'user', 'original marker');
    const temporary = store.createConversation(project.id, 'Temporary', undefined, true);
    store.addMessage(project.id, temporary.id, 'user', 'temporary marker');
    const search = (query: string) => store.searchConversationMessages(project.id, query)?.matches.map(hit => hit.messageId);
    assert.deepEqual(search('temporary marker'), []);
    store.db.prepare('UPDATE messages SET content=? WHERE id=?').run('replacement marker', message.id);
    assert.deepEqual(search('original marker'), []);
    assert.deepEqual(search('replacement marker'), [message.id]);
    store.setConversationArchived(project.id, chat.id, true);
    assert.deepEqual(search('replacement marker'), []);
    assert.equal(Number((store.db.prepare('SELECT COUNT(*) AS n FROM active_message_search_fts WHERE active_message_search_fts MATCH ?')
      .get('"replacement marker"') as { n: number }).n), 0);
    assert.equal(store.searchConversationMessages(project.id, 'replacement marker', 'archived')?.matches[0]?.messageId, message.id);
    store.setConversationArchived(project.id, chat.id, false);
    assert.deepEqual(search('replacement marker'), [message.id]);
    store.deleteConversation(project.id, chat.id);
    assert.deepEqual(search('replacement marker'), []);
    store.undeleteConversation(project.id, chat.id);
    assert.deepEqual(search('replacement marker'), [message.id]);
    store.deleteConversation(project.id, chat.id);
    store.permanentlyDeleteConversation(project.id, chat.id, chat.id);
    assert.deepEqual(search('replacement marker'), []);
    assert.equal(Number((store.db.prepare('SELECT COUNT(*) AS n FROM active_message_search_documents').get() as { n: number }).n), 0);
  } finally { store.close(); }
});

test('schema 62 migration backfills active messages and survives restart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-message-index-'));
  const path = join(dir, 'test.db');
  let store = new Store(path);
  try {
    const project = store.createProject('Migration');
    const chat = store.createConversation(project.id, 'Chat');
    const message = store.addMessage(project.id, chat.id, 'user', 'migration marker');
    const archived = store.createConversation(project.id, 'Archived');
    store.addMessage(project.id, archived.id, 'user', 'archived marker');
    store.setConversationArchived(project.id, archived.id, true);
    store.db.exec(`DROP TRIGGER active_message_search_message_insert; DROP TRIGGER active_message_search_message_update;
      DROP TRIGGER active_message_search_conversation_update; DROP TRIGGER active_message_search_insert;
      DROP TRIGGER active_message_search_delete; DROP TABLE active_message_search_fts;
      DROP TABLE active_message_search_documents; PRAGMA user_version=62;`);
    store.close();
    store = new Store(path);
    assert.equal(Number(store.db.prepare('PRAGMA user_version').get()?.user_version), DATABASE_SCHEMA_VERSION);
    assert.equal(store.searchConversationMessages(project.id, 'migration marker')?.matches[0]?.messageId, message.id);
    assert.deepEqual(store.searchConversationMessages(project.id, 'archived marker')?.matches, []);
    store.close();
    store = new Store(path);
    assert.equal(store.searchConversationMessages(project.id, 'migration marker')?.matches[0]?.messageId, message.id);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});
