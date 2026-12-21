import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import type { Store } from './storage.js';

type ReceiptState = 'available' | 'pending' | 'delivered' | 'conflict';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
const digest = (value: Buffer) => createHash('sha256').update(value).digest('hex');
const failure = (code: string): never => { throw new Error(code); };

// Windows mode bits do not enforce ACLs. Use the current Windows identity and
// reject inherited or additional allow rules before writing any receipt bytes.
function windowsPrivateDirectory(path: string, created: boolean) {
  const script = `$ErrorActionPreference='Stop'; $p=$env:ECHA_RECEIPT_ACL_PATH; ` +
    `$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User; ` +
    `if ($env:ECHA_RECEIPT_ACL_CREATE -eq '1') { ` +
    `$acl=New-Object System.Security.AccessControl.DirectorySecurity; $acl.SetOwner($sid); $acl.SetAccessRuleProtection($true,$false); ` +
    `$rule=New-Object System.Security.AccessControl.FileSystemAccessRule($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow'); ` +
    `$acl.AddAccessRule($rule); [System.IO.Directory]::SetAccessControl($p,$acl) }; ` +
    `$acl=[System.IO.Directory]::GetAccessControl($p); ` +
    `if (!$acl.AreAccessRulesProtected -or $acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $sid.Value) { exit 2 }; ` +
    `$rules=$acl.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]); ` +
    `if ($rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $sid.Value -or $rules[0].AccessControlType -ne 'Allow' ` +
    `-or (($rules[0].FileSystemRights -band [System.Security.AccessControl.FileSystemRights]::FullControl) -ne [System.Security.AccessControl.FileSystemRights]::FullControl)) { exit 3 }`;
  const executable = resolve(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(executable, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 10_000,
    stdio: 'ignore', env: { ...process.env, ECHA_RECEIPT_ACL_PATH: path, ECHA_RECEIPT_ACL_CREATE: created ? '1' : '0' } });
  if (result.error || result.status !== 0) failure('NOTIFICATION_SPOOL_UNAVAILABLE');
}

function checkedDirectory(path: string) {
  // Check every existing ancestor, including Windows junctions, before use.
  for (let current = path; ; current = dirname(current)) {
    const info = lstatSync(current);
    if (!info.isDirectory() || info.isSymbolicLink()) failure('NOTIFICATION_SPOOL_UNAVAILABLE');
    if (dirname(current) === current) break;
  }
  if (realpathSync(path).toLowerCase() !== resolve(path).toLowerCase()) failure('NOTIFICATION_SPOOL_UNAVAILABLE');
}

export function privateNotificationSpool(databasePath: string): string {
  if (!databasePath || databasePath === ':memory:') failure('NOTIFICATION_SPOOL_UNAVAILABLE');
  const path = resolve(databasePath + '.notification-receipts');
  checkedDirectory(dirname(path));
  let created = false;
  try { mkdirSync(path, { mode: 0o700 }); created = true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  checkedDirectory(path);
  if (process.platform === 'win32') windowsPrivateDirectory(path, created);
  else {
    const info = lstatSync(path);
    if ((info.mode & 0o077) !== 0 || (process.getuid && info.uid !== process.getuid())) failure('NOTIFICATION_SPOOL_UNAVAILABLE');
  }
  checkedDirectory(path);
  return path;
}

function readReceipt(path: string, expected: Buffer): 'absent' | 'same' | 'conflict' {
  try {
    const info = lstatSync(path);
    if (!info.isFile() || info.isSymbolicLink() || info.size !== expected.length || info.nlink !== 1) return 'conflict';
    const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const opened = fstatSync(fd);
      if (!opened.isFile() || opened.dev !== info.dev || opened.ino !== info.ino || opened.size !== expected.length || opened.nlink !== 1) return 'conflict';
      const bytes = Buffer.alloc(expected.length + 1);
      let offset = 0;
      while (offset < bytes.length) {
        const count = readSync(fd, bytes, offset, bytes.length - offset, null);
        if (!count) break;
        offset += count;
      }
      return offset === expected.length && bytes.subarray(0, offset).equals(expected) ? 'same' : 'conflict';
    } finally { closeSync(fd); }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'absent';
    throw error;
  }
}

/** A crash may leave a prefix of the exact staged bytes. Preserve any file
 * that cannot be proved to be such a prefix, including links to other files. */
function removableStagingFile(path: string, expected: Buffer): boolean {
  const before = lstatSync(path);
  if (!before.isFile() || before.isSymbolicLink() || before.size < 1 || before.size > expected.length || before.nlink > 2) return false;
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const after = fstatSync(fd);
    if (!after.isFile() || after.dev !== before.dev || after.ino !== before.ino || after.size !== before.size || after.nlink !== before.nlink) return false;
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!count) break;
      offset += count;
    }
    return offset === bytes.length && bytes.equals(expected.subarray(0, offset));
  } finally { closeSync(fd); }
}

/** Explicit user action only. A retry reconciles exact bytes after a crash. */
export function saveNotificationLocalReceipt(store: Store, projectId: string, eventId: string,
  hooks: { afterLink?: () => void } = {}): { state: Exclude<ReceiptState, 'available'> } {
  if (!uuid.test(projectId) || !uuid.test(eventId)) failure('NOTIFICATION_NOT_FOUND');
  const row = store.db.prepare(`SELECT e.id AS eventId,e.created_at AS createdAt,f.trigger_id AS triggerId,
    t.agent_id AS agentId,f.source_event_type AS eventType,f.source_task_id AS sourceTaskId,f.task_id AS taskId
    FROM events e JOIN personal_agent_trigger_fires f ON f.project_id=e.scope_id AND f.notification_state='delivered'
      AND f.trigger_id=json_extract(CASE WHEN json_valid(e.payload) THEN e.payload ELSE '{}' END,'$.triggerId')
      AND f.source_event_type=json_extract(CASE WHEN json_valid(e.payload) THEN e.payload ELSE '{}' END,'$.eventType')
      AND f.source_task_id=json_extract(CASE WHEN json_valid(e.payload) THEN e.payload ELSE '{}' END,'$.sourceTaskId')
      AND f.task_id=json_extract(CASE WHEN json_valid(e.payload) THEN e.payload ELSE '{}' END,'$.taskId')
    JOIN personal_agent_event_triggers t ON t.project_id=f.project_id AND t.id=f.trigger_id
    WHERE e.scope_id=? AND e.id=? AND e.type='personal-agent.trigger-notification'
      AND t.agent_id=json_extract(CASE WHEN json_valid(e.payload) THEN e.payload ELSE '{}' END,'$.agentId')`)
    .get(projectId, eventId) as { eventId: string; createdAt: string; triggerId: string; agentId: string; eventType: string; sourceTaskId: string; taskId: string } | undefined;
  if (!row || ![row.triggerId, row.agentId, row.sourceTaskId, row.taskId].every(id => uuid.test(id)) ||
      !['task.failed', 'task.blocked'].includes(row.eventType) || typeof row.createdAt !== 'string' ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(row.createdAt) ||
      !Number.isFinite(Date.parse(row.createdAt)) || new Date(row.createdAt).toISOString() !== row.createdAt) failure('NOTIFICATION_NOT_FOUND');
  const bytes = Buffer.from(JSON.stringify({ version: 1, projectId, ...row }) + '\n');
  const hash = digest(bytes);
  const db = store.db;
  const transaction = <T>(fn: () => T): T => {
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; } catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  const now = () => new Date().toISOString();
  const prior = transaction(() => {
    if (db.prepare('SELECT 1 FROM notification_receipt_cleanup WHERE project_id=? AND event_id=?').get(projectId, eventId)) {
      failure('NOTIFICATION_RECEIPT_CONFLICT');
    }
    const existing = db.prepare('SELECT payload_sha256 AS hash,state FROM notification_local_receipts WHERE project_id=? AND event_id=?')
      .get(projectId, eventId) as { hash: string; state: Exclude<ReceiptState, 'available'> } | undefined;
    if (existing && existing.hash !== hash) failure('NOTIFICATION_RECEIPT_CONFLICT');
    if (!existing) db.prepare(`INSERT INTO notification_local_receipts(project_id,event_id,payload_sha256,state,created_at,updated_at)
      VALUES(?,?,?,'pending',?,?)`).run(projectId, eventId, hash, now(), now());
    return existing?.state;
  });
  if (prior === 'delivered' || prior === 'conflict') return { state: prior };
  try {
    // The write lock serializes staging cleanup and dispatch across processes.
    // A crash releases the lock while leaving the durable pending intent intact.
    return transaction(() => {
      if (db.prepare('SELECT 1 FROM notification_receipt_cleanup WHERE project_id=? AND event_id=?').get(projectId, eventId)) {
        failure('NOTIFICATION_RECEIPT_CONFLICT');
      }
      const state = db.prepare('SELECT state FROM notification_local_receipts WHERE project_id=? AND event_id=?')
        .get(projectId, eventId)?.state;
      if (state === 'delivered' || state === 'conflict') return { state };
      const spool = privateNotificationSpool(store.databasePath);
      const destination = resolve(spool, `${eventId}.json`), temporary = resolve(spool, `.${eventId}.pending`);
      try {
        const staged = lstatSync(temporary);
        if (!removableStagingFile(temporary, bytes)) failure('NOTIFICATION_SPOOL_UNAVAILABLE');
        if (staged.nlink === 2) {
          const final = lstatSync(destination);
          if (!final.isFile() || final.isSymbolicLink() || final.dev !== staged.dev || final.ino !== staged.ino) failure('NOTIFICATION_SPOOL_UNAVAILABLE');
        }
        unlinkSync(temporary);
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      let current = readReceipt(destination, bytes);
      if (current === 'absent') {
        const fd = openSync(temporary, 'wx', 0o600);
        try { writeFileSync(fd, bytes); fsyncSync(fd); } finally { closeSync(fd); }
        linkSync(temporary, destination);
        hooks.afterLink?.();
        unlinkSync(temporary);
        if (process.platform !== 'win32') { const dir = openSync(spool, 'r'); try { fsyncSync(dir); } finally { closeSync(dir); } }
        current = readReceipt(destination, bytes);
      }
      const result = current === 'same' ? 'delivered' as const : 'conflict' as const;
      db.prepare(`UPDATE notification_local_receipts SET state=?,updated_at=? WHERE project_id=? AND event_id=? AND payload_sha256=?`)
        .run(result, now(), projectId, eventId, hash);
      return { state: result };
    });
  } catch {
    // Leave a pending intent. A later explicit retry checks the final bytes.
    return failure('NOTIFICATION_SPOOL_UNAVAILABLE');
  }
}
