import { constants } from 'node:fs';
import { createHash } from 'node:crypto';
import { link, lstat, mkdir, mkdtemp, open, rmdir, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { DATABASE_SCHEMA_VERSION } from './schema-version.js';

// An integrity check verifies SQLite pages, not the application schema. Check
// stable columns on legacy databases and security-critical tables on current
// databases before publishing a copy that the application will open.
const coreColumns: Record<string, readonly string[]> = {
  projects: ['id', 'name', 'created_at'],
  conversations: ['id', 'project_id', 'title', 'created_at'],
  messages: ['id', 'conversation_id', 'role', 'content', 'created_at'],
  tasks: ['id', 'project_id', 'objective', 'state', 'revision', 'created_at', 'updated_at']
};
// Each set is required from its introduction onward, even for an older backup.
// Checking only the latest version would let an incomplete historical database
// be published as a valid recovery snapshot.
const versionedColumns: ReadonlyArray<readonly [number, Record<string, readonly string[]>]> = [
  [19, { task_plan_step_runs: ['task_id', 'plan_revision', 'step_id', 'claim_id', 'state'] }],
  [63, { active_message_search_documents: ['id', 'message_id', 'project_id'] }],
  [65, { project_model_preferences: ['project_id', 'provider_id', 'model_id', 'revision'] }],
  [66, { project_permissions: ['project_id', 'workspace_writes', 'terminal', 'revision'] }],
  [67, { project_execution_settings: ['project_id', 'max_steps', 'revision'] }],
  [70, { task_plan_step_runs: ['execution_evidence_json'] }],
  [71, { research_reports: ['id', 'project_id', 'title', 'revision', 'state', 'entries_json', 'report_json', 'created_at', 'updated_at', 'finalized_at', 'receipt_sha256'] }],
  [72, { research_reports: ['create_key_sha256', 'create_fingerprint_sha256'] }],
  [73, { remote_completion_receipts: ['project_id', 'job_id', 'worker_id', 'lease_sha256', 'result_sha256', 'completed_at'] }],
  [74, { knowledge_refresh_approvals: ['project_id', 'approval_id', 'root_path', 'device', 'inode', 'approved_at'] }],
  [75, { remote_cancellation_receipts: ['project_id', 'job_id', 'state', 'cancelled_at'] }],
  [85, { remote_claim_receipts: ['project_id', 'worker_id', 'nonce', 'job_id', 'expires_at'] }],
  [86, { remote_workers: ['work_type'], remote_jobs: ['work_type'] }],
  [88, { project_image_assets: ['id', 'project_id', 'title', 'width', 'height', 'bytes', 'sha256', 'request_hash', 'idempotency_key', 'created_at'] }]
];

// SQLite integrity_check does not validate application triggers. Bind the
// security and index maintenance triggers to the definitions shipped by each
// migration. Hash the exact SQLite definition, including whitespace in literals.
// Historical snapshots only require triggers introduced by their schema version.
const requiredTriggers: ReadonlyArray<readonly [number, string, string, string]> = [
  [11, 'knowledge_documents_ai', 'knowledge_documents', 'ddeb9c20209b640bee7c00865e8883596278d24d944259148f5a1d7a8c12dfbf'],
  [11, 'knowledge_documents_ad', 'knowledge_documents', 'be686200e92d629c6302c98905695b11f76caccad218a28189c3fb952fb58229'],
  [11, 'knowledge_documents_au', 'knowledge_documents', 'd1dc4bf42036532533bdf5df6ee4ac9aed8b15e5285c7c6cc0579f84bcad9051'],
  [60, 'memory_semantic_invalidate', 'memories', '7bfb16b81f73e549ac5e9d9f0080f764790dce5c4b79605e06eca0620202a39d'],
  [60, 'memory_semantic_conversation_privacy', 'conversations', '32bc44cdaa239975b714b227db66e3b7994d5eaede212e0c5a312f0f0c6ac2e4'],
  [60, 'memory_semantic_message_delete', 'messages', '6f54c81b01b06b068b6190ae7d8474a84acd7661e5924a9899e8f36eeb977d1a'],
  [61, 'knowledge_document_id_range_insert', 'knowledge_documents', 'd692808891de3f7aa41e12b17ad588061db2f93452556b478e02e37717ad8876'],
  [61, 'knowledge_document_id_range_update', 'knowledge_documents', '114c0d9ce0212b8fde50bc3e18134ee55ade0d19038f9b1860d4438b24720815'],
  [63, 'active_message_search_insert', 'active_message_search_documents', '0aa590a328d59e7bbf179dd2d47d671933418289dc757c4914ea2bbcfc405f33'],
  [63, 'active_message_search_delete', 'active_message_search_documents', '4730855a0ebe9301d0566bf62bfbd228ce570d56f5a8be0dbbe5cbfd115ea33a'],
  [63, 'active_message_search_message_insert', 'messages', '0f4f698d7c254a1e54b787c93039385fd15cf61075591305efb5c6df6d93b306'],
  [63, 'active_message_search_message_update', 'messages', 'b76597a20935e3869682085162893f311381f9804edf8e563b73cec888e8bda6'],
  [63, 'active_message_search_conversation_update', 'conversations', 'f94626fe23e260e5e66651f3a571616877707b6fa797e6f6caf8ab1e7bd92715'],
  [71, 'research_reports_final_immutable', 'research_reports', '07cc428d694853bbb33390fce7f85ae2409c4b3dcee3c373d93611e380d7be9b'],
  [73, 'remote_completion_receipts_immutable', 'remote_completion_receipts', '3ae69a82b3d64e350e5888dcdbf9720ad4ebe9923880b1499477e87849835a74'],
  [74, 'knowledge_refresh_root_changed', 'knowledge_roots', 'cab624389f78a72b9dbddb6b9bb435fe9c2c42287b11691e64e42e860e5e080f'],
  [75, 'remote_cancellation_receipts_immutable', 'remote_cancellation_receipts', 'b8aaae6cc19f9fead9f680d06ab5be1beb932b906d2a5020e5146fd77447e6f9'],
  [77, 'notification_receipt_project_delete', 'projects', 'c48a624047e26ad13080d022f1b23f7a4e719240caf7ca3a7067ae5b086ac535'],
  [78, 'memory_retrieval_document_insert', 'memory_retrieval_documents', 'bc3e51c4522319d67941c821babc05e595fd8cef329a12a36cd7f270c66c28d2'],
  [78, 'memory_retrieval_document_delete', 'memory_retrieval_documents', '95844ed7292f99b0fd979e99cd82b582cf06bbc9e52b20b22c384cf43067b859'],
  [78, 'memory_retrieval_document_update', 'memory_retrieval_documents', '3b95a45b4d2a54bdda5e0f5b560de56bc0b5805f3d71432e22609c5b51594c92'],
  [78, 'memory_retrieval_insert', 'memories', '134029b022c3c7d53684d8d8daa6c7809403979eda5fef687433cd33ffbe6d01'],
  [78, 'memory_retrieval_update', 'memories', '87766899b127b04027d13315300fc51a5bf2816d023176dc14b15f4d43f2a290'],
  [85, 'remote_claim_receipts_immutable', 'remote_claim_receipts', '77b1e26420b63615d7b0c49fe0555cbf6f35d1d1c2f0884be13ba150c31647a5']
];

function validateSnapshot(path: string): void {
  const db = new DatabaseSync(path, { readOnly: true, enableForeignKeyConstraints: true });
  try {
    // Recovery inputs may have been modified outside ECHA. Prevent schema
    // expressions from invoking unsafe SQL functions while checking the copy.
    db.exec('PRAGMA trusted_schema=OFF');
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='view' LIMIT 1").get()) {
      throw new Error('UNSUPPORTED_ECHA_DATABASE');
    }
    const integrity = db.prepare('PRAGMA integrity_check').all();
    if (integrity.length !== 1 || integrity[0]?.integrity_check !== 'ok') {
      throw new Error('DATABASE_INTEGRITY_FAILED');
    }
    if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('DATABASE_FOREIGN_KEYS_FAILED');
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
    if (!Number.isSafeInteger(version) || version < 2 || version > DATABASE_SCHEMA_VERSION) {
      throw new Error('UNSUPPORTED_ECHA_DATABASE');
    }
    const required: Record<string, readonly string[]> = { ...coreColumns };
    for (const [introduced, tables] of versionedColumns) {
      if (version < introduced) continue;
      for (const [table, columns] of Object.entries(tables)) required[table] = [...(required[table] ?? []), ...columns];
    }
    const tableNames = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row => String(row.name)));
    for (const [table, columns] of Object.entries(required)) {
      // Table identifiers come exclusively from the constants above.
      if (!tableNames.has(table)) throw new Error('UNSUPPORTED_ECHA_DATABASE');
      const actual = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(row => String(row.name)));
      if (columns.some(column => !actual.has(column))) throw new Error('UNSUPPORTED_ECHA_DATABASE');
    }
    if (version >= 85) {
      const table = db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='remote_claim_receipts'").get();
      if (!table?.sql || createHash('sha256').update(String(table.sql)).digest('hex') !==
          'f7024defe0167a30457e03646d214818cc27edc05c76f237c862f140deb02d28') throw new Error('UNSUPPORTED_ECHA_DATABASE');
    }
    if (version >= 88) {
      const table = db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='project_image_assets'").get();
      if (!table?.sql || createHash('sha256').update(String(table.sql)).digest('hex') !==
          'f8636a411e7891c3760f112afa87b0005a865febf49d8d69803f071e87bb424f') throw new Error('UNSUPPORTED_ECHA_DATABASE');
    }
    const triggers = new Map((db.prepare("SELECT name,tbl_name,sql FROM sqlite_schema WHERE type='trigger'").all() as Array<{
      name: string; tbl_name: string; sql: string | null;
    }>).map(trigger => [trigger.name, trigger]));
    const knownTriggers = new Map(requiredTriggers.map(([, name, table, digest]) => [name, { table, digest }]));
    // Chat journals were introduced without a Store schema migration and may be absent
    // in snapshots created before the API was first opened. Validate the entire
    // optional journal when present, including its exact conversation purge trigger.
    {
      knownTriggers.set('chat_stream_conversation_purge', { table: 'conversations',
        digest: '501192e4cfd4bd61bd462a3f57ac8a8eefe23cd5753b396d1fe9885e37ab7266' });
      knownTriggers.set('chat_stream_conversation_readonly', { table: 'conversations',
        digest: '0241149bc14c4b9ed8dcddcaa2f1fe7ed3b110d17714ddc4e11ae156dcec6c10' });
      const journalTables = ['chat_stream_runs', 'chat_stream_frames'];
      if (journalTables.some(table => tableNames.has(table)) || triggers.has('chat_stream_conversation_purge') ||
          triggers.has('chat_stream_conversation_readonly')) {
        const journalColumns: Record<string, string[]> = {
          chat_stream_runs: ['scope', 'id', 'fingerprint', 'state', 'sequence', 'bytes', 'expires_at', 'user_message_id', 'finalized'],
          chat_stream_frames: ['scope', 'id', 'sequence', 'frame']
        };
        for (const [table, columns] of Object.entries(journalColumns)) {
          if (!tableNames.has(table)) throw new Error('UNSUPPORTED_ECHA_DATABASE');
          const actual = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(row => String(row.name)));
          if (columns.some(column => !actual.has(column))) throw new Error('UNSUPPORTED_ECHA_DATABASE');
        }
        if (!triggers.has('chat_stream_conversation_purge')) throw new Error('UNSUPPORTED_ECHA_DATABASE');
        const runColumns = new Set(db.prepare('PRAGMA table_info(chat_stream_runs)').all().map(row => String(row.name)));
        if ((runColumns.has('owner_id') || runColumns.has('owner_lease_until')) &&
            (!runColumns.has('owner_id') || !runColumns.has('owner_lease_until') || !triggers.has('chat_stream_conversation_readonly'))) {
          throw new Error('UNSUPPORTED_ECHA_DATABASE');
        }
      }
    }
    for (const [name, trigger] of triggers) {
      const known = knownTriggers.get(name);
      if (!known || trigger.tbl_name !== known.table || !trigger.sql ||
          createHash('sha256').update(trigger.sql).digest('hex') !== known.digest) {
        throw new Error('UNSUPPORTED_ECHA_DATABASE');
      }
    }
    for (const [introduced, name] of requiredTriggers) {
      if (version < introduced) continue;
      if (!triggers.has(name)) throw new Error('UNSUPPORTED_ECHA_DATABASE');
    }
  } finally { db.close(); }
}

/** Publish a validated SQLite snapshot in a new directory, separate from the active database. */
export async function recoverDatabase(sourcePath: string, destinationDirectory: string): Promise<string> {
  const source = resolve(sourcePath);
  const destination = resolve(destinationDirectory);
  if (!(await lstat(source)).isFile()) throw new Error('DATABASE_SOURCE_NOT_FILE');
  const staging = await mkdtemp(join(dirname(destination), '.echa-recovery-'));
  const snapshot = join(staging, 'echa.db');
  let reserved = false;
  let published = false;
  try {
    await mkdir(destination, { mode: 0o700 });
    reserved = true;
    const db = new DatabaseSync(source, { readOnly: true });
    try { await backup(db, snapshot, { rate: 128 }); }
    finally { db.close(); }
    // Publish a standalone database without WAL sidecars.
    const copy = new DatabaseSync(snapshot);
    try {
      if (copy.prepare('PRAGMA journal_mode=DELETE').get()?.journal_mode !== 'delete') {
        throw new Error('DATABASE_JOURNAL_MODE_FAILED');
      }
    }
    finally { copy.close(); }
    validateSnapshot(snapshot);
    const file = await open(snapshot, constants.O_RDWR);
    try { await file.sync(); } finally { await file.close(); }
    const result = join(destination, 'echa.db');
    await link(snapshot, result);
    published = true;
    return result;
  } finally {
    await unlink(snapshot).catch(() => {});
    await rmdir(staging).catch(() => {});
    if (reserved && !published) await rmdir(destination).catch(() => {});
  }
}
