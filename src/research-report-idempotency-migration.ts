import type { DatabaseSync } from 'node:sqlite';

/** Run inside the caller's migration transaction. Older databases may already
 * contain these columns after a restored snapshot or a repeated migration. */
export function migrateResearchReportIdempotency(db: DatabaseSync): void {
  const columns = new Map((db.prepare('PRAGMA table_info(research_reports)').all() as Array<{ name: string; type: string; notnull: number }>)
    .map(column => [column.name, column]));
  for (const name of ['create_key_sha256', 'create_fingerprint_sha256']) {
    const column = columns.get(name);
    if (column && (column.type.toUpperCase() !== 'TEXT' || column.notnull !== 0)) throw new Error('INVALID_RESEARCH_REPORT_SCHEMA');
    if (!column) db.exec(`ALTER TABLE research_reports ADD COLUMN ${name} TEXT`);
  }
  const invalid = db.prepare(`SELECT 1 FROM research_reports WHERE
    (create_key_sha256 IS NULL) <> (create_fingerprint_sha256 IS NULL) OR
    (create_key_sha256 IS NOT NULL AND (length(create_key_sha256)<>64 OR create_key_sha256 GLOB '*[^0-9a-f]*' OR
      length(create_fingerprint_sha256)<>64 OR create_fingerprint_sha256 GLOB '*[^0-9a-f]*')) LIMIT 1`).get();
  if (invalid) throw new Error('INVALID_RESEARCH_REPORT_SCHEMA');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS research_reports_create_key ON research_reports(project_id,create_key_sha256) WHERE create_key_sha256 IS NOT NULL');
  const index = (db.prepare('PRAGMA index_list(research_reports)').all() as Array<{ name: string; unique: number; partial: number }>)
    .find(item => item.name === 'research_reports_create_key');
  const fields = (db.prepare('PRAGMA index_info(research_reports_create_key)').all() as Array<{ name: string }>).map(item => item.name);
  const sql = String(db.prepare("SELECT sql FROM sqlite_schema WHERE type='index' AND name='research_reports_create_key'").get()?.sql ?? '');
  if (!index || index.unique !== 1 || index.partial !== 1 || fields.join(',') !== 'project_id,create_key_sha256' ||
      !/\bWHERE\s+create_key_sha256\s+IS\s+NOT\s+NULL\s*$/iu.test(sql)) {
    throw new Error('INVALID_RESEARCH_REPORT_SCHEMA');
  }
  db.exec('PRAGMA user_version=72');
}
