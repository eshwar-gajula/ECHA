import type { DatabaseSync } from 'node:sqlite';

const REMOTE_COMPLETION_MIGRATION = `
  CREATE TABLE IF NOT EXISTS remote_completion_receipts (
    project_id TEXT NOT NULL, job_id TEXT NOT NULL, worker_id TEXT NOT NULL,
    lease_sha256 TEXT NOT NULL CHECK(length(lease_sha256)=64 AND lease_sha256 NOT GLOB '*[^0-9a-f]*'),
    result_sha256 TEXT NOT NULL CHECK(length(result_sha256)=64 AND result_sha256 NOT GLOB '*[^0-9a-f]*'),
    completed_at TEXT NOT NULL, PRIMARY KEY(project_id,job_id),
    FOREIGN KEY(project_id,job_id) REFERENCES remote_jobs(project_id,id) ON DELETE CASCADE,
    FOREIGN KEY(project_id,worker_id) REFERENCES remote_workers(project_id,id)
  );
  CREATE TRIGGER IF NOT EXISTS remote_completion_receipts_immutable BEFORE UPDATE ON remote_completion_receipts
    BEGIN SELECT RAISE(ABORT,'REMOTE_COMPLETION_IMMUTABLE'); END;
  PRAGMA user_version=73;
`;

/** Also validate an existing table when upgrading a restored or replayed
 * migration. A matching name alone cannot establish receipt integrity. */
export function migrateRemoteCompletions(db: DatabaseSync): void {
  db.exec(REMOTE_COMPLETION_MIGRATION);
  const columns = db.prepare('PRAGMA table_info(remote_completion_receipts)').all() as Array<{ name: string; type: string; notnull: number; pk: number }>;
  const expected = ['project_id', 'job_id', 'worker_id', 'lease_sha256', 'result_sha256', 'completed_at'];
  if (expected.some((name, index) => {
    const column = columns.find(item => item.name === name);
    return !column || column.type.toUpperCase() !== 'TEXT' || column.notnull !== 1 || column.pk !== (index < 2 ? index + 1 : 0);
  })) throw new Error('INVALID_REMOTE_COMPLETION_SCHEMA');
  const invalid = db.prepare(`SELECT 1 FROM remote_completion_receipts r
    LEFT JOIN remote_jobs j ON j.project_id=r.project_id AND j.id=r.job_id
    LEFT JOIN remote_workers w ON w.project_id=r.project_id AND w.id=r.worker_id
    WHERE j.id IS NULL OR w.id IS NULL OR j.state<>'completed' OR j.worker_id IS NOT r.worker_id OR j.result IS NULL OR
      length(r.lease_sha256)<>64 OR r.lease_sha256 GLOB '*[^0-9a-f]*' OR
      length(r.result_sha256)<>64 OR r.result_sha256 GLOB '*[^0-9a-f]*' LIMIT 1`).get();
  if (invalid) throw new Error('INVALID_REMOTE_COMPLETION_SCHEMA');
}
