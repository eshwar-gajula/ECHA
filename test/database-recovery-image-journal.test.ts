import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ChatStreamJournal } from '../src/chat-stream-journal.js';
import { recoverDatabase } from '../src/database-recovery.js';
import { Store } from '../src/storage.js';

test('backup validates the current image schema and optional journal trigger', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-backup-image-')), path = join(directory, 'store.db');
  const store = new Store(path), journal = new ChatStreamJournal(store.db);
  try {
    await recoverDatabase(path, join(directory, 'valid'));
    const readonly = store.db.prepare("SELECT sql FROM sqlite_schema WHERE name='chat_stream_conversation_readonly'").get() as { sql: string };
    store.db.exec('DROP TRIGGER chat_stream_conversation_readonly');
    await assert.rejects(recoverDatabase(path, join(directory, 'missing-readonly')), /UNSUPPORTED_ECHA_DATABASE/u);
    store.db.exec('CREATE TRIGGER chat_stream_conversation_readonly AFTER UPDATE ON conversations BEGIN SELECT 1; END');
    await assert.rejects(recoverDatabase(path, join(directory, 'bad-readonly')), /UNSUPPORTED_ECHA_DATABASE/u);
    store.db.exec('DROP TRIGGER chat_stream_conversation_readonly');
    store.db.exec(readonly.sql);
    store.db.exec('DROP TRIGGER chat_stream_conversation_purge; CREATE TRIGGER chat_stream_conversation_purge AFTER DELETE ON conversations BEGIN SELECT 1; END');
    await assert.rejects(recoverDatabase(path, join(directory, 'bad-trigger')), /UNSUPPORTED_ECHA_DATABASE/u);
    store.db.exec('DROP TRIGGER chat_stream_conversation_purge');
    await assert.rejects(recoverDatabase(path, join(directory, 'missing-trigger')), /UNSUPPORTED_ECHA_DATABASE/u);
    store.db.exec('DROP TABLE project_image_assets; CREATE TABLE project_image_assets (id TEXT, project_id TEXT, title TEXT, width INTEGER, height INTEGER, bytes BLOB, sha256 TEXT, request_hash TEXT, idempotency_key TEXT, created_at TEXT)');
    await assert.rejects(recoverDatabase(path, join(directory, 'bad-image')), /UNSUPPORTED_ECHA_DATABASE/u);
  } finally { journal.dispose(); store.close(); rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
