import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';
import type { Store } from './storage.js';
import { redactSecrets } from './secret-redaction.js';
import { getProjectModelPreference } from './project-model-preferences.js';
import { getProjectPermissions } from './project-permissions.js';
import { getProjectExecutionSettings } from './project-execution-settings.js';
import { getProjectRepositoryBinding } from './project-repository-binding.js';
import { listProjectAttachments, projectAttachmentMetadataSchema } from './project-attachment-list.js';
import { projectImageAssetSchema } from './project-image-asset-contracts.js';

export const WORKSPACE_EXPORT_SECTIONS = ['instructions', 'conversations', 'artifacts', 'personalAgents', 'personalAgentMemory', 'tasks', 'memories', 'knowledge', 'settings', 'history', 'attachments', 'imageAssets'] as const;
export type WorkspaceExportSection = typeof WORKSPACE_EXPORT_SECTIONS[number];
export const workspaceExportRequestSchema = Type.Object({
  sections: Type.Array(Type.Union(WORKSPACE_EXPORT_SECTIONS.map(section => Type.Literal(section))), { minItems: 1, maxItems: WORKSPACE_EXPORT_SECTIONS.length, uniqueItems: true })
}, { additionalProperties: false });
export type WorkspaceExportRequest = Static<typeof workspaceExportRequestSchema>;
const strict = { additionalProperties: false };
const timestamp = Type.String();
const nullableTimestamp = Type.Union([timestamp, Type.Null()]);
const sectionFlags = Type.Object({ instructions: Type.Optional(Type.Boolean()), conversations: Type.Optional(Type.Boolean()),
  artifacts: Type.Optional(Type.Boolean()), personalAgents: Type.Optional(Type.Boolean()), personalAgentMemory: Type.Optional(Type.Boolean()), tasks: Type.Optional(Type.Boolean()),
  memories: Type.Optional(Type.Boolean()), knowledge: Type.Optional(Type.Boolean()), settings: Type.Optional(Type.Boolean()), history: Type.Optional(Type.Boolean()),
  attachments: Type.Optional(Type.Boolean()), imageAssets: Type.Optional(Type.Boolean()) }, strict);
export const workspaceExportResponseSchema = Type.Object({
  schemaVersion: Type.Literal(1), kind: Type.Literal('echa-project-workspace-metadata'), exportedAt: timestamp,
  project: Type.Object({ id: Type.String(), name: Type.String(), createdAt: timestamp }, strict),
  sections: workspaceExportRequestSchema.properties.sections, truncated: sectionFlags,
  instructions: Type.Optional(Type.Object({ configured: Type.Boolean(), revision: Type.Integer({ minimum: 0 }), updatedAt: nullableTimestamp }, strict)),
  conversations: Type.Optional(Type.Array(Type.Object({ id: Type.String(), title: Type.String(), mode: Type.String(), createdAt: timestamp,
    archivedAt: nullableTimestamp, messageCount: Type.Integer({ minimum: 0 }), lastMessageAt: nullableTimestamp }, strict), { maxItems: 500 })),
  artifacts: Type.Optional(Type.Array(Type.Object({ id: Type.String(), conversationId: Type.Union([Type.String(), Type.Null()]), name: Type.String(), format: Type.String(),
    mediaType: Type.String(), byteLength: Type.Integer({ minimum: 0 }), sha256: Type.String(), version: Type.Integer({ minimum: 1 }),
    createdAt: timestamp, updatedAt: timestamp }, strict), { maxItems: 500 })),
  personalAgents: Type.Optional(Type.Array(Type.Object({ id: Type.String(), name: Type.String(), hasGoal: Type.Boolean(),
    hasPersonality: Type.Boolean(), hasInstructions: Type.Boolean(), privacy: Type.String(), state: Type.String(),
    createdAt: timestamp, updatedAt: timestamp }, strict), { maxItems: 500 })),
  personalAgentMemory: Type.Optional(Type.Array(Type.Object({ id: Type.String(), agentId: Type.String(), cloudAllowed: Type.Boolean(), createdAt: timestamp }, strict), { maxItems: 500 })),
  tasks: Type.Optional(Type.Array(Type.Object({ id: Type.String(), state: Type.String(), revision: Type.Integer({ minimum: 0 }), createdAt: timestamp, updatedAt: timestamp }, strict), { maxItems: 500 })),
  memories: Type.Optional(Type.Array(Type.Object({ id: Type.String(), memoryType: Type.String(), revision: Type.Integer({ minimum: 1 }), createdAt: timestamp, updatedAt: timestamp }, strict), { maxItems: 500 })),
  knowledge: Type.Optional(Type.Array(Type.Object({ sourceId: Type.String(), path: Type.String(), sha256: Type.String(), bytes: Type.Integer({ minimum: 0 }), modifiedAt: timestamp, indexedAt: timestamp }, strict), { maxItems: 500 })),
  settings: Type.Optional(Type.Object({ privacy: Type.String(), privacyRevision: Type.Integer({ minimum: 0 }),
    model: Type.Union([Type.Null(), Type.Object({ providerId: Type.String(), model: Type.String() }, strict)]), modelRevision: Type.Integer({ minimum: 0 }),
    workspaceWrites: Type.String(), terminal: Type.String(), permissionsRevision: Type.Integer({ minimum: 0 }),
    maxSteps: Type.Integer({ minimum: 1, maximum: 12 }), executionRevision: Type.Integer({ minimum: 0 }),
    repository: Type.Object({ configured: Type.Boolean(), name: Type.Union([Type.String(), Type.Null()]),
      revision: Type.Integer({ minimum: 0 }) }, strict) }, strict)),
  history: Type.Optional(Type.Array(Type.Object({ sequence: Type.Integer({ minimum: 1 }), type: Type.String(), createdAt: timestamp }, strict), { maxItems: 500 })),
  attachments: Type.Optional(Type.Array(projectAttachmentMetadataSchema, { maxItems: 500 })),
  imageAssets: Type.Optional(Type.Array(projectImageAssetSchema, { maxItems: 100 }))
}, strict);
const ROW_LIMIT = 500;
const BYTE_LIMIT = 1024 * 1024;

/** Explicitly scoped metadata snapshot. Message bodies, artifact contents and credentials are never selected. */
export function exportProjectWorkspace(store: Pick<Store, 'db' | 'getProject' | 'getProjectInstructions' | 'getProjectPrivacyPolicy'>, projectId: string,
  request: unknown, knownSecrets: readonly string[] = []) {
  if (!Value.Check(workspaceExportRequestSchema, request)) throw new Error('INVALID_WORKSPACE_EXPORT_SCOPE');
  if (knownSecrets.length > 128 || knownSecrets.some(secret => typeof secret !== 'string' || secret.length < 8 || secret.length > 4096)) {
    throw new Error('INVALID_WORKSPACE_EXPORT_CONFIGURATION');
  }
  const safe = (value: string) => {
    let result = redactSecrets(value);
    for (const secret of knownSecrets) result = result.split(secret).join('[REDACTED]');
    return result;
  };
  store.db.exec('BEGIN');
  try {
    const project = store.getProject(projectId);
    if (!project) { store.db.exec('ROLLBACK'); return undefined; }
    const sections = [...request.sections];
    const result = { schemaVersion: 1 as const, kind: 'echa-project-workspace-metadata' as const,
      exportedAt: new Date().toISOString(), project: { ...project, name: safe(project.name) }, sections,
      truncated: {} as Partial<Record<WorkspaceExportSection, boolean>>,
      instructions: undefined as { configured: boolean; revision: number; updatedAt: string | null } | undefined,
      conversations: undefined as Array<Record<string, unknown>> | undefined,
      artifacts: undefined as Array<Record<string, unknown>> | undefined,
      personalAgents: undefined as Array<Record<string, unknown>> | undefined,
      personalAgentMemory: undefined as Array<Record<string, unknown>> | undefined,
      tasks: undefined as Array<Record<string, unknown>> | undefined, memories: undefined as Array<Record<string, unknown>> | undefined,
      knowledge: undefined as Array<Record<string, unknown>> | undefined, history: undefined as Array<Record<string, unknown>> | undefined,
      attachments: undefined as ReturnType<typeof listProjectAttachments>['attachments'] | undefined,
      imageAssets: undefined as Array<Record<string, unknown>> | undefined,
      settings: undefined as Record<string, unknown> | undefined };
    const read = (section: WorkspaceExportSection, sql: string, textFields: string[]) => {
      const rows = store.db.prepare(sql).all(projectId, ROW_LIMIT + 1) as Array<Record<string, unknown>>;
      result.truncated[section] = rows.length > ROW_LIMIT;
      return rows.slice(0, ROW_LIMIT).map(row => {
        const copy = { ...row };
        for (const field of textFields) if (typeof copy[field] === 'string') copy[field] = safe(copy[field]);
        return copy;
      });
    };
    for (const section of sections) {
      if (section === 'instructions') {
        const instructions = store.getProjectInstructions(projectId);
        if (instructions) result.instructions = { configured: Boolean(instructions.instructions.trim()), revision: instructions.revision, updatedAt: instructions.updatedAt };
        result.truncated.instructions = false;
      } else if (section === 'conversations') {
        result.conversations = read(section, `SELECT c.id,c.title,c.mode,c.created_at AS createdAt,c.archived_at AS archivedAt,
          (SELECT COUNT(*) FROM messages m WHERE m.conversation_id=c.id) AS messageCount,
          (SELECT MAX(m.created_at) FROM messages m WHERE m.conversation_id=c.id) AS lastMessageAt
          FROM conversations c WHERE c.project_id=? AND c.is_temporary=0 AND c.deleted_at IS NULL
          ORDER BY c.created_at DESC,c.id DESC LIMIT ?`, ['title']);
      } else if (section === 'artifacts') {
        result.artifacts = read(section, `SELECT a.id,a.conversation_id AS conversationId,a.name,a.format,a.media_type AS mediaType,
          a.byte_length AS byteLength,a.sha256,a.current_version AS version,a.created_at AS createdAt,a.updated_at AS updatedAt
          FROM project_artifacts a LEFT JOIN conversations c ON c.id=a.conversation_id AND c.project_id=a.project_id
          WHERE a.project_id=? AND (a.conversation_id IS NULL OR (c.is_temporary=0 AND c.deleted_at IS NULL))
          ORDER BY a.updated_at DESC,a.id DESC LIMIT ?`, ['name']);
      } else if (section === 'imageAssets') {
        const images = read(section, `SELECT id,project_id AS projectId,title,width,height,length(bytes) AS byteLength,sha256,created_at AS createdAt
          FROM project_image_assets WHERE project_id=? ORDER BY created_at DESC,id DESC LIMIT ?`, ['title']);
        result.imageAssets = images.slice(0, 100);
        result.truncated.imageAssets = images.length > 100;
      } else if (section === 'tasks') {
        result.tasks = read(section, `SELECT t.id,t.state,t.revision,t.created_at AS createdAt,t.updated_at AS updatedAt FROM tasks t
          WHERE t.project_id=? AND NOT EXISTS(SELECT 1 FROM conversation_tasks ct JOIN conversations c ON c.id=ct.conversation_id
            WHERE ct.task_id=t.id AND (c.is_temporary=1 OR c.deleted_at IS NOT NULL OR
              (c.expires_at IS NOT NULL AND c.expires_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now'))))
          ORDER BY t.updated_at DESC,t.id DESC LIMIT ?`, []);
      } else if (section === 'memories') {
        result.memories = read(section, `SELECT id,memory_type AS memoryType,revision,created_at AS createdAt,updated_at AS updatedAt
          FROM memories WHERE project_id=? AND superseded_by IS NULL AND (expires_at IS NULL OR expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
          AND NOT EXISTS(SELECT 1 FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE m.id=memories.source_message_id
            AND (c.is_temporary=1 OR c.deleted_at IS NOT NULL OR (c.expires_at IS NOT NULL AND c.expires_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now'))))
          ORDER BY updated_at DESC,id DESC LIMIT ?`, []);
      } else if (section === 'knowledge') {
        result.knowledge = read(section, `SELECT CAST(id AS TEXT) AS sourceId,relative_path AS path,sha256,byte_length AS bytes,
          modified_at AS modifiedAt,indexed_at AS indexedAt FROM knowledge_documents WHERE project_id=? ORDER BY indexed_at DESC,id DESC LIMIT ?`, ['path']);
      } else if (section === 'attachments') {
        const attachments: ReturnType<typeof listProjectAttachments>['attachments'] = [];
        let cursor: string | null = null;
        do {
          const page = listProjectAttachments(store.db, projectId, 100, cursor ?? undefined, knownSecrets);
          attachments.push(...page.attachments); cursor = page.nextCursor;
        } while (cursor && attachments.length < ROW_LIMIT);
        result.attachments = attachments;
        result.truncated.attachments = Boolean(cursor);
      } else if (section === 'history') {
        result.history = read(section, `SELECT sequence,type,created_at AS createdAt FROM events WHERE scope_id=? ORDER BY sequence DESC LIMIT ?`, ['type']);
      } else if (section === 'settings') {
        const privacy = store.getProjectPrivacyPolicy(projectId), model = getProjectModelPreference(store.db, projectId),
          permissions = getProjectPermissions(store.db, projectId), execution = getProjectExecutionSettings(store.db, projectId),
          repository = getProjectRepositoryBinding(store.db, projectId);
        if (!privacy || !model || !permissions || !execution) throw new Error('PROJECT_NOT_FOUND');
        result.settings = { privacy: privacy.privacy, privacyRevision: privacy.revision,
          model: model.route ? { providerId: safe(model.route.providerId), model: safe(model.route.model) } : null, modelRevision: model.revision,
          workspaceWrites: permissions.workspaceWrites, terminal: permissions.terminal, permissionsRevision: permissions.revision,
          maxSteps: execution.maxSteps, executionRevision: execution.revision,
          repository: { configured: repository.configured, name: repository.name ? safe(repository.name) : null, revision: repository.revision } };
        result.truncated.settings = false;
      } else if (section === 'personalAgentMemory') {
        result.personalAgentMemory = read(section, `SELECT id,agent_id AS agentId,cloud_allowed AS cloudAllowed,created_at AS createdAt
          FROM personal_agent_memory WHERE project_id=? ORDER BY created_at DESC,id DESC LIMIT ?`, [])
          .map(row => ({ ...row, cloudAllowed: Boolean(row.cloudAllowed) }));
      } else if (section === 'personalAgents') {
        result.personalAgents = read(section, `SELECT id,name,CASE WHEN length(trim(goal))>0 THEN 1 ELSE 0 END AS hasGoal,
          CASE WHEN length(trim(personality))>0 THEN 1 ELSE 0 END AS hasPersonality,
          CASE WHEN length(trim(instructions))>0 THEN 1 ELSE 0 END AS hasInstructions,privacy,state,
          created_at AS createdAt,updated_at AS updatedAt FROM personal_agents WHERE project_id=?
          ORDER BY updated_at DESC,id DESC LIMIT ?`, ['name']).map(row => ({ ...row, hasGoal: Boolean(row.hasGoal),
            hasPersonality: Boolean(row.hasPersonality), hasInstructions: Boolean(row.hasInstructions) }));
      }
    }
    if (Buffer.byteLength(JSON.stringify(result), 'utf8') > BYTE_LIMIT) throw new Error('WORKSPACE_EXPORT_TOO_LARGE');
    store.db.exec('COMMIT');
    return result;
  } catch (error) { store.db.exec('ROLLBACK'); throw error; }
}
