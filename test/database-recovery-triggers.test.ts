import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { recoverDatabase } from '../src/database-recovery.js';
import { Store } from '../src/storage.js';

test('recovery rejects missing or substituted security and index triggers before publishing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'echa-recovery-triggers-'));
  const source = join(dir, 'source.db');
  const store = new Store(source);
  try {
    store.createProject('Recovery trigger checks');
    for (const [index, trigger] of ['memory_semantic_conversation_privacy', 'remote_completion_receipts_immutable',
      'active_message_search_conversation_update', 'memory_retrieval_document_delete'].entries()) {
      const definition = String(store.db.prepare("SELECT sql FROM sqlite_schema WHERE type='trigger' AND name=?").get(trigger)?.sql);
      assert.match(definition, /^CREATE TRIGGER/u);
      store.db.exec(`DROP TRIGGER ${trigger}`);
      await assert.rejects(recoverDatabase(source, join(dir, `missing-${index}`)), /UNSUPPORTED_ECHA_DATABASE/u);
      store.db.exec(`CREATE TRIGGER ${trigger} AFTER INSERT ON projects BEGIN SELECT 1; END`);
      await assert.rejects(recoverDatabase(source, join(dir, `replaced-${index}`)), /UNSUPPORTED_ECHA_DATABASE/u);
      store.db.exec(`DROP TRIGGER ${trigger}`);
      store.db.exec(definition);
    }
    const snapshot = await recoverDatabase(source, join(dir, 'valid'));
    const restored = new Store(snapshot);
    try { assert.equal(restored.listProjects().length, 1); } finally { restored.close(); }
    assert.deepEqual((await readdir(dir)).filter(name => /^(?:missing|replaced|\.echa-recovery)/u.test(name)), []);
  } finally { store.close(); await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('historical recovery requires only triggers introduced by that schema and restores through migrations', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'echa-recovery-historical-'));
  const source = join(dir, 'source.db');
  const store = new Store(source);
  try {
    const project = store.createProject('Historical project');
    store.db.exec(`DROP TRIGGER memory_retrieval_document_insert; DROP TRIGGER memory_retrieval_document_delete;
      DROP TRIGGER memory_retrieval_document_update; DROP TRIGGER memory_retrieval_insert;
      DROP TRIGGER memory_retrieval_update; PRAGMA user_version=77;`);
    const snapshot = await recoverDatabase(source, join(dir, 'historical'));
    const restored = new Store(snapshot);
    try {
      assert.equal(restored.getProject(project.id)?.name, 'Historical project');
      assert.ok(restored.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='memory_retrieval_update'").get());
    } finally { restored.close(); }
    store.db.exec('DROP TRIGGER remote_cancellation_receipts_immutable');
    await assert.rejects(recoverDatabase(source, join(dir, 'invalid')), /UNSUPPORTED_ECHA_DATABASE/u);
  } finally { store.close(); await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
