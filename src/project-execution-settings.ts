import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';

export const projectExecutionSettingsUpdateSchema = Type.Object({
  maxSteps: Type.Integer({ minimum: 1, maximum: 12 }),
  revision: Type.Integer({ minimum: 0, maximum: 2_147_483_647 })
}, { additionalProperties: false });
export type ProjectExecutionSettingsUpdate = Static<typeof projectExecutionSettingsUpdateSchema>;
export type ProjectExecutionSettings = ProjectExecutionSettingsUpdate & { updatedAt: string | null };

export function getProjectExecutionSettings(db: DatabaseSync, projectId: string): ProjectExecutionSettings | undefined {
  const row = db.prepare(`SELECT COALESCE(s.max_steps,12) AS maxSteps,COALESCE(s.revision,0) AS revision,
    s.updated_at AS updatedAt FROM projects p LEFT JOIN project_execution_settings s ON s.project_id=p.id WHERE p.id=?`)
    .get(projectId) as ProjectExecutionSettings | undefined;
  return row ? { ...row } : undefined;
}

export function setProjectExecutionSettings(db: DatabaseSync, projectId: string, input: unknown): ProjectExecutionSettings | null {
  if (!Value.Check(projectExecutionSettingsUpdateSchema, input)) throw new Error('INVALID_PROJECT_EXECUTION_SETTINGS');
  db.exec('BEGIN IMMEDIATE');
  try {
    const current = getProjectExecutionSettings(db, projectId);
    if (!current) throw new Error('PROJECT_NOT_FOUND');
    if (current.revision !== input.revision) { db.exec('ROLLBACK'); return null; }
    if (current.maxSteps === input.maxSteps) { db.exec('COMMIT'); return current; }
    if (current.revision === 2_147_483_647) throw new Error('PROJECT_EXECUTION_REVISION_EXHAUSTED');
    const next = { ...input, revision: input.revision + 1, updatedAt: new Date().toISOString() };
    db.prepare(`INSERT INTO project_execution_settings(project_id,max_steps,revision,updated_at) VALUES(?,?,?,?)
      ON CONFLICT(project_id) DO UPDATE SET max_steps=excluded.max_steps,revision=excluded.revision,updated_at=excluded.updated_at`)
      .run(projectId, next.maxSteps, next.revision, next.updatedAt);
    db.prepare('INSERT INTO events(id,scope_id,type,payload,created_at) VALUES(?,?,?,?,?)')
      .run(randomUUID(), projectId, 'project.execution-settings-updated', JSON.stringify({ maxSteps: next.maxSteps, revision: next.revision }), next.updatedAt);
    db.exec('COMMIT');
    return next;
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

/** The project limit can only reduce a caller's native model-turn budget. */
export function projectNativeStepLimit(db: DatabaseSync, projectId: string, requested = 6): number {
  if (!Number.isSafeInteger(requested) || requested < 1 || requested > 12) throw new Error('INVALID_TASK_STEP_LIMIT');
  const policy = getProjectExecutionSettings(db, projectId);
  if (!policy) throw new Error('PROJECT_NOT_FOUND');
  return Math.min(requested, policy.maxSteps);
}

/** Codex manages its own turns and cannot honor a lower native ceiling. */
export function assertProjectCodexAllowed(db: DatabaseSync, projectId: string): void {
  const policy = getProjectExecutionSettings(db, projectId);
  if (!policy) throw new Error('PROJECT_NOT_FOUND');
  if (policy.maxSteps < 12) throw new Error('PROJECT_EXECUTION_ENGINE_RESTRICTED');
}
