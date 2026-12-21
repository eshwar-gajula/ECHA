export const KNOWLEDGE_REFRESH_MIGRATION = `
  CREATE TABLE IF NOT EXISTS knowledge_refresh_approvals (
    project_id TEXT PRIMARY KEY REFERENCES knowledge_roots(project_id) ON DELETE CASCADE,
    approval_id TEXT NOT NULL, root_path TEXT NOT NULL, device TEXT NOT NULL, inode TEXT NOT NULL, approved_at TEXT NOT NULL
  );
  CREATE TRIGGER IF NOT EXISTS knowledge_refresh_root_changed AFTER UPDATE OF root_path ON knowledge_roots
    WHEN OLD.root_path<>NEW.root_path BEGIN DELETE FROM knowledge_refresh_approvals WHERE project_id=NEW.project_id; END;
  PRAGMA user_version=74;
`;
