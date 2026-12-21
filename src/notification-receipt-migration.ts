export const NOTIFICATION_RECEIPT_MIGRATION = `
  CREATE TABLE IF NOT EXISTS notification_local_receipts (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    payload_sha256 TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('pending','delivered','conflict')),
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(project_id,event_id)
  );
  PRAGMA user_version=76;
`;
