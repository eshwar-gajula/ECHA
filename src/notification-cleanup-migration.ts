export const NOTIFICATION_CLEANUP_MIGRATION = `
  CREATE TABLE IF NOT EXISTS notification_receipt_cleanup (
    project_id TEXT NOT NULL, event_id TEXT NOT NULL, payload_sha256 TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('pending','cleaned','conflict')),
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(project_id,event_id)
  );
  CREATE TRIGGER IF NOT EXISTS notification_receipt_project_delete BEFORE DELETE ON projects BEGIN
    INSERT OR IGNORE INTO notification_receipt_cleanup(project_id,event_id,payload_sha256,state,created_at,updated_at)
      SELECT project_id,event_id,payload_sha256,'pending',created_at,updated_at
      FROM notification_local_receipts WHERE project_id=OLD.id;
  END;
  PRAGMA user_version=77;
`;
