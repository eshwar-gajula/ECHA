/** Keep the FTS index in the same transaction as every memory mutation.
 * Access to matches is still checked against the live memory and conversation. */
export const MEMORY_RETRIEVAL_MIGRATION = `
  CREATE TABLE IF NOT EXISTS memory_retrieval_documents (
    id INTEGER PRIMARY KEY, memory_id TEXT NOT NULL UNIQUE REFERENCES memories(id) ON DELETE CASCADE,
    content TEXT NOT NULL
  );
  CREATE VIRTUAL TABLE IF NOT EXISTS memory_retrieval_fts USING fts5(
    content, content='memory_retrieval_documents', content_rowid='id', tokenize='unicode61 remove_diacritics 2'
  );
  INSERT INTO memory_retrieval_fts(memory_retrieval_fts,rank) VALUES('secure-delete',1);
  CREATE TRIGGER IF NOT EXISTS memory_retrieval_document_insert AFTER INSERT ON memory_retrieval_documents BEGIN
    INSERT INTO memory_retrieval_fts(rowid,content) VALUES(NEW.id,NEW.content);
  END;
  CREATE TRIGGER IF NOT EXISTS memory_retrieval_document_delete AFTER DELETE ON memory_retrieval_documents BEGIN
    INSERT INTO memory_retrieval_fts(memory_retrieval_fts,rowid,content) VALUES('delete',OLD.id,OLD.content);
  END;
  CREATE TRIGGER IF NOT EXISTS memory_retrieval_document_update AFTER UPDATE OF content ON memory_retrieval_documents BEGIN
    INSERT INTO memory_retrieval_fts(memory_retrieval_fts,rowid,content) VALUES('delete',OLD.id,OLD.content);
    INSERT INTO memory_retrieval_fts(rowid,content) VALUES(NEW.id,NEW.content);
  END;
  CREATE TRIGGER IF NOT EXISTS memory_retrieval_insert AFTER INSERT ON memories BEGIN
    INSERT INTO memory_retrieval_documents(memory_id,content) VALUES(NEW.id,NEW.content);
  END;
  CREATE TRIGGER IF NOT EXISTS memory_retrieval_update AFTER UPDATE OF content ON memories BEGIN
    UPDATE memory_retrieval_documents SET content=NEW.content WHERE memory_id=NEW.id;
  END;
  INSERT OR IGNORE INTO memory_retrieval_documents(memory_id,content) SELECT id,content FROM memories;
  PRAGMA user_version=78;
`;
