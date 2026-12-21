import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Store } from './storage.js';
import { privateNotificationSpool } from './notification-local-receipt.js';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
const sha256 = /^[a-f0-9]{64}$/u;
type CleanupState = 'pending' | 'cleaned' | 'conflict';

function fileIdentity(path: string, hash: string): { state: 'absent' | 'match' | 'conflict'; dev?: number; ino?: number; links?: number } {
  try {
    const before = lstatSync(path);
    if (!before.isFile() || before.isSymbolicLink() || before.size > 2048 || before.nlink > 2) return { state: 'conflict' };
    const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const after = fstatSync(fd);
      if (!after.isFile() || after.dev !== before.dev || after.ino !== before.ino || after.size !== before.size || after.nlink !== before.nlink) return { state: 'conflict' };
      const bytes = Buffer.alloc(2049);
      let offset = 0;
      while (offset < bytes.length) {
        const count = readSync(fd, bytes, offset, bytes.length - offset, null);
        if (!count) break;
        offset += count;
      }
      const actual = createHash('sha256').update(bytes.subarray(0, offset)).digest('hex');
      return actual === hash ? { state: 'match', dev: after.dev, ino: after.ino, links: after.nlink } : { state: 'conflict' };
    } finally { closeSync(fd); }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { state: 'absent' };
    throw error;
  }
}

/** Returns only identifiers and status. The user explicitly chooses each cleanup. */
export function listOrphanNotificationReceipts(store: Store) {
  const rows = store.db.prepare(`SELECT project_id AS projectId,event_id AS eventId,state FROM notification_receipt_cleanup c
    WHERE c.state<>'cleaned' AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.id=c.project_id)
    ORDER BY updated_at DESC,project_id,event_id LIMIT 100`).all() as Array<{ projectId: string; eventId: string; state: CleanupState }>;
  return rows.map(row => ({ ...row }));
}

/** Journal intent before unlinking. Retry after interruption accepts an absent file
 * only after that intent exists. A changed file or an unrecognized hard link is preserved. */
export function cleanNotificationLocalReceipt(store: Store, projectId: string, eventId: string,
  hooks: { afterUnlink?: () => void } = {}): { state: CleanupState } {
  if (!uuid.test(projectId) || !uuid.test(eventId)) throw new Error('NOTIFICATION_NOT_FOUND');
  const db = store.db;
  const transaction = <T>(fn: () => T): T => {
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; } catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  const timestamp = () => new Date().toISOString();
  const intent = transaction(() => {
    const prior = db.prepare(`SELECT payload_sha256 AS hash,state FROM notification_receipt_cleanup WHERE project_id=? AND event_id=?`)
      .get(projectId, eventId) as { hash: string; state: CleanupState } | undefined;
    if (prior) {
      // A user may retry after moving or restoring a conflicting file.
      if (prior.state === 'conflict') {
        db.prepare("UPDATE notification_receipt_cleanup SET state='pending',updated_at=? WHERE project_id=? AND event_id=?")
          .run(timestamp(), projectId, eventId);
        return { hash: prior.hash, state: 'pending' as const };
      }
      return prior;
    }
    const original = db.prepare(`SELECT payload_sha256 AS hash FROM notification_local_receipts WHERE project_id=? AND event_id=?`)
      .get(projectId, eventId) as { hash: string } | undefined;
    if (!original || !sha256.test(original.hash)) throw new Error('NOTIFICATION_NOT_FOUND');
    db.prepare(`INSERT INTO notification_receipt_cleanup(project_id,event_id,payload_sha256,state,created_at,updated_at)
      VALUES(?,?,?,'pending',?,?)`).run(projectId, eventId, original.hash, timestamp(), timestamp());
    return { hash: original.hash, state: 'pending' as const };
  });
  if (!sha256.test(intent.hash)) throw new Error('NOTIFICATION_RECEIPT_CONFLICT');
  if (intent.state !== 'pending') return { state: intent.state };
  try {
    return transaction(() => {
      const current = db.prepare(`SELECT state FROM notification_receipt_cleanup WHERE project_id=? AND event_id=?`)
        .get(projectId, eventId) as { state: CleanupState } | undefined;
      if (!current) throw new Error('NOTIFICATION_RECEIPT_CONFLICT');
      if (current.state !== 'pending') return { state: current.state };
      const spool = privateNotificationSpool(store.databasePath);
      const finalPath = resolve(spool, `${eventId}.json`), stagingPath = resolve(spool, `.${eventId}.pending`);
      const final = fileIdentity(finalPath, intent.hash), staging = fileIdentity(stagingPath, intent.hash);
      let state: CleanupState = 'cleaned';
      if (final.state === 'conflict' || staging.state === 'conflict' ||
          (final.state === 'match' && (final.links !== 1 && !(staging.state === 'match' && final.dev === staging.dev && final.ino === staging.ino))) ||
          (staging.state === 'match' && staging.links !== 1 && !(final.state === 'match' && final.dev === staging.dev && final.ino === staging.ino))) {
        state = 'conflict';
      } else {
        if (staging.state === 'match') unlinkSync(stagingPath);
        if (final.state === 'match') unlinkSync(finalPath);
        if (process.platform !== 'win32') { const fd = openSync(spool, 'r'); try { fsyncSync(fd); } finally { closeSync(fd); } }
        hooks.afterUnlink?.();
      }
      db.prepare(`UPDATE notification_receipt_cleanup SET state=?,updated_at=? WHERE project_id=? AND event_id=?`)
        .run(state, timestamp(), projectId, eventId);
      return { state };
    });
  } catch { throw new Error('NOTIFICATION_SPOOL_UNAVAILABLE'); }
}
