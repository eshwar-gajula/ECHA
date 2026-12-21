import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Type } from 'typebox';
import type { ProjectArtifactListItem } from './artifacts.js';
import { projectArtifactMetadataSchema } from './artifacts.js';
import { visibleArtifactSource } from './artifact-source-lifecycle.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const digest = (project: string, query: string) => createHash('sha256').update(JSON.stringify([project, query])).digest('hex');
export const artifactSearchResponseSchema = Type.Object({ artifacts: Type.Array(projectArtifactMetadataSchema, { maxItems: 50 }),
  nextCursor: Type.Union([Type.String({ maxLength: 256 }), Type.Null()]) }, { additionalProperties: false });
const error = { description: 'Request failed', content: { 'application/json': { schema: Type.Object({ error: Type.String() }, { additionalProperties: false }) } } };
export const artifactSearchOpenApiPaths = {
  '/v1/projects/{projectId}/artifacts/search': { parameters: [{ name: 'projectId', in: 'path', required: true, schema: Type.String() }],
    get: { operationId: 'searchProjectArtifacts', description: 'Search current artifact names and content in a project. Cursor is bound to the query and project.',
      parameters: [{ name: 'q', in: 'query', required: false, schema: Type.String({ maxLength: 120 }) },
        { name: 'cursor', in: 'query', required: false, schema: Type.String({ maxLength: 256 }) }],
      responses: { 200: { description: 'Bounded artifact page', content: { 'application/json': { schema: artifactSearchResponseSchema } } },
        400: error, 401: error, 404: error, 500: error } } }
};

/** Keyset pagination over the current project. Search is literal and case-insensitive for ASCII. */
export function searchArtifactLibrary(db: DatabaseSync, projectId: string, query: string, cursor?: string) {
  if (!uuid.test(projectId) || query.length > 120 || /[\u0000-\u001f\u007f]/u.test(query)) throw new Error('INVALID_ARTIFACT_SEARCH');
  let after: [string, string] | undefined;
  if (cursor !== undefined) {
    try {
      if (!/^[A-Za-z0-9_-]{1,256}$/u.test(cursor)) throw new Error();
      const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
      if (!Array.isArray(parsed) || parsed.length !== 3 || typeof parsed[0] !== 'string' || parsed[0].length > 40 ||
          !Number.isFinite(Date.parse(parsed[0])) || typeof parsed[1] !== 'string' || !uuid.test(parsed[1]) || parsed[2] !== digest(projectId, query)) throw new Error();
      after = [parsed[0], parsed[1]];
    } catch { throw new Error('INVALID_ARTIFACT_SEARCH'); }
  }
  const rows = db.prepare(`SELECT id,project_id AS projectId,conversation_id AS conversationId,source_message_id AS sourceMessageId,
    name,format,media_type AS mediaType,byte_length AS byteLength,sha256,current_version AS version,created_at AS createdAt,
    updated_at AS updatedAt FROM project_artifacts WHERE project_id=? AND ${visibleArtifactSource('project_artifacts')}
    AND (?='' OR instr(lower(name),lower(?))>0 OR instr(lower(CAST(content AS TEXT)),lower(?))>0)
    AND (? IS NULL OR updated_at < ? OR (updated_at = ? AND id < ?)) ORDER BY updated_at DESC,id DESC LIMIT 51`)
    .all(projectId, query, query, query, after?.[0] ?? null, after?.[0] ?? null, after?.[0] ?? null, after?.[1] ?? null) as ProjectArtifactListItem[];
  const artifacts = rows.slice(0, 50), last = artifacts.at(-1);
  const nextCursor = rows.length > 50 && last ? Buffer.from(JSON.stringify([last.updatedAt, last.id, digest(projectId, query)])).toString('base64url') : null;
  return { artifacts, nextCursor };
}
