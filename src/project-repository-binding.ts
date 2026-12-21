import { randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';
import { assertWorkspaceDirectoryIdentity, captureWorkspaceDirectoryIdentity, type WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { workspaceDisplayName, workspaceGitContext } from './workspace-git-context.js';

// Apply in the Store migration transaction. Keep cleared rows to prevent stale revisions being reused.
export const projectRepositoryBindingMigration = `CREATE TABLE IF NOT EXISTS project_repository_bindings (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  workspace_path TEXT, device_id TEXT, inode_id TEXT, revision INTEGER NOT NULL CHECK(revision > 0), updated_at TEXT NOT NULL,
  CHECK ((workspace_path IS NULL AND device_id IS NULL AND inode_id IS NULL) OR
         (workspace_path IS NOT NULL AND device_id IS NOT NULL AND inode_id IS NOT NULL))
)`;

export const projectRepositoryBindingUpdateSchema = Type.Object({
  workspaceRoot: Type.Union([Type.String({ minLength: 1, maxLength: 4096, pattern: '^[^\\u0000]+$' }), Type.Null()]),
  revision: Type.Integer({ minimum: 0, maximum: 2_147_483_647 })
}, { additionalProperties: false });
export const projectRepositoryBindingResponseSchema = Type.Object({ configured: Type.Boolean(),
  name: Type.Union([Type.String(), Type.Null()]), revision: Type.Integer({ minimum: 0 }),
  updatedAt: Type.Union([Type.String(), Type.Null()]) }, { additionalProperties: false });
export type ProjectRepositoryBindingUpdate = Static<typeof projectRepositoryBindingUpdateSchema>;
export type ProjectRepositoryBinding = { configured: boolean; name: string | null; revision: number; updatedAt: string | null };

type StoredBinding = { path: string | null; device: string | null; inode: string | null; revision: number; updatedAt: string | null };

function readBinding(db: DatabaseSync, projectId: string): StoredBinding {
  const row = db.prepare(`SELECT b.workspace_path AS path,b.device_id AS device,b.inode_id AS inode,
    COALESCE(b.revision,0) AS revision,b.updated_at AS updatedAt FROM projects p
    LEFT JOIN project_repository_bindings b ON b.project_id=p.id WHERE p.id=?`).get(projectId) as StoredBinding | undefined;
  if (!row) throw new Error('PROJECT_NOT_FOUND');
  return row;
}

function identityOf(row: StoredBinding): WorkspaceDirectoryIdentity | undefined {
  if (row.path === null && row.device === null && row.inode === null) return undefined;
  if (typeof row.path !== 'string' || !isAbsolute(row.path) || row.path.length > 4096 || row.path.includes('\0') ||
      typeof row.device !== 'string' || !/^\d{1,64}$/u.test(row.device) ||
      typeof row.inode !== 'string' || !/^\d{1,64}$/u.test(row.inode)) throw new Error('INVALID_REPOSITORY_BINDING');
  return { path: row.path, device: row.device, inode: row.inode };
}

function publicBinding(row: StoredBinding): ProjectRepositoryBinding {
  const identity = identityOf(row);
  return { configured: !!identity, name: identity ? workspaceDisplayName(identity) : null, revision: row.revision, updatedAt: row.updatedAt };
}

/** Metadata safe for display. The absolute path and directory identity stay on the server. */
export function getProjectRepositoryBinding(db: DatabaseSync, projectId: string): ProjectRepositoryBinding {
  return publicBinding(readBinding(db, projectId));
}

async function authorize(identity: WorkspaceDirectoryIdentity, allowedRoot: string, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const root = await realpath(allowedRoot).catch(() => { throw new Error('WORKSPACE_NOT_AUTHORIZED'); });
  const rel = relative(root, identity.path);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error('WORKSPACE_NOT_AUTHORIZED');
  await assertWorkspaceDirectoryIdentity(identity);
  signal.throwIfAborted();
}

/** Revalidate the original directory and current authorization every time it is reused. */
export async function resolveProjectRepositoryBinding(db: DatabaseSync, projectId: string, allowedRoot: string, signal: AbortSignal): Promise<WorkspaceDirectoryIdentity | undefined> {
  const identity = identityOf(readBinding(db, projectId));
  if (!identity) return undefined;
  await authorize(identity, allowedRoot, signal);
  const git = await workspaceGitContext(identity, signal);
  if (!git.available) throw new Error('REPOSITORY_UNAVAILABLE');
  return identity;
}

/** Bind or clear a repository with compare-and-swap. Authorization precedes any persistent change. */
export async function setProjectRepositoryBinding(db: DatabaseSync, projectId: string, input: unknown, allowedRoot: string, signal: AbortSignal): Promise<ProjectRepositoryBinding | null> {
  if (!Value.Check(projectRepositoryBindingUpdateSchema, input)) throw new Error('INVALID_REPOSITORY_BINDING');
  readBinding(db, projectId);
  signal.throwIfAborted();
  let identity: WorkspaceDirectoryIdentity | undefined;
  if (input.workspaceRoot !== null) {
    if (!isAbsolute(input.workspaceRoot)) throw new Error('INVALID_REPOSITORY_BINDING');
    identity = await captureWorkspaceDirectoryIdentity(resolve(input.workspaceRoot));
    if (!identity) throw new Error('WORKSPACE_NOT_AUTHORIZED');
    await authorize(identity, allowedRoot, signal);
    if (!(await workspaceGitContext(identity, signal)).available) throw new Error('REPOSITORY_UNAVAILABLE');
    await authorize(identity, allowedRoot, signal);
  }
  signal.throwIfAborted();
  db.exec('BEGIN IMMEDIATE');
  try {
    const current = readBinding(db, projectId);
    if (current.revision !== input.revision) { db.exec('ROLLBACK'); return null; }
    if (current.path === (identity?.path ?? null) && current.device === (identity?.device ?? null) && current.inode === (identity?.inode ?? null)) {
      db.exec('COMMIT'); return publicBinding(current);
    }
    if (current.revision === 2_147_483_647) throw new Error('REPOSITORY_BINDING_REVISION_EXHAUSTED');
    const revision = current.revision + 1, updatedAt = new Date().toISOString();
    db.prepare(`INSERT INTO project_repository_bindings(project_id,workspace_path,device_id,inode_id,revision,updated_at) VALUES(?,?,?,?,?,?)
      ON CONFLICT(project_id) DO UPDATE SET workspace_path=excluded.workspace_path,device_id=excluded.device_id,
      inode_id=excluded.inode_id,revision=excluded.revision,updated_at=excluded.updated_at`)
      .run(projectId, identity?.path ?? null, identity?.device ?? null, identity?.inode ?? null, revision, updatedAt);
    db.prepare('INSERT INTO events(id,scope_id,type,payload,created_at) VALUES(?,?,?,?,?)')
      .run(randomUUID(), projectId, 'project.repository-binding-updated', JSON.stringify({ configured: !!identity, revision }), updatedAt);
    const result = getProjectRepositoryBinding(db, projectId);
    db.exec('COMMIT'); return result;
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
