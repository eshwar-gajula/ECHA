import type { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';

/** Receipts are retained until the nonce can no longer be accepted. */
export function migrateRemoteClaims(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS remote_claim_receipts (
    project_id TEXT NOT NULL, worker_id TEXT NOT NULL, nonce TEXT NOT NULL,
    job_id TEXT NOT NULL, expires_at INTEGER NOT NULL,
    PRIMARY KEY(project_id,worker_id,nonce),
    FOREIGN KEY(project_id,job_id) REFERENCES remote_jobs(project_id,id) ON DELETE CASCADE,
    FOREIGN KEY(project_id,worker_id) REFERENCES remote_workers(project_id,id)
  );`);
  const columns = db.prepare('PRAGMA table_info(remote_claim_receipts)').all() as Array<{ name: string; type: string; notnull: number; pk: number }>;
  const expected = ['project_id', 'worker_id', 'nonce', 'job_id', 'expires_at'];
  if (expected.some((name, index) => {
    const column = columns.find(item => item.name === name);
    return !column || column.type.toUpperCase() !== (index === 4 ? 'INTEGER' : 'TEXT') ||
      column.notnull !== 1 || column.pk !== (index < 3 ? index + 1 : 0);
  })) throw new Error('INVALID_REMOTE_CLAIM_SCHEMA');
  db.exec(`CREATE INDEX IF NOT EXISTS remote_claim_receipts_expiry ON remote_claim_receipts(expires_at);
    CREATE TRIGGER IF NOT EXISTS remote_claim_receipts_immutable BEFORE UPDATE ON remote_claim_receipts
      BEGIN SELECT RAISE(ABORT,'REMOTE_CLAIM_IMMUTABLE'); END;`);
  const keys = db.prepare('PRAGMA foreign_key_list(remote_claim_receipts)').all() as Array<{
    id: number; seq: number; table: string; from: string; to: string; on_update: string; on_delete: string; match: string;
  }>;
  const groups = new Map<number, string[]>();
  for (const key of keys) {
    const group = groups.get(key.id) ?? [];
    group.push(`${key.seq}:${key.table}:${key.from}:${key.to}:${key.on_update}:${key.on_delete}:${key.match}`);
    groups.set(key.id, group);
  }
  const actual = [...groups.values()].map(group => group.sort().join('|')).sort();
  const expectedKeys = [
    '0:remote_jobs:project_id:project_id:NO ACTION:CASCADE:NONE|1:remote_jobs:job_id:id:NO ACTION:CASCADE:NONE',
    '0:remote_workers:project_id:project_id:NO ACTION:NO ACTION:NONE|1:remote_workers:worker_id:id:NO ACTION:NO ACTION:NONE'
  ].sort();
  const trigger = db.prepare("SELECT tbl_name,sql FROM sqlite_schema WHERE type='trigger' AND name='remote_claim_receipts_immutable'").get();
  const table = db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='remote_claim_receipts'").get();
  if (JSON.stringify(actual) !== JSON.stringify(expectedKeys) ||
      createHash('sha256').update(String(table?.sql)).digest('hex') !== 'f7024defe0167a30457e03646d214818cc27edc05c76f237c862f140deb02d28' ||
      trigger?.tbl_name !== 'remote_claim_receipts' ||
      createHash('sha256').update(String(trigger.sql)).digest('hex') !== '77b1e26420b63615d7b0c49fe0555cbf6f35d1d1c2f0884be13ba150c31647a5') {
    throw new Error('INVALID_REMOTE_CLAIM_SCHEMA');
  }
  if (db.prepare(`SELECT 1 FROM remote_claim_receipts r LEFT JOIN remote_jobs j ON j.project_id=r.project_id AND j.id=r.job_id
    LEFT JOIN remote_workers w ON w.project_id=r.project_id AND w.id=r.worker_id
    WHERE j.id IS NULL OR w.id IS NULL OR typeof(r.expires_at)<>'integer' LIMIT 1`).get()) throw new Error('INVALID_REMOTE_CLAIM_SCHEMA');
  db.exec('PRAGMA user_version=85');
}
