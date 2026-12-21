import { Type } from 'typebox';
import { projectImageAssetSchema } from './project-image-asset-contracts.js';
import { diagnosticOperations } from './local-diagnostics.js';
import { projectModelPreferenceSchema } from './project-model-preferences.js';
import { projectPermissionsUpdateSchema } from './project-permissions.js';
import { projectExecutionSettingsUpdateSchema } from './project-execution-settings.js';
import { projectAttachmentMetadataSchema } from './project-attachment-list.js';
import { projectRepositoryBindingResponseSchema } from './project-repository-binding.js';
import { automationExportRowSchemas } from './project-automation-export.js';
import { conversationProvenanceSchemas } from './project-conversation-provenance-export.js';
import { durableResearchReportSchema } from './research-api-contracts.js';

const text = Type.String();
const nullableText = Type.Union([text, Type.Null()]);
const revision = Type.Integer({ minimum: 0, maximum: 2_147_483_647 });
const count = Type.Integer({ minimum: 0, maximum: 1_000_000_000 });
const object = { additionalProperties: false };
export const projectPrivacyUpdateSchema = Type.Object({
  privacy: Type.Union([Type.Literal('local-only'), Type.Literal('cloud-assisted')]), revision
}, object);
export const projectPrivacyPolicySchema = Type.Object({
  privacy: Type.Union([Type.Literal('local-only'), Type.Literal('cloud-assisted')]), revision, updatedAt: nullableText
}, object);
export const diagnosticSettingSchema = Type.Object({ enabled: Type.Boolean() }, object);
const otlpHex = (length: number) => Type.String({ pattern: `^[0-9a-f]{${length}}$` });
const otlpValue = Type.Union([Type.Object({ stringValue: text }, object),
  Type.Object({ intValue: Type.String({ pattern: '^[0-9]+$' }) }, object)]);
const otlpAttributes = Type.Array(Type.Object({ key: text, value: otlpValue }, object), { maxItems: 4 });
const otlpTime = Type.String({ pattern: '^[0-9]+$' });
export const diagnosticOtlpSchema = Type.Object({ resourceSpans: Type.Array(Type.Object({
  resource: Type.Object({ attributes: otlpAttributes }, object),
  scopeSpans: Type.Array(Type.Object({ scope: Type.Object({ name: text, version: text }, object),
    spans: Type.Array(Type.Object({ traceId: otlpHex(32), spanId: otlpHex(16), parentSpanId: Type.Optional(otlpHex(16)),
      name: Type.Union(diagnosticOperations.map(value => Type.Literal(value))), kind: Type.Literal(1),
      startTimeUnixNano: otlpTime, endTimeUnixNano: otlpTime, attributes: otlpAttributes,
      status: Type.Object({ code: Type.Union([Type.Literal(0), Type.Literal(1), Type.Literal(2)]) }, object) }, object),
    { maxItems: 4096 }) }, object), { maxItems: 1 }) }, object), { maxItems: 1 }) }, object);
export { projectMemorySchema } from './project-memory-contract.js';
const diagnosticEvent = Type.Object({
  timestamp: text, traceId: text, operation: Type.Union(diagnosticOperations.map(value => Type.Literal(value))),
  outcome: Type.Union(['ok', 'failed', 'cancelled', 'timeout', 'blocked'].map(value => Type.Literal(value))),
  durationMs: Type.Integer({ minimum: 0, maximum: 86_400_000 }),
  spanId: Type.Optional(Type.String({ pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' })),
  parentSpanId: Type.Optional(Type.String({ pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' })),
  startedAt: Type.Optional(Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$' })),
  inputTokens: Type.Optional(count), outputTokens: Type.Optional(count)
}, object);
const diagnosticStatistics = Type.Object({
  operation: Type.Union(diagnosticOperations.map(value => Type.Literal(value))), count,
  outcomes: Type.Object({ ok: count, failed: count, cancelled: count, timeout: count, blocked: count }, object),
  latencyMs: Type.Object({ p50: Type.Integer({ minimum: 0, maximum: 86_400_000 }),
    p95: Type.Integer({ minimum: 0, maximum: 86_400_000 }) }, object)
}, object);
const resourceNumber = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const diagnosticProcessResources = Type.Object({
  elapsedMs: resourceNumber, cpuUserMs: resourceNumber, cpuSystemMs: resourceNumber,
  rssBytes: resourceNumber, heapUsedBytes: resourceNumber, externalBytes: resourceNumber,
  eventLoopUtilization: Type.Number({ minimum: 0, maximum: 1 })
}, object);
export const diagnosticSnapshotSchema = Type.Object({
  schemaVersion: Type.Literal(1), enabled: Type.Boolean(), capacity: Type.Integer({ minimum: 1, maximum: 4096 }),
  dropped: Type.Integer({ minimum: 0 }), events: Type.Array(diagnosticEvent, { maxItems: 4096 }),
  statistics: Type.Array(diagnosticStatistics, { maxItems: diagnosticOperations.length }),
  processResources: Type.Optional(diagnosticProcessResources)
}, object);
export const diagnosticTraceIdSchema = Type.String({ pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' });
export const diagnosticTraceSchema = Type.Object({
  schemaVersion: Type.Literal(1), traceId: diagnosticTraceIdSchema, possiblyIncomplete: Type.Boolean(),
  events: Type.Array(diagnosticEvent, { minItems: 1, maxItems: 4096 }),
  statistics: Type.Array(diagnosticStatistics, { maxItems: diagnosticOperations.length })
}, object);
export const diagnosticTaskSchema = Type.Object({
  schemaVersion: Type.Literal(1), taskReference: Type.String({ pattern: '^[0-9a-f]{64}$' }), possiblyIncomplete: Type.Boolean(),
  events: Type.Array(diagnosticEvent, { minItems: 1, maxItems: 4096 }),
  statistics: Type.Array(diagnosticStatistics, { maxItems: diagnosticOperations.length })
}, object);
const rows = <T extends import('typebox').TSchema>(schema: T) => Type.Array(schema, { maxItems: 10_000 });
export const projectExportSchema = Type.Object({
  schemaVersion: Type.Literal(1), exportedAt: text, project: Type.Object({ id: text, name: text, createdAt: text }, object),
  privacy: projectPrivacyPolicySchema,
  instructions: Type.Object({ instructions: text, revision, updatedAt: nullableText }, object),
  conversations: rows(Type.Object({ id: text, title: text, createdAt: text, archivedAt: nullableText, mode: text }, object)),
  messages: rows(Type.Object({ id: text, conversationId: text, role: text, content: text, createdAt: text }, object)),
  memories: rows(Type.Object({ id: text, content: text, memoryType: text, confidence: Type.Number(), sourceMessageId: nullableText,
    expiresAt: nullableText, createdAt: text, updatedAt: text, revision, correctedAt: nullableText }, object)),
  tasks: rows(Type.Object({ id: text, objective: text, state: text, revision, createdAt: text, updatedAt: text }, object)),
  artifacts: rows(Type.Object({ id: text, name: text, format: text, mediaType: text, byteLength: count,
    sha256: text, version: revision, content: text, createdAt: text, updatedAt: text }, object)),
  imageAssets: Type.Array(Type.Object({ ...projectImageAssetSchema.properties, mediaType: Type.Literal('image/png'),
    dataBase64: Type.String() }, object), { maxItems: 100 }),
  artifactVersions: rows(Type.Object({ artifactId: text, version: revision, baseVersion: revision, baseSha256: text,
    byteLength: count, sha256: text, content: text, createdAt: text }, object)),
  personalAgentSchedules: rows(automationExportRowSchemas.personalAgentSchedules),
  personalAgentTriggers: rows(automationExportRowSchemas.personalAgentTriggers),
  personalAgentOccurrences: rows(automationExportRowSchemas.personalAgentOccurrences),
  personalAgentTriggerFires: rows(automationExportRowSchemas.personalAgentTriggerFires),
  conversationLinks: rows(conversationProvenanceSchemas.conversationLinks),
  messageCitations: rows(conversationProvenanceSchemas.messageCitations),
  messageFeedback: rows(conversationProvenanceSchemas.messageFeedback),
  messageAttachmentLinks: rows(conversationProvenanceSchemas.messageAttachmentLinks),
  knowledgeSources: rows(Type.Object({ sourceId: text, sha256: text, byteLength: count, modifiedAt: text, indexedAt: text }, object)),
  researchReports: Type.Array(durableResearchReportSchema, { maxItems: 100 }),
  personalAgents: rows(Type.Object({ id: text, name: text, goal: text, personality: text, instructions: text, privacy: text,
    state: text, createdAt: text, updatedAt: text }, object)),
  personalAgentMemory: rows(Type.Object({ id: text, agentId: text, content: text, cloudAllowed: Type.Boolean(), createdAt: text }, object)),
  taskLinks: rows(Type.Object({ taskId: text, conversationId: text, messageId: text, createdAt: text }, object)),
  agentTaskLinks: rows(Type.Object({ agentId: text, taskId: text, createdAt: text }, object)),
  attachments: rows(projectAttachmentMetadataSchema),
  history: rows(Type.Object({ sequence: Type.Integer({ minimum: 1 }), type: text, createdAt: text }, object)),
  settings: Type.Object({ model: projectModelPreferenceSchema,
    permissions: Type.Object({ ...projectPermissionsUpdateSchema.properties, updatedAt: nullableText }, object),
    execution: Type.Object({ ...projectExecutionSettingsUpdateSchema.properties, updatedAt: nullableText }, object),
    repository: projectRepositoryBindingResponseSchema }, object)
}, object);
