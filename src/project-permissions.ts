import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';

export const projectPermissionsUpdateSchema = Type.Object({
  workspaceWrites: Type.Union([Type.Literal('approval-required'), Type.Literal('disabled')]),
  terminal: Type.Union([Type.Literal('enabled'), Type.Literal('disabled')]),
  revision: Type.Integer({ minimum: 0, maximum: 2_147_483_647 })
}, { additionalProperties: false });
export type ProjectPermissionsUpdate = Static<typeof projectPermissionsUpdateSchema>;
export type ProjectPermissions = ProjectPermissionsUpdate & { updatedAt: string | null };

export function getProjectPermissions(db: DatabaseSync, projectId: string): ProjectPermissions | undefined {
  const row = db.prepare(`SELECT COALESCE(v.workspace_writes,'approval-required') AS workspaceWrites,
    COALESCE(v.terminal,'enabled') AS terminal,COALESCE(v.revision,0) AS revision,v.updated_at AS updatedAt
    FROM projects p LEFT JOIN project_permissions v ON v.project_id=p.id WHERE p.id=?`).get(projectId) as ProjectPermissions | undefined;
  return row ? { ...row } : undefined;
}

export function setProjectPermissions(db: DatabaseSync, projectId: string, input: unknown): ProjectPermissions | null {
  if (!Value.Check(projectPermissionsUpdateSchema, input)) throw new Error('INVALID_PROJECT_PERMISSIONS');
  db.exec('BEGIN IMMEDIATE');
  try {
    const current = getProjectPermissions(db, projectId);
    if (!current) throw new Error('PROJECT_NOT_FOUND');
    if (current.revision !== input.revision) { db.exec('ROLLBACK'); return null; }
    const changed = current.workspaceWrites !== input.workspaceWrites || current.terminal !== input.terminal;
    if (changed && current.revision === 2_147_483_647) throw new Error('PROJECT_PERMISSIONS_REVISION_EXHAUSTED');
    const next = changed ? { ...input, revision: input.revision + 1, updatedAt: new Date().toISOString() } : current;
    const at = changed ? next.updatedAt! : new Date().toISOString();
    if (changed) db.prepare(`INSERT INTO project_permissions(project_id,workspace_writes,terminal,revision,updated_at) VALUES(?,?,?,?,?)
      ON CONFLICT(project_id) DO UPDATE SET workspace_writes=excluded.workspace_writes,terminal=excluded.terminal,
        revision=excluded.revision,updated_at=excluded.updated_at`)
      .run(projectId, next.workspaceWrites, next.terminal, next.revision, next.updatedAt);
    // Revocation is permanent for outstanding grants. Re-enabling a capability
    // must require a new review rather than resurrecting an earlier approval.
    if (current.workspaceWrites === 'disabled' || next.workspaceWrites === 'disabled') {
      const revoked = db.prepare(`UPDATE approvals SET revoked_at=? WHERE project_id=? AND scope='workspace.write'
        AND revoked_at IS NULL AND expires_at>?`).run(at, projectId, at);
      const reset = db.prepare(`UPDATE patch_proposals SET state='pending' WHERE project_id=? AND state='approved'`)
        .run(projectId);
      if (revoked.changes || reset.changes) db.prepare('INSERT INTO events(id,scope_id,type,payload,created_at) VALUES(?,?,?,?,?)')
        .run(randomUUID(), projectId, 'workspace.approvals-invalidated',
          JSON.stringify({ approvals: Number(revoked.changes), proposals: Number(reset.changes) }), at);
    }
    if (current.terminal === 'disabled' || next.terminal === 'disabled') {
      // used_at records execution, so expire unused grants without claiming
      // that they were consumed by a command.
      const revoked = db.prepare(`UPDATE terminal_approvals SET expires_at=? WHERE project_id=?
        AND used_at IS NULL AND expires_at>?`).run(at, projectId, at);
      if (revoked.changes) db.prepare('INSERT INTO events(id,scope_id,type,payload,created_at) VALUES(?,?,?,?,?)')
        .run(randomUUID(), projectId, 'terminal.approvals-invalidated', JSON.stringify({ count: Number(revoked.changes) }), at);
    }
    if (!changed) { db.exec('COMMIT'); return current; }
    db.prepare('INSERT INTO events(id,scope_id,type,payload,created_at) VALUES(?,?,?,?,?)')
      .run(randomUUID(), projectId, 'project.permissions-updated',
        JSON.stringify({ workspaceWrites: next.workspaceWrites, terminal: next.terminal, revision: next.revision }), next.updatedAt);
    db.exec('COMMIT');
    return next;
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

export function assertProjectCapability(db: DatabaseSync, projectId: string, capability: 'workspace.write' | 'terminal'): void {
  const policy = getProjectPermissions(db, projectId);
  if (!policy) throw new Error('PROJECT_NOT_FOUND');
  if (capability === 'workspace.write' ? policy.workspaceWrites === 'disabled' : policy.terminal === 'disabled') {
    throw new Error('PROJECT_PERMISSION_DENIED');
  }
}
