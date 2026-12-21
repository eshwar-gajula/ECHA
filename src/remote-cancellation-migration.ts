import type { DatabaseSync } from 'node:sqlite';

const REMOTE_CANCELLATION_MIGRATION = `
  CREATE TABLE IF NOT EXISTS remote_cancellation_receipts (
    project_id TEXT NOT NULL, job_id TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('cancelled','review')),
    cancelled_at TEXT NOT NULL, PRIMARY KEY(project_id,job_id),
    FOREIGN KEY(project_id,job_id) REFERENCES remote_jobs(project_id,id) ON DELETE CASCADE
  );
  CREATE TRIGGER IF NOT EXISTS remote_cancellation_receipts_immutable BEFORE UPDATE ON remote_cancellation_receipts
    BEGIN SELECT RAISE(ABORT,'REMOTE_CANCELLATION_IMMUTABLE'); END;
  PRAGMA user_version=75;
`;

/** Reject an incompatible pre-existing receipt table on restored databases. */
export function migrateRemoteCancellations(db: DatabaseSync): void {
  db.exec(REMOTE_CANCELLATION_MIGRATION);
  const columns = db.prepare('PRAGMA table_info(remote_cancellation_receipts)').all() as Array<{
    name: string; type: string; notnull: number; pk: number;
  }>;
  const expected = ['project_id', 'job_id', 'state', 'cancelled_at'];
  if (expected.some((name, index) => {
    const column = columns.find(item => item.name === name);
    return !column || column.type.toUpperCase() !== 'TEXT' || column.notnull !== 1 || column.pk !== (index < 2 ? index + 1 : 0);
  })) throw new Error('INVALID_REMOTE_CANCELLATION_SCHEMA');
  const invalid = db.prepare(`SELECT 1 FROM remote_cancellation_receipts r LEFT JOIN remote_jobs j
    ON j.project_id=r.project_id AND j.id=r.job_id WHERE j.id IS NULL OR r.state NOT IN ('cancelled','review')
    OR j.state NOT IN ('cancelled','review') OR (r.state='cancelled' AND j.state<>'cancelled') LIMIT 1`).get();
  if (invalid) throw new Error('INVALID_REMOTE_CANCELLATION_SCHEMA');
}
