export const RESEARCH_REPORT_MIGRATION = `
  CREATE TABLE IF NOT EXISTS research_reports (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 200), revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 2147483647),
    state TEXT NOT NULL CHECK(state IN ('draft','final')), entries_json TEXT NOT NULL CHECK(json_valid(entries_json)),
    report_json TEXT NOT NULL CHECK(json_valid(report_json)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, finalized_at TEXT,
    receipt_sha256 TEXT,
    CHECK((state='draft' AND finalized_at IS NULL AND receipt_sha256 IS NULL) OR
          (state='final' AND finalized_at IS NOT NULL AND length(receipt_sha256)=64))
  );
  CREATE INDEX IF NOT EXISTS research_reports_project ON research_reports(project_id,updated_at DESC,id);
  CREATE TRIGGER IF NOT EXISTS research_reports_final_immutable BEFORE UPDATE ON research_reports
    WHEN OLD.state='final' BEGIN SELECT RAISE(ABORT,'RESEARCH_REPORT_IMMUTABLE'); END;
  PRAGMA user_version=71;
`;
