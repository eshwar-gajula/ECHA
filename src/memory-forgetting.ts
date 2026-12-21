import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

/** Store only a digest of the classification key, never the forgotten content. */
export function memoryFamilyDigest(type: string, key: string): string {
  return createHash('sha256').update(JSON.stringify([type, key]), 'utf8').digest('hex');
}

export function memoryEventSequence(db: DatabaseSync): number {
  return Number((db.prepare("SELECT seq FROM sqlite_sequence WHERE name='events'").get() as { seq: number } | undefined)?.seq ?? 0);
}

export function rememberForgottenFamily(db: DatabaseSync, projectId: string, type: string, key: string): void {
  db.prepare(`INSERT INTO forgotten_memory_families(project_id,family_digest,through_sequence) VALUES(?,?,?)
    ON CONFLICT(project_id,family_digest) DO UPDATE SET through_sequence=MAX(through_sequence,excluded.through_sequence)`)
    .run(projectId, memoryFamilyDigest(type, key), memoryEventSequence(db));
}

export function isForgottenMemoryCandidate(db: DatabaseSync, projectId: string, type: string, key: string, sequence: number): boolean {
  return Boolean(db.prepare(`SELECT 1 FROM forgotten_memory_families WHERE project_id=? AND family_digest=? AND through_sequence>=?`)
    .get(projectId, memoryFamilyDigest(type, key), sequence));
}

/** Older queued jobs have no sequence. A zero fence treats them as predating any future deletion. */
export function migrateMemoryForgetting(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS forgotten_memory_families (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    family_digest TEXT NOT NULL CHECK(length(family_digest)=64), through_sequence INTEGER NOT NULL CHECK(through_sequence>=0),
    PRIMARY KEY(project_id,family_digest));`);
  const columns = db.prepare('PRAGMA table_info(memory_capture_jobs)').all() as Array<{ name: string }>;
  if (!columns.some(column => column.name === 'source_sequence')) {
    db.exec('ALTER TABLE memory_capture_jobs ADD COLUMN source_sequence INTEGER NOT NULL DEFAULT 0 CHECK(source_sequence>=0)');
  }
  db.exec('PRAGMA user_version=92');
}
