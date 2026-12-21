import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { decodeProjectArtifactContent, MAX_PROJECT_ARTIFACT_BYTES } from './artifacts.js';

// Bound work even for a corrupted version number or an unusually long history.
// Histories outside this window cannot receive a complete ancestry attestation.
const MAX_ANCESTORS = 128;
type Ancestor = { version: number; baseVersion: number; baseSha256: string; sha256: string;
  byteLength: number; content: Uint8Array | null };

/** Verify every preceding version's bytes and parent link in the caller's
 * transaction. A missing, oversized or corrupt ancestor fails the attestation. */
export function verifyArtifactAncestry(db: DatabaseSync, projectId: string, artifactId: string, version: number): boolean {
  if (!Number.isSafeInteger(version) || version < 1 || version > MAX_ANCESTORS) return false;
  const rows = db.prepare(`SELECT version,base_version AS baseVersion,base_sha256 AS baseSha256,sha256,
    byte_length AS byteLength,CASE WHEN length(content)<=${MAX_PROJECT_ARTIFACT_BYTES} THEN content ELSE NULL END AS content
    FROM project_artifact_versions WHERE project_id=? AND artifact_id=? AND version BETWEEN 1 AND ? ORDER BY version LIMIT ?`)
    .all(projectId, artifactId, version, MAX_ANCESTORS + 1) as Ancestor[];
  if (rows.length !== version) return false;
  let previous: string | undefined;
  for (const [index, row] of rows.entries()) {
    if (row.version !== index + 1 || row.baseVersion !== index || !/^[a-f0-9]{64}$/u.test(row.sha256) ||
        row.baseSha256 !== (previous ?? row.sha256) || !(row.content instanceof Uint8Array) || row.content.byteLength !== row.byteLength ||
        row.byteLength < 1 || row.byteLength > MAX_PROJECT_ARTIFACT_BYTES ||
        createHash('sha256').update(row.content).digest('hex') !== row.sha256) return false;
    try { decodeProjectArtifactContent(row.content); } catch { return false; }
    previous = row.sha256;
  }
  return true;
}
