import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Type, type Static } from 'typebox';
import { containsLikelySecretContent } from './workspace-policy.js';

export const PERSONAL_AGENT_MEMORY_MIGRATION = `
  CREATE TABLE IF NOT EXISTS personal_agent_memory (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, agent_id TEXT NOT NULL,
    content TEXT NOT NULL CHECK(length(content) BETWEEN 1 AND 2000),
    cloud_allowed INTEGER NOT NULL CHECK(cloud_allowed IN (0,1)), created_at TEXT NOT NULL,
    FOREIGN KEY(project_id,agent_id) REFERENCES personal_agents(project_id,id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS personal_agent_memory_scope ON personal_agent_memory(project_id,agent_id,created_at DESC,id DESC);
  PRAGMA user_version=90;`;

export const personalAgentMemoryInput = Type.Object({ content: Type.String({ minLength: 1, maxLength: 2000, pattern: '\\S' }),
  cloudAllowed: Type.Boolean() }, { additionalProperties: false });
export type PersonalAgentMemoryInput = Static<typeof personalAgentMemoryInput>;
export type PersonalAgentMemory = PersonalAgentMemoryInput & { id: string; projectId: string; agentId: string; createdAt: string };
const memoryResponse = Type.Object({ id: Type.String(), projectId: Type.String(), agentId: Type.String(),
  content: Type.String({ minLength: 1, maxLength: 2000 }), cloudAllowed: Type.Boolean(), createdAt: Type.String() }, { additionalProperties: false });
const json = (description: string, schema: object) => ({ description, content: { 'application/json': { schema } } });
const parameters = (names: string[]) => names.map(name => ({ name, in: 'path', required: true, schema: Type.String() }));
const memoryBase = '/v1/projects/{projectId}/personal-agents/{agentId}/memory';
export const personalAgentMemoryOpenApiPaths = {
  [memoryBase]: { parameters: parameters(['projectId', 'agentId']),
    get: { operationId: 'listPersonalAgentMemory', responses: { 200: json('Agent-scoped notes', Type.Object({ memories: Type.Array(memoryResponse, { maxItems: 100 }) })), 404: { description: 'Agent not found' } } },
    post: { operationId: 'createPersonalAgentMemory', requestBody: { required: true, content: { 'application/json': { schema: personalAgentMemoryInput } } },
      responses: { 201: json('Saved note', Type.Object({ memory: memoryResponse })), 400: { description: 'Invalid note or unsafe cloud content' }, 404: { description: 'Agent not found' }, 409: { description: 'Note limit reached' } } } },
  [memoryBase + '/{memoryId}']: { parameters: parameters(['projectId', 'agentId', 'memoryId']),
    delete: { operationId: 'deletePersonalAgentMemory', responses: { 200: json('Deleted note', Type.Object({ deleted: Type.Literal(true) })), 404: { description: 'Note not found' } } } }
};

export function listPersonalAgentMemory(db: DatabaseSync, projectId: string, agentId: string): PersonalAgentMemory[] | undefined {
  if (!db.prepare('SELECT 1 FROM personal_agents WHERE project_id=? AND id=?').get(projectId, agentId)) return undefined;
  return (db.prepare(`SELECT id,project_id AS projectId,agent_id AS agentId,content,cloud_allowed AS cloudAllowed,created_at AS createdAt
    FROM personal_agent_memory WHERE project_id=? AND agent_id=? ORDER BY created_at DESC,id DESC LIMIT 100`)
    .all(projectId, agentId) as Array<Omit<PersonalAgentMemory, 'cloudAllowed'> & { cloudAllowed: number }>)
    .map(row => ({ ...row, cloudAllowed: row.cloudAllowed === 1 }));
}

export function addPersonalAgentMemory(db: DatabaseSync, projectId: string, agentId: string, input: PersonalAgentMemoryInput): PersonalAgentMemory | undefined {
  if (!db.prepare('SELECT 1 FROM personal_agents WHERE project_id=? AND id=?').get(projectId, agentId)) return undefined;
  const memory = { id: randomUUID(), projectId, agentId, content: input.content.trim(), cloudAllowed: input.cloudAllowed, createdAt: new Date().toISOString() };
  if (!memory.content) throw new Error('INVALID_PERSONAL_AGENT_MEMORY');
  if (memory.cloudAllowed && containsLikelySecretContent(memory.content)) throw new Error('PERSONAL_AGENT_MEMORY_PRIVATE_CONTENT');
  const inserted = db.prepare(`INSERT INTO personal_agent_memory(id,project_id,agent_id,content,cloud_allowed,created_at)
    SELECT ?,?,?,?,?,? WHERE (SELECT count(*) FROM personal_agent_memory WHERE project_id=? AND agent_id=?)<100`)
    .run(memory.id, projectId, agentId, memory.content, memory.cloudAllowed ? 1 : 0, memory.createdAt, projectId, agentId);
  if (inserted.changes !== 1) throw new Error('PERSONAL_AGENT_MEMORY_LIMIT');
  return memory;
}

export function deletePersonalAgentMemory(db: DatabaseSync, projectId: string, agentId: string, id: string): boolean {
  return db.prepare('DELETE FROM personal_agent_memory WHERE project_id=? AND agent_id=? AND id=?').run(projectId, agentId, id).changes === 1;
}

/** No conversation-derived memory is included. Cloud use requires explicit per-note consent. */
export function personalAgentMemoryContext(db: DatabaseSync, projectId: string, taskId: string, privacy: 'local-only' | 'cloud-assisted'): string[] {
  return (db.prepare(`SELECT m.content FROM personal_agent_memory m
    JOIN personal_agent_tasks t ON t.project_id=m.project_id AND t.agent_id=m.agent_id
    JOIN personal_agents a ON a.project_id=t.project_id AND a.id=t.agent_id
    WHERE t.project_id=? AND t.task_id=? AND a.state='active' AND (?=0 OR m.cloud_allowed=1)
      AND (?=0 OR a.privacy='cloud-assisted') ORDER BY m.created_at DESC,m.id DESC LIMIT 8`)
    .all(projectId, taskId, privacy === 'cloud-assisted' ? 1 : 0, privacy === 'cloud-assisted' ? 1 : 0) as Array<{ content: string }>).
    filter(row => privacy === 'local-only' || !containsLikelySecretContent(row.content)).map(row => row.content);
}
