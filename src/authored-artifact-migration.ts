import type { DatabaseSync } from 'node:sqlite';
import { MAX_PROJECT_ARTIFACT_BYTES } from './artifacts.js';

/** Preserve the existing version and verification foreign keys while making provenance optional. */
export function migrateAuthoredArtifacts(db: DatabaseSync): void {
  db.exec('PRAGMA foreign_keys=OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`CREATE TABLE project_artifacts_v87 (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        conversation_id TEXT, source_message_id TEXT,
        name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
        format TEXT NOT NULL CHECK(format='markdown'), media_type TEXT NOT NULL CHECK(media_type='text/markdown'),
        byte_length INTEGER NOT NULL CHECK(byte_length BETWEEN 1 AND ${MAX_PROJECT_ARTIFACT_BYTES}),
        sha256 TEXT NOT NULL CHECK(length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
        content BLOB NOT NULL CHECK(length(content)=byte_length),
        idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 1 AND 128),
        created_at TEXT NOT NULL, current_version INTEGER NOT NULL CHECK(current_version BETWEEN 1 AND 1000000),
        updated_at TEXT NOT NULL,
        CHECK((conversation_id IS NULL AND source_message_id IS NULL) OR
          (conversation_id IS NOT NULL AND source_message_id IS NOT NULL)),
        UNIQUE(project_id,idempotency_key), UNIQUE(project_id,source_message_id)
      );
      INSERT INTO project_artifacts_v87(id,project_id,conversation_id,source_message_id,name,format,media_type,
        byte_length,sha256,content,idempotency_key,created_at,current_version,updated_at)
      SELECT id,project_id,conversation_id,source_message_id,name,format,media_type,
        byte_length,sha256,content,idempotency_key,created_at,current_version,updated_at FROM project_artifacts;
      DROP TABLE project_artifacts;
      ALTER TABLE project_artifacts_v87 RENAME TO project_artifacts;
      CREATE UNIQUE INDEX project_artifacts_project_identity ON project_artifacts(project_id,id);
      CREATE INDEX project_artifacts_project_created ON project_artifacts(project_id,created_at DESC,id);
      PRAGMA user_version=87;`);
      if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('AUTHORED_ARTIFACT_MIGRATION_FOREIGN_KEY_CHECK_FAILED');
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  } finally { db.exec('PRAGMA foreign_keys=ON'); }
}
