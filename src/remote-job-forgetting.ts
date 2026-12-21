import { createHash, randomUUID } from 'node:crypto';
import type { Store } from './storage.js';

const prefix = '!forgotten:';
export const isForgottenRemoteKey = (key: string) => key.startsWith(prefix);
export function forgottenRemoteKey(projectId: string, key: string): string {
  return prefix + createHash('sha256').update(JSON.stringify([projectId, key])).digest('hex');
}

/** Remove one explicitly reviewed terminal job's text while preserving its
 * identity, review links and idempotency fence. Other jobs are independent. */
export function forgetRemoteJob(store: Store, projectId: string, jobId: string, confirmId: string): { jobId: string; forgotten: true } {
  if (typeof jobId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(jobId) || confirmId !== jobId) {
    throw new Error('INVALID_REMOTE_JOB_CONFIRMATION');
  }
  const db = store.db;
  db.exec('BEGIN IMMEDIATE');
  let changed = false;
  try {
    const job = db.prepare('SELECT state,request_key FROM remote_jobs WHERE project_id=? AND id=?')
      .get(projectId, jobId) as { state: string; request_key: string } | undefined;
    if (!job) throw new Error('REMOTE_JOB_NOT_FOUND');
    if (!['completed', 'cancelled'].includes(job.state)) throw new Error('REMOTE_JOB_NOT_TERMINAL');
    if (!isForgottenRemoteKey(job.request_key)) {
      const at = new Date().toISOString();
      // Retain the row ID for foreign keys and review chains. The original key
      // is also removed, while its digest blocks a repeated enqueue.
      db.prepare(`UPDATE remote_jobs SET request_key=?,input='[Forgotten]',result=NULL,lease_hash=NULL,
        lease_expires_at=NULL,required_capacity=1,updated_at=? WHERE project_id=? AND id=?`)
        .run(forgottenRemoteKey(projectId, job.request_key), at, projectId, jobId);
      db.prepare('DELETE FROM remote_completion_receipts WHERE project_id=? AND job_id=?').run(projectId, jobId);
      db.prepare(`DELETE FROM events WHERE scope_id=? AND type LIKE 'remote.%' AND json_valid(payload)
        AND json_extract(payload,'$.jobId')=?`).run(projectId, jobId);
      db.prepare('INSERT INTO events(id,scope_id,type,payload,created_at) VALUES(?,?,?,?,?)')
        .run(randomUUID(), projectId, 'remote.forgotten', JSON.stringify({ jobId }), at);
      changed = true;
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  if (changed) {
    try { db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get(); } catch { /* Existing readers or backups may retain older pages. */ }
  }
  return { jobId, forgotten: true };
}
