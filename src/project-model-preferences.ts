import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';
import type { DatabaseSync } from 'node:sqlite';

const identifier = (maxLength: number) => Type.String({ minLength: 1, maxLength, pattern: '^[^\\u0000-\\u001f\\u007f-\\u009f]+$' });
export const projectModelPreferenceUpdateSchema = Type.Object({
  revision: Type.Integer({ minimum: 0, maximum: 2_147_483_647 }),
  route: Type.Union([Type.Null(), Type.Object({ providerId: identifier(128), model: identifier(256) }, { additionalProperties: false })])
}, { additionalProperties: false });
export type ProjectModelPreferenceUpdate = Static<typeof projectModelPreferenceUpdateSchema>;
export type ProjectModelPreference = ProjectModelPreferenceUpdate & { updatedAt: string | null };
export const projectModelPreferenceSchema = Type.Object({ ...projectModelPreferenceUpdateSchema.properties,
  updatedAt: Type.Union([Type.String(), Type.Null()]) }, { additionalProperties: false });
export const projectModelPreferenceRequestSchema = Type.Object({ ...projectModelPreferenceUpdateSchema.properties,
  privacy: Type.Union([Type.Literal('local-only'), Type.Literal('cloud-assisted')]) }, { additionalProperties: false });


/** A routing preference never authorizes cloud use or verifies provider availability. */
export function getProjectModelPreference(db: DatabaseSync, projectId: string): ProjectModelPreference | undefined {
  const row = db.prepare(`SELECT m.provider_id AS providerId,m.model_id AS model,m.revision,m.updated_at AS updatedAt
    FROM projects p LEFT JOIN project_model_preferences m ON m.project_id=p.id WHERE p.id=?`).get(projectId) as
    { providerId: string | null; model: string | null; revision: number | null; updatedAt: string | null } | undefined;
  if (!row) return undefined;
  return { route: row.providerId && row.model ? { providerId: row.providerId, model: row.model } : null,
    revision: row.revision ?? 0, updatedAt: row.updatedAt };
}

/** Compare-and-swap within a write transaction, including resets to automatic routing. */
export function setProjectModelPreference(db: DatabaseSync, projectId: string, input: unknown): ProjectModelPreference | null {
  if (!Value.Check(projectModelPreferenceUpdateSchema, input) || (input.route &&
      (input.route.providerId.trim() !== input.route.providerId || input.route.model.trim() !== input.route.model))) {
    throw new Error('INVALID_PROJECT_MODEL_PREFERENCE');
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const current = getProjectModelPreference(db, projectId);
    if (!current) throw new Error('PROJECT_NOT_FOUND');
    if (current.revision !== input.revision) { db.exec('ROLLBACK'); return null; }
    if (current.route?.providerId === input.route?.providerId && current.route?.model === input.route?.model) {
      db.exec('COMMIT'); return current;
    }
    if (current.revision >= 2_147_483_647) throw new Error('PROJECT_MODEL_PREFERENCE_REVISION_EXHAUSTED');
    const next: ProjectModelPreference = { route: input.route, revision: current.revision + 1, updatedAt: new Date().toISOString() };
    db.prepare(`INSERT INTO project_model_preferences(project_id,provider_id,model_id,revision,updated_at) VALUES(?,?,?,?,?)
      ON CONFLICT(project_id) DO UPDATE SET provider_id=excluded.provider_id,model_id=excluded.model_id,
        revision=excluded.revision,updated_at=excluded.updated_at`)
      .run(projectId, next.route?.providerId ?? null, next.route?.model ?? null, next.revision, next.updatedAt);
    db.exec('COMMIT');
    return next;
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
