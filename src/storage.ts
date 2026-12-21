import { mkdirSync } from 'node:fs';
import { ProjectImageAssets, PROJECT_IMAGE_ASSET_MIGRATION } from './project-image-assets.js';
import type { FollowUpEligibility } from './task-follow-up-contracts.js';
import { terminalOutcome, type CommandResult } from './terminal.js';
import { serializeSafeTelemetry } from './telemetry-secret-guard.js';
import { ProjectEventNotifier } from './project-event-notifier.js';
import { dirname, isAbsolute, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { DATABASE_SCHEMA_VERSION } from './schema-version.js';
import { isForgottenMemoryCandidate, memoryEventSequence, migrateMemoryForgetting, rememberForgottenFamily } from './memory-forgetting.js';
import { migrateAuthoredArtifacts } from './authored-artifact-migration.js';
import { detachPurgedArtifactSources, scrubArtifactSourceEvents, visibleArtifactSource } from './artifact-source-lifecycle.js';
import { authoredArtifactMarkdown } from './authored-artifact-content.js';
import type { ModelProvenance } from './model-provenance.js';
import { projectRepositoryBindingMigration } from './project-repository-binding.js';
import { UNBOUND_ATTACHMENT_RETENTION_MS } from './attachment-retention.js';
import { getProjectModelPreference } from './project-model-preferences.js';
import { getProjectPermissions } from './project-permissions.js';
import { getProjectExecutionSettings } from './project-execution-settings.js';
import { getProjectRepositoryBinding } from './project-repository-binding.js';
import { redactSecrets } from './secret-redaction.js';
import { readAutomationExportRows, type AutomationExportSection } from './project-automation-export.js';
import { readConversationProvenanceRows, type ConversationProvenanceSection } from './project-conversation-provenance-export.js';
import { RESEARCH_PUBLICATION_MIGRATION } from './research-publication-migration.js';
import { RESEARCH_REPORT_MIGRATION } from './research-report-migration.js';
import { migrateResearchReportIdempotency } from './research-report-idempotency-migration.js';
import { migrateRemoteCompletions } from './remote-completion-migration.js';
import { KNOWLEDGE_REFRESH_MIGRATION } from './knowledge-refresh-migration.js';
import { MEMORY_RETRIEVAL_MIGRATION } from './memory-retrieval-migration.js';
import { PERSONAL_AGENT_MEMORY_MIGRATION } from './personal-agent-memory.js';
import { memoryFtsExpression, rankMemoryCandidates } from './memory-retrieval.js';
import { migrateRemoteCancellations } from './remote-cancellation-migration.js';
import { migrateRemoteClaims } from './remote-claim-migration.js';
import { NOTIFICATION_RECEIPT_MIGRATION } from './notification-receipt-migration.js';
import { NOTIFICATION_CLEANUP_MIGRATION } from './notification-cleanup-migration.js';
import { DurableResearchReports } from './durable-research-reports.js';
import { readConversationMessageWindow, readConversationMessagesAfter, type MessageNavigationView } from './conversation-message-window.js';
import type { AgentRunActivity, AgentRunActivityResponse } from './agent-activity.js';
import { MAX_AGENT_ANSWER_LENGTH, MAX_AGENT_QUESTION_LENGTH, MAX_HUMAN_REVIEWED_REPORT_LENGTH, MAX_PROJECT_INSTRUCTIONS_CHARACTERS, MAX_TASK_OBJECTIVE_LENGTH,
  countUnicodeCodePoints, createPersonalAgentSchema,
  personalAgentTaskContextSchema, updatePersonalAgentSchema, workspaceReadClaimsSchema,
  createPersonalAgentEventTriggerSchema, createPersonalAgentScheduleSchema, type CreatePersonalAgentEventTriggerInput,
  type CreatePersonalAgentInput, type CreatePersonalAgentScheduleInput, type PersonalAgentScheduleRecurrence,
  type UpdatePersonalAgentInput, type WorkspaceReadClaim } from './task-contracts.js';
import { countRecurringLocalOccurrences, firstRecurringLocalDateTime, lastRecurringLocalDateTimeThrough,
  nextRecurringLocalDateTime, normalizeScheduleRecurrence, resolveRecurringScheduleOccurrence,
  recurringScheduleCutoffAt, resolveScheduleInstant, type ScheduleRecurrence } from './schedule-time.js';
import { notificationAvailableAt, type QuietHours } from './quiet-hours.js';
import { decodeProjectArtifactContent, encodeProjectArtifactContent, MAX_PROJECT_ARTIFACT_BYTES,
  type ProjectArtifact, type ProjectArtifactListItem, type ProjectArtifactVersionMetadata } from './artifacts.js';
import { verifyArtifactAncestry } from './artifact-ancestry-verification.js';
import { validArtifactVerification } from './artifact-verification-receipt.js';
import { consumeWorkspaceVerificationAttestation, validWorkspaceVerificationAttestation, workspaceAttestationJournalDigest, workspaceClaimsDigest, type WorkspaceVerificationAttestation } from './task-verification-attestation.js';
import { eventCorrelationId } from './event-correlation.js';
import { classifyPlanSteps, planMilestoneEvidence, validateTaskPlan, type PlanMilestone, type PlanMilestoneEvidence, type PlanStepState, type TaskPlan } from './task-plan.js';
import { AGENT_ASSIGNMENT_ROLE_VALUES, agentAssignmentCreateSchema, DEFAULT_AGENT_ASSIGNMENT_BUDGET, MAX_AGENT_ASSIGNMENTS_PER_TASK,
  MAX_AGENT_ASSIGNMENT_ATTEMPTS,
  agentAssignmentClaimSchema, agentAssignmentConflictReviewSchema, detectAgentAssignmentConflicts, taskCompletionReportSchema,
  type AgentAssignmentBudget, type AgentAssignmentClaim, type AgentAssignmentConflict, type AgentAssignmentCreate,
  type AgentAssignmentConflictReview, type AgentAssignmentResult, type AgentAssignmentRole, type TaskCompletionReport } from './agent-assignments.js';
import { MAX_AGENT_SUPERVISOR_CHILDREN, MAX_AGENT_SUPERVISOR_CONCURRENCY, MAX_AGENT_SUPERVISOR_DURATION_MS,
  type AgentSupervisorRun, type AgentSupervisorRunChild, type AgentSupervisorRunState } from './agent-supervisor.js';
import { MAX_AGENT_SUPERVISOR_RECOVERY_BYTES, agentSupervisorRecoveryPacketSchema,
  fingerprintAgentSupervisorRecoveryPacket, type AgentSupervisorRecoveryPacket,
  type AgentSupervisorRecoveryPreview, type AgentSupervisorRecoveryPrepared } from './agent-supervisor-recovery.js';
import { MAX_AGENT_SUPERVISOR_SYNTHESIS_BYTES, agentSupervisorSynthesisPacketSchema, agentSupervisorSynthesisDraftSchema,
  agentSupervisorSynthesisRecordSchema,
  fingerprintAgentSupervisorSynthesisPacket, type AgentSupervisorSynthesisPacket,
  type AgentSupervisorSynthesisPreview, type AgentSupervisorSynthesisPrepared,
  type AgentSupervisorSynthesisDraft, type AgentSupervisorSynthesisRecord,
  validateAgentSupervisorSynthesisDraft } from './agent-supervisor-synthesis.js';
import { Value } from 'typebox/value';
import { comparePluginVersions, hashPluginManifest, isPluginManifest, resolvePluginConfiguration, restoreStoredPluginManifest, type PluginConfiguration, type PluginManifest, type PluginPermission } from './plugins.js';
import type { WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import type { WorkspaceEvidence } from './workspace-evidence.js';
import type { DocumentChunk, DocumentFormat, ParsedDocument } from './documents.js';

function samePlanStepBudget(left: TaskPlan['steps'][number]['budget'], right: TaskPlan['steps'][number]['budget']): boolean {
  return left?.maxModelCalls === right?.maxModelCalls && left?.maxToolCalls === right?.maxToolCalls &&
    left?.timeoutMs === right?.timeoutMs;
}

export type Event = { version: 1; sequence: number; id: string; scopeId: string; correlationId: string; type: string; payload: unknown; createdAt: string };
export type EventHistoryPage = { events: Event[]; hasMore: boolean; nextCursor: number | null };
type EventStorageRow = { sequence: number; id: string; scopeId: string; type: string; payload: string; createdAt: string };
function mapEventStorageRow(row: EventStorageRow): Event {
  const payload: unknown = JSON.parse(row.payload);
  const correlationId = eventCorrelationId(row.type, payload, row.id);
  return { ...row, correlationId, payload, version: 1 };
}
export type TaskReviewMode = 'workspace-evidence' | 'personal-agent-report' | 'specialist-assignment' | 'managed-review';
export type ProjectInboxTaskReview = { id: string; kind: 'task-review'; taskId: string; title: string; state: 'verifying';
  reviewMode: TaskReviewMode; createdAt: string; updatedAt: string };
export type ProjectInboxToolEffectReview = { id: string; kind: 'tool-effect-review'; taskId: string; title: string; effectId: string; toolId: string; state: 'uncertain'; disposition: 'inconclusive' | null; deliveryState: 'pending' | 'dispatching' | 'delivered' | 'uncertain' | null; deliveryAttempts: number; createdAt: string; updatedAt: string };
export type ProjectInboxPatchReview = { id: string; kind: 'patch-review'; taskId: string; title: string; proposalId: string; path: string; originalSha256: string; updatedSha256: string; createdAt: string; expiresAt: string; state: 'pending' | 'approved' | 'applying' | 'rolling-back'; grantExpiresAt: string | null };
export type ProjectInboxVerifiedReport = { id: string; kind: 'verified-report'; taskId: string; title: string; state: 'completed'; evidence: string; createdAt: string; updatedAt: string };
export type ProjectInboxPersonalAgentNotification = { id: string; eventId: string; kind: 'personal-agent-notification'; triggerId: string; agentId: string;
  agentName: string; eventType: PersonalAgentEventTriggerType; sourceTaskId: string; title: string; taskId: string; createdAt: string;
  localReceiptState: 'available' | 'pending' | 'delivered' | 'conflict' | 'cleaned' | 'cleanup-pending' | 'cleanup-conflict' };
export type TaskQuestionState = 'open' | 'answered' | 'dismissed';
export type AgentQuestion = { id: string; projectId: string; taskId: string; runRevision: number; question: string;
  state: TaskQuestionState; revision: number; answer: string | null; idempotencyKey: string | null;
  answerHash: string | null; createdAt: string; updatedAt: string; answeredAt: string | null };
export type ProjectInboxAgentQuestion = { id: string; kind: 'agent-question'; taskId: string; title: string; question: string;
  state: TaskQuestionState; revision: number; createdAt: string; updatedAt: string; answer?: string; answeredAt?: string };
export type ProjectInboxItem = ProjectInboxTaskReview | ProjectInboxToolEffectReview | ProjectInboxPatchReview |
  ProjectInboxVerifiedReport | ProjectInboxPersonalAgentNotification | ProjectInboxAgentQuestion;
export type Project = { id: string; name: string; createdAt: string };
export type ProjectInstructions = { instructions: string; revision: number; updatedAt: string | null };
export type ProjectPrivacyPolicy = { privacy: 'local-only' | 'cloud-assisted'; revision: number; updatedAt: string | null };
export type ArtifactVerification = { id: string; projectId: string; artifactId: string; version: number; checkedAt: string;
  method: 'sha256-metadata-v1'; outcome: 'passed' | 'failed'; expectedSha256: string; actualSha256: string | null;
  expectedBytes: number; actualBytes: number | null; checks: { content: boolean; encoding: boolean; ancestry: boolean; current: boolean } };
export const MAX_PROJECT_EXPORT_BYTES = 16 * 1024 * 1024;
const MAX_PROJECT_EXPORT_ROWS = 10_000;
type ProjectArtifactStorageRow = ProjectArtifactListItem & { contentBytes: Uint8Array };

function mapProjectArtifactRow(row: ProjectArtifactStorageRow): ProjectArtifact {
  const bytes = new Uint8Array(row.contentBytes);
  if (bytes.byteLength !== row.byteLength || createHash('sha256').update(bytes).digest('hex') !== row.sha256) {
    throw new Error('PROJECT_ARTIFACT_CONTENT_CORRUPT');
  }
  const { contentBytes: _contentBytes, ...artifact } = row;
  return { ...artifact, content: decodeProjectArtifactContent(bytes) };
}
type ProjectArtifactListStorageRow = Omit<ProjectArtifact, 'content'>;
export type MemoryType = 'note' | 'preference' | 'project' | 'decision' | 'fact';
export type MemoryItem = { id: string; projectId: string; content: string; source: string; memoryType: MemoryType; confidence: number; sourceMessageId: string | null; supersedesId: string | null; expiresAt: string | null; createdAt: string; updatedAt: string; revision: number; correctedAt: string | null };
const activeMemoryByIdSql = `SELECT id,project_id AS projectId,content,source,memory_type AS memoryType,confidence,
  source_message_id AS sourceMessageId,supersedes_id AS supersedesId,expires_at AS expiresAt,
  created_at AS createdAt,updated_at AS updatedAt,revision,corrected_at AS correctedAt
  FROM memories WHERE project_id=? AND id=? AND superseded_by IS NULL AND (expires_at IS NULL OR expires_at>?)
  AND NOT EXISTS(SELECT 1 FROM messages m JOIN conversations c ON c.id=m.conversation_id
    WHERE m.id=memories.source_message_id AND (c.is_temporary=1 OR c.deleted_at IS NOT NULL OR (c.expires_at IS NOT NULL AND c.expires_at<=?)))`;
export type MemorySettings = { autoCaptureEnabled: boolean; retentionDays: 30 | 90 | 365 };
export type MemoryCaptureCandidate = { content: string; key: string; type: Exclude<MemoryType, 'note'>; confidence: number };
export type MemoryCaptureJob = { id: string; projectId: string; conversationId: string; messageId: string; attempts: number };
export type KnowledgeDocumentInput = { path: string; content: string; sha256: string; bytes: number; modifiedAt: string };
export type KnowledgeIndexSummary = { rootPath: string | null; documentCount: number; indexedAt: string | null };
export type KnowledgeSyncResult = KnowledgeIndexSummary & { rootPath: string; indexed: number; updated: number; unchanged: number; deleted: number };
export type KnowledgeSearchResult = { sourceId: string; path: string; sha256: string; excerpt: string; bytes: number; modifiedAt: string; indexedAt: string; startLine: number; endLine: number };
export type KnowledgeSourceRecord = { sourceId: string; path: string; sha256: string; bytes: number; modifiedAt: string; indexedAt: string };
export type KnowledgeSourceList = { sources: KnowledgeSourceRecord[]; truncated: boolean };
export type ProjectPluginStatus = 'enabled' | 'disabled' | 'revoked';
export type ProjectPlugin = { projectId: string; pluginId: string; manifest: PluginManifest; version: string; configuration: PluginConfiguration; grantedPermissions: PluginPermission[]; status: ProjectPluginStatus; manifestSha256: string; installedAt: string; updatedAt: string; revokedAt: string | null };
export type ConversationMode = 'chat' | 'engineering' | 'research' | 'computer' | 'personal-agent';
const conversationModes: readonly ConversationMode[] = ['chat', 'engineering', 'research', 'computer', 'personal-agent'];
function isConversationMode(value: unknown): value is ConversationMode {
  return typeof value === 'string' && conversationModes.includes(value as ConversationMode);
}
export type Conversation = { id: string; projectId: string; title: string; parentId: string | null; createdAt: string; archivedAt: string | null; deletedAt: string | null; isTemporary: boolean; expiresAt: string | null; mode: ConversationMode };
export type ConversationView = 'active' | 'archived' | 'trash' | 'temporary';
export type MessageCitation = { sourceId: string; sha256: string; startLine: number; endLine: number };
export type MessageFeedback = { rating: 'positive' | 'negative'; updatedAt: string };
export type ConversationAttachment = { id: string; projectId: string; conversationId: string; name: string; format: DocumentFormat; byteLength: number; sha256: string; createdAt: string; chunks: DocumentChunk[] };
export type ConversationImageAttachmentBytes = { id: string; name: string; byteLength: number; sha256: string; mediaType: 'image/png' | 'image/jpeg'; bytes: Uint8Array };
export type MessageAttachmentSummary = Pick<ConversationAttachment, 'id' | 'name' | 'format' | 'byteLength' | 'sha256' | 'createdAt'>;
export type Message = { id: string; conversationId: string; role: 'user' | 'assistant' | 'system'; content: string; createdAt: string; citations: MessageCitation[]; attachments?: MessageAttachmentSummary[]; feedback?: MessageFeedback; modelProvenance?: ModelProvenance };
type MessageRow = Omit<Message, 'citations' | 'attachments' | 'feedback' | 'modelProvenance'>;
type ConversationAttachmentRow = {
  id: string; projectId: string; conversationId: string; name: string; format: DocumentFormat;
  byteLength: number; sha256: string; createdAt: string; chunksJson: string;
};
export type TaskState = 'queued' | 'paused' | 'running' | 'waiting' | 'verifying' | 'completed' | 'failed' | 'blocked' | 'cancelled' | 'recovering';
export type Task = { id: string; projectId: string; objective: string; state: TaskState; revision: number; evidence: string | null; createdAt: string; updatedAt: string; conversationId?: string; sourceMessageId?: string; reviewMode?: TaskReviewMode; workspaceClaims?: WorkspaceReadClaim[]; requiresInheritedWorkspace?: true;
  personalAgentContextSnapshot?: Omit<PersonalAgent, 'id' | 'projectId' | 'state' | 'createdAt' | 'updatedAt'>; personalAgentBackgroundAllowed?: boolean };
export type PersonalAgentPrivacy = 'local-only' | 'cloud-assisted';
export type PersonalAgentState = 'active' | 'paused' | 'archived';
export type PersonalAgent = { id: string; projectId: string; name: string; goal: string; personality: string; instructions: string;
  privacy: PersonalAgentPrivacy; state: PersonalAgentState; createdAt: string; updatedAt: string };
export type PersonalAgentTaskActivity = { taskId: string; agentName: string; state: TaskState; updatedAt: string };
export type PersonalAgentDaemonStatus = { enabled: boolean; running: boolean; activeTaskId: string | null; activeProjectId: string | null;
  lastHeartbeatAt: string | null; errorCode: string | null; authorizedQueuedTasks: number };
export type PersonalAgentScheduleState = 'scheduled' | 'promoted' | 'skipped' | 'disabled';
export type PersonalAgentScheduleMisfirePolicy = 'run_once' | 'skip';
export type PersonalAgentSchedule = { id: string; projectId: string; agentId: string; objective: string; localDateTime: string;
  timeZone: string; disambiguation: 'earlier' | 'later' | null; dueAt: string; misfirePolicy: PersonalAgentScheduleMisfirePolicy;
  backgroundAllowed: boolean; state: PersonalAgentScheduleState; taskId: string | null; createdAt: string; updatedAt: string; promotedAt: string | null;
  recurrence: PersonalAgentScheduleRecurrence | null; occurrenceIndex: number; occurrenceCount: number; lastTaskId: string | null;
  terminalReason: 'date-range-exhausted' | null };
export const PERSONAL_AGENT_SCHEDULE_MISFIRE_GRACE_MS = 60_000;
export type PersonalAgentEventTriggerType = 'task.failed' | 'task.blocked';
export type PersonalAgentEventTrigger = { id: string; projectId: string; agentId: string; eventType: PersonalAgentEventTriggerType;
  objective: string; backgroundAllowed: boolean; notificationsEnabled: boolean; quietHours: QuietHours | null;
  state: 'enabled' | 'disabled'; lastSequence: number; createdAt: string; updatedAt: string };
export type PersonalAgentEventTriggerFire = { id: string; projectId: string; triggerId: string; sourceEventId: string;
  sourceSequence: number; sourceEventType: PersonalAgentEventTriggerType; sourceTaskId: string; taskId: string;
  notificationState: 'disabled' | 'pending' | 'delivered' | 'suppressed'; notificationDueAt: string | null;
  createdAt: string; updatedAt: string };
export type AgentAssignment = { id: string; projectId: string; parentTaskId: string; childTaskId: string; specialist: AgentAssignmentRole;
  objective: string; acceptance: string; budget: AgentAssignmentBudget; createdAt: string; childTask: Task; workspaceBound: boolean;
  workspaceClaims: Array<{ kind: 'workspace.readText'; path: string; sha256: string }>; results: AgentAssignmentResult[]; attemptsRemaining: number };
export type CodexRunState = 'starting' | 'thread-started' | 'turn-starting' | 'running' | 'completed' | 'failed' | 'cancelled' | 'unknown';
export type CodexRun = {
  id: string;
  projectId: string;
  taskId: string;
  attempt: number;
  privacy: 'cloud-assisted';
  workspaceFingerprint: string;
  threadId: string | null;
  turnId: string | null;
  state: CodexRunState;
  errorCode: string | null;
  createdAt: string;
  updatedAt: string;
};
export type CodexRunUpdate = { threadId?: string; turnId?: string; errorCode?: string };
type TaskRow = Omit<Task, 'conversationId' | 'sourceMessageId' | 'workspaceClaims' | 'personalAgentContextSnapshot' | 'personalAgentBackgroundAllowed' | 'requiresInheritedWorkspace'> & { conversationId: string | null; sourceMessageId: string | null; inheritedWorkspace?: number };
type PersonalAgentScheduleRow = { id: string; projectId: string; agentId: string; objective: string; localDateTime: string;
  timeZone: string; disambiguation: 'earlier' | 'later' | null; dueAt: string; misfirePolicy: PersonalAgentScheduleMisfirePolicy;
  backgroundAllowed: number; state: PersonalAgentScheduleState; taskId: string | null; createdAt: string; updatedAt: string; promotedAt: string | null;
  recurrenceJson: string | null; occurrenceIndex: number; occurrenceCount: number; lastTaskId: string | null;
  terminalReason: 'date-range-exhausted' | null };
type PersonalAgentEventTriggerRow = { id: string; projectId: string; agentId: string; eventType: PersonalAgentEventTriggerType;
  objective: string; backgroundAllowed: number; notificationsEnabled: number; quietHoursStart: string | null;
  quietHoursEnd: string | null; timeZone: string | null; state: 'enabled' | 'disabled'; lastSequence: number;
  createdAt: string; updatedAt: string };
function mapTaskRow(row: TaskRow): Task {
  const { conversationId, sourceMessageId, inheritedWorkspace, ...task } = row;
  const result: Task = inheritedWorkspace === 1 ? { ...task, requiresInheritedWorkspace: true } : task;
  return conversationId && sourceMessageId ? { ...result, conversationId, sourceMessageId } : result;
}
export type ToolEffect = { id: string; projectId: string; taskId: string; toolId: string; inputHash: string; idempotencyKey: string; state: 'pending' | 'succeeded' | 'failed' | 'uncertain'; result: string | null; createdAt: string; updatedAt: string };
export type ToolEffectOutbox = { effectId: string; state: 'pending' | 'dispatching' | 'delivered' | 'uncertain'; dispatchOwner: string | null; deliveryAttempts: number; createdAt: string; updatedAt: string };
export type EffectDisposition = 'observed' | 'not-observed' | 'inconclusive';
export type TerminalSessionState = 'starting' | 'running' | 'exited' | 'interrupted' | 'failed';
export type TerminalSessionEvent = { sequence: number; stream: 'stdout' | 'stderr' | 'state'; text: string; at: string };
export type TerminalSessionRecord = { id: string; projectId: string; command: string; cwd: string; state: TerminalSessionState; exitCode: number | null; signal: string | null; outputTruncated: boolean; createdAt: string; updatedAt: string; events: TerminalSessionEvent[] };
export type TerminalSessionSummary = Omit<TerminalSessionRecord, 'events'> & { eventCount: number };

const transitions: Record<TaskState, readonly TaskState[]> = {
  queued: ['running', 'paused', 'blocked', 'cancelled'],
  paused: ['queued', 'cancelled'],
  running: ['waiting', 'verifying', 'failed', 'blocked', 'cancelled', 'recovering'],
  waiting: ['running', 'blocked', 'cancelled'],
  verifying: ['completed', 'running', 'failed', 'blocked', 'cancelled'],
  completed: [], failed: ['recovering'], blocked: ['recovering', 'cancelled'],
  cancelled: [], recovering: ['queued', 'running', 'blocked', 'cancelled']
};
const defaultTerminalSessionOwnerId = randomUUID();
const TASK_RUN_LEASE_MS = 30_000;
const SUPERVISOR_RUN_LEASE_MS = 30_000;
export const TEMPORARY_CONVERSATION_TTL_MS = 24 * 60 * 60 * 1000;
export const CONVERSATION_TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const CONVERSATION_CLEANUP_BATCH_SIZE = 100;
const CONVERSATION_CLEANUP_INTERVAL_MS = 60_000;
const MEMORY_RETENTION_CLEANUP_BATCH_SIZE = 100;
const MAX_MESSAGE_CITATIONS = 20;
const MAX_CITATION_LINE = 2_147_483_647;
const MAX_CITATION_RANGE = 200;
const MAX_CONVERSATION_ATTACHMENT_BYTES = 2_000_000;
const MAX_MESSAGE_ATTACHMENTS = 10;
const MAX_CODEX_RUN_ID_LENGTH = 256;
const MAX_CODEX_RUN_ERROR_CODE_LENGTH = 80;
const MAX_CODEX_RUN_ATTEMPT = 2_147_483_647;
const codexRunStates: readonly CodexRunState[] = ['starting', 'thread-started', 'turn-starting', 'running', 'completed', 'failed', 'cancelled', 'unknown'];
const codexRunTransitions: Record<CodexRunState, readonly CodexRunState[]> = {
  starting: ['thread-started', 'failed', 'cancelled', 'unknown'],
  'thread-started': ['turn-starting', 'failed', 'cancelled', 'unknown'],
  'turn-starting': ['running', 'failed', 'cancelled', 'unknown'],
  running: ['completed', 'failed', 'cancelled', 'unknown'],
  completed: [], failed: [], cancelled: [], unknown: []
};

type CodexRunRow = {
  id: string; projectId: string; taskId: string; attempt: number; privacy: 'cloud-assisted'; workspaceFingerprint: string;
  threadId: string | null; turnId: string | null; state: CodexRunState; errorCode: string | null; createdAt: string; updatedAt: string;
};

function validCodexOpaqueId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_CODEX_RUN_ID_LENGTH &&
    value.trim() === value && !/[\u0000-\u0020\u007f]/u.test(value);
}

function validCodexErrorCode(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_CODEX_RUN_ERROR_CODE_LENGTH && /^[A-Z0-9][A-Z0-9._-]*$/u.test(value);
}

function isWorkspaceDirectoryIdentity(value: unknown): value is WorkspaceDirectoryIdentity {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const identity = value as Partial<WorkspaceDirectoryIdentity>;
  return typeof identity.path === 'string' && isAbsolute(identity.path) && identity.path.length > 0 && identity.path.length <= 4096 && !identity.path.includes('\0') &&
    typeof identity.device === 'string' && /^\d{1,64}$/u.test(identity.device) &&
    typeof identity.inode === 'string' && /^\d{1,64}$/u.test(identity.inode);
}

function sameWorkspaceDirectoryIdentity(left: WorkspaceDirectoryIdentity, right: WorkspaceDirectoryIdentity): boolean {
  return left.path === right.path && left.device === right.device && left.inode === right.inode;
}

function workspaceIdentityFingerprint(identity: WorkspaceDirectoryIdentity): string {
  return createHash('sha256').update(JSON.stringify([identity.path, identity.device, identity.inode]), 'utf8').digest('hex');
}

function mapCodexRunRow(row: CodexRunRow): CodexRun {
  return { ...row };
}

function normalizeMessageAttachmentIds(role: Message['role'], attachmentIds: readonly string[] | undefined): string[] {
  if (attachmentIds === undefined) return [];
  if (!Array.isArray(attachmentIds) || attachmentIds.length < 1 || attachmentIds.length > MAX_MESSAGE_ATTACHMENTS || role !== 'user' ||
      attachmentIds.some(id => typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(id)) ||
      new Set(attachmentIds).size !== attachmentIds.length) throw new Error('INVALID_MESSAGE_ATTACHMENTS');
  return [...attachmentIds];
}

function normalizeMessageCitations(role: Message['role'], citations: readonly MessageCitation[] | undefined): MessageCitation[] {
  if (citations === undefined) return [];
  if (!Array.isArray(citations) || citations.length > MAX_MESSAGE_CITATIONS || (citations.length > 0 && role !== 'assistant')) {
    throw new Error('INVALID_MESSAGE_CITATIONS');
  }
  return citations.map(citation => {
    if (!citation || typeof citation !== 'object' || Array.isArray(citation)) throw new Error('INVALID_MESSAGE_CITATIONS');
    const record = citation as unknown as Record<string, unknown>;
    const keys = Object.keys(record);
    if (keys.length !== 4 || !['sourceId', 'sha256', 'startLine', 'endLine'].every(key => Object.hasOwn(record, key)) ||
        typeof record.sourceId !== 'string' || !/^[1-9][0-9]{0,15}$/u.test(record.sourceId) ||
        !Number.isSafeInteger(Number(record.sourceId)) ||
        typeof record.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(record.sha256) ||
        typeof record.startLine !== 'number' || !Number.isSafeInteger(record.startLine) || record.startLine < 1 || record.startLine > MAX_CITATION_LINE ||
        typeof record.endLine !== 'number' || !Number.isSafeInteger(record.endLine) || record.endLine < record.startLine || record.endLine > MAX_CITATION_LINE ||
        record.endLine - record.startLine + 1 > MAX_CITATION_RANGE) {
      throw new Error('INVALID_MESSAGE_CITATIONS');
    }
    return { sourceId: record.sourceId, sha256: record.sha256, startLine: record.startLine, endLine: record.endLine };
  });
}

export class Store {
  readonly db: DatabaseSync;
  readonly projectEventNotifier = new ProjectEventNotifier();
  readonly databasePath: string;
  readonly terminalSessionOwnerId: string;
  private conversationCleanupTimer: ReturnType<typeof setInterval> | undefined;

  constructor(path: string, terminalSessionOwnerId = defaultTerminalSessionOwnerId,
    options: { recoverTerminalSessions?: boolean } = {}) {
    this.terminalSessionOwnerId = terminalSessionOwnerId;
    if (path !== ':memory:') {
      const absolute = resolve(path);
      mkdirSync(dirname(absolute), { recursive: true });
      path = absolute;
    }
    this.databasePath = path;
    this.db = new DatabaseSync(path);
    try {
      this.db.exec('PRAGMA foreign_keys = ON');
      this.db.exec('PRAGMA journal_mode = WAL');
      this.db.exec('PRAGMA secure_delete = ON');
      this.db.exec('PRAGMA busy_timeout = 5000');
      this.migrate();
      if (options.recoverTerminalSessions !== false) this.recoverTerminalSessions();
      this.cleanupConversationRetention();
      this.cleanupExpiredMemoryRetention();
      this.conversationCleanupTimer = setInterval(() => {
        try { this.cleanupConversationRetention(); }
        catch { console.warn('ECHA conversation retention cleanup failed; retrying on the next interval.'); }
        try { this.cleanupExpiredMemoryRetention(); }
        catch { console.warn('ECHA memory retention cleanup failed; retrying on the next interval.'); }
      }, CONVERSATION_CLEANUP_INTERVAL_MS);
      this.conversationCleanupTimer.unref();
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  close(): void {
    this.projectEventNotifier.close();
    if (this.conversationCleanupTimer) clearInterval(this.conversationCleanupTimer);
    this.conversationCleanupTimer = undefined;
    this.db.close();
  }

  private migrate(): void {
    const version = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (version.user_version > DATABASE_SCHEMA_VERSION) throw new Error(`Unsupported database schema ${version.user_version}`);
    if (version.user_version === 0) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(`
        CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
        CREATE TABLE conversations (
          id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          title TEXT NOT NULL, parent_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX conversations_project ON conversations(project_id, created_at);
        CREATE TABLE messages (
          id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
          role TEXT NOT NULL CHECK(role IN ('user','assistant','system')),
          content TEXT NOT NULL, idempotency_key TEXT,
          created_at TEXT NOT NULL,
          UNIQUE(conversation_id, idempotency_key)
        );
        CREATE INDEX messages_conversation ON messages(conversation_id, created_at);
        CREATE TABLE events (
          sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
          scope_id TEXT NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX events_scope_sequence ON events(scope_id, sequence);
        PRAGMA user_version = 1;
      `);
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
    const current = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (current.user_version === 1) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(`
          CREATE TABLE tasks (
            id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            objective TEXT NOT NULL, state TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
            evidence TEXT, idempotency_key TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
            UNIQUE(project_id, idempotency_key)
          );
          CREATE INDEX tasks_project_state ON tasks(project_id, state, updated_at);
          PRAGMA user_version = 2;
        `);
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
    const next = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (next.user_version === 2) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(`
          CREATE TABLE tool_effects (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
            tool_id TEXT NOT NULL,
            input_hash TEXT NOT NULL,
            idempotency_key TEXT NOT NULL,
            state TEXT NOT NULL CHECK(state IN ('pending','succeeded','failed','uncertain')),
            result TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(task_id,idempotency_key)
          );
          CREATE INDEX tool_effects_task ON tool_effects(task_id, created_at);
          PRAGMA user_version = 3;
        `);
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
    const latest = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (latest.user_version === 3) {
      this.db.exec(`CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        scope TEXT NOT NULL, expires_at TEXT NOT NULL, path TEXT NOT NULL,
        original_sha256 TEXT NOT NULL, updated_sha256 TEXT NOT NULL,
        revoked_at TEXT, created_at TEXT NOT NULL
      ); CREATE INDEX IF NOT EXISTS approvals_task ON approvals(task_id, created_at);
      CREATE TABLE IF NOT EXISTS patch_proposals (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        path TEXT NOT NULL, original_sha256 TEXT NOT NULL, updated_sha256 TEXT NOT NULL,
        old_content TEXT NOT NULL, new_content TEXT NOT NULL, state TEXT NOT NULL,
        backup_path TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL
      ); CREATE INDEX IF NOT EXISTS patch_proposals_task ON patch_proposals(task_id, created_at); PRAGMA user_version=5;`);
    }
    const afterApprovals = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (afterApprovals.user_version === 4) {
      this.db.exec(`CREATE TABLE IF NOT EXISTS patch_proposals (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        path TEXT NOT NULL, original_sha256 TEXT NOT NULL, updated_sha256 TEXT NOT NULL,
        old_content TEXT NOT NULL, new_content TEXT NOT NULL, state TEXT NOT NULL,
        backup_path TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL
      ); CREATE INDEX IF NOT EXISTS patch_proposals_task ON patch_proposals(task_id, created_at); PRAGMA user_version=5;`);
    }
    const latestVersion = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (latestVersion.user_version === 5) {
      const columns = this.db.prepare('PRAGMA table_info(patch_proposals)').all() as Array<{ name: string }>;
      if (!columns.some(column => column.name === 'backup_path')) this.db.exec('ALTER TABLE patch_proposals ADD COLUMN backup_path TEXT');
      this.db.exec('PRAGMA user_version=6');
    }
    if ((this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version === 6) {
      this.db.exec(`CREATE TABLE terminal_approvals (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        command TEXT NOT NULL, cwd TEXT NOT NULL, expires_at TEXT NOT NULL,
        used_at TEXT, created_at TEXT NOT NULL
      ); CREATE INDEX terminal_approvals_project ON terminal_approvals(project_id, expires_at);
      PRAGMA user_version=7;`);
    }
    if ((this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version === 7) {
      this.db.exec(`CREATE TABLE memories (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        content TEXT NOT NULL, source TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      ); CREATE INDEX memories_project_updated ON memories(project_id, updated_at DESC);
      PRAGMA user_version=8;`);
    }
    if ((this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version === 8) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(`
        CREATE TABLE terminal_sessions (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          command TEXT NOT NULL,
          cwd TEXT NOT NULL,
          state TEXT NOT NULL CHECK(state IN ('starting','running','exited','interrupted','failed')),
          exit_code INTEGER,
          signal TEXT,
          output_truncated INTEGER NOT NULL DEFAULT 0 CHECK(output_truncated IN (0,1)),
          owner_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX terminal_sessions_project_created ON terminal_sessions(project_id, created_at DESC);
        CREATE TABLE terminal_session_events (
          session_id TEXT NOT NULL REFERENCES terminal_sessions(id) ON DELETE CASCADE,
          sequence INTEGER NOT NULL,
          stream TEXT NOT NULL CHECK(stream IN ('stdout','stderr','state')),
          text TEXT NOT NULL,
          at TEXT NOT NULL,
          PRIMARY KEY(session_id, sequence)
        );
        PRAGMA user_version=9;
      `);
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
    if ((this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version === 9) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(`
          ALTER TABLE memories ADD COLUMN memory_type TEXT NOT NULL DEFAULT 'note'
            CHECK(memory_type IN ('note','preference','project','decision','fact'));
          ALTER TABLE memories ADD COLUMN confidence REAL NOT NULL DEFAULT 1.0 CHECK(confidence >= 0 AND confidence <= 1);
          ALTER TABLE memories ADD COLUMN source_message_id TEXT REFERENCES messages(id) ON DELETE SET NULL;
          ALTER TABLE memories ADD COLUMN normalized_key TEXT NOT NULL DEFAULT '';
          ALTER TABLE memories ADD COLUMN supersedes_id TEXT REFERENCES memories(id) ON DELETE SET NULL;
          ALTER TABLE memories ADD COLUMN superseded_by TEXT REFERENCES memories(id) ON DELETE SET NULL;
          ALTER TABLE memories ADD COLUMN expires_at TEXT;
          CREATE INDEX memories_source_message ON memories(source_message_id);
          CREATE INDEX memories_active_lookup ON memories(project_id,memory_type,normalized_key,updated_at DESC) WHERE superseded_by IS NULL;
          CREATE TABLE memory_preferences (
            project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
            auto_capture_enabled INTEGER NOT NULL DEFAULT 0 CHECK(auto_capture_enabled IN (0,1)),
            retention_days INTEGER NOT NULL DEFAULT 365 CHECK(retention_days IN (30,90,365)),
            updated_at TEXT NOT NULL
          );
          CREATE TABLE memory_capture_jobs (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
            message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
            status TEXT NOT NULL CHECK(status IN ('queued','processing','processed','skipped','failed')),
            attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),
            reason TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(project_id,message_id)
          );
          CREATE INDEX memory_capture_jobs_queue ON memory_capture_jobs(status,created_at);
          CREATE INDEX memory_capture_jobs_project ON memory_capture_jobs(project_id,updated_at DESC);
          PRAGMA user_version=10;
        `);
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
    if ((this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version === 10) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(`
          CREATE TABLE knowledge_roots (
            project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
            root_path TEXT NOT NULL,
            document_count INTEGER NOT NULL DEFAULT 0 CHECK(document_count BETWEEN 0 AND 1000),
            indexed_at TEXT NOT NULL
          );
          CREATE TABLE knowledge_documents (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_id TEXT NOT NULL REFERENCES knowledge_roots(project_id) ON DELETE CASCADE,
            relative_path TEXT NOT NULL,
            sha256 TEXT NOT NULL CHECK(length(sha256)=64),
            content TEXT NOT NULL,
            byte_length INTEGER NOT NULL CHECK(byte_length BETWEEN 1 AND 256000),
            modified_at TEXT NOT NULL,
            indexed_at TEXT NOT NULL,
            UNIQUE(project_id,relative_path)
          );
          CREATE INDEX knowledge_documents_project ON knowledge_documents(project_id,modified_at DESC);
          CREATE VIRTUAL TABLE knowledge_fts USING fts5(content,project_id UNINDEXED,relative_path UNINDEXED,
            tokenize='unicode61 remove_diacritics 2');
          CREATE TRIGGER knowledge_documents_ai AFTER INSERT ON knowledge_documents BEGIN
            INSERT INTO knowledge_fts(rowid,content,project_id,relative_path) VALUES(new.id,new.content,new.project_id,new.relative_path);
          END;
          CREATE TRIGGER knowledge_documents_ad AFTER DELETE ON knowledge_documents BEGIN
            DELETE FROM knowledge_fts WHERE rowid=old.id;
          END;
          CREATE TRIGGER knowledge_documents_au AFTER UPDATE OF relative_path,content,project_id ON knowledge_documents BEGIN
            DELETE FROM knowledge_fts WHERE rowid=old.id;
            INSERT INTO knowledge_fts(rowid,content,project_id,relative_path) VALUES(new.id,new.content,new.project_id,new.relative_path);
          END;
          PRAGMA user_version=11;
        `);
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
    if ((this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version === 11) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(`
          ALTER TABLE knowledge_roots ADD COLUMN generation_id TEXT NOT NULL DEFAULT '';
          PRAGMA user_version=12;
        `);
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
    if ((this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version === 12) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(`
          CREATE TABLE project_plugins (
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            plugin_id TEXT NOT NULL CHECK(length(plugin_id) BETWEEN 1 AND 96),
            version TEXT NOT NULL CHECK(length(version) BETWEEN 5 AND 64),
            manifest_json TEXT NOT NULL CHECK(json_valid(manifest_json)),
            manifest_sha256 TEXT NOT NULL CHECK(length(manifest_sha256)=64),
            status TEXT NOT NULL CHECK(status IN ('enabled','disabled','revoked')),
            installed_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            revoked_at TEXT,
            PRIMARY KEY(project_id,plugin_id)
          );
          CREATE INDEX project_plugins_project_status ON project_plugins(project_id,status,updated_at DESC);
          PRAGMA user_version=13;
        `);
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
    if ((this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version === 13) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(`
          CREATE TABLE task_workspace_bindings (
            task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            workspace_path TEXT NOT NULL CHECK(length(workspace_path) BETWEEN 1 AND 4096),
            device_id TEXT NOT NULL CHECK(length(device_id) BETWEEN 1 AND 64),
            inode_id TEXT NOT NULL CHECK(length(inode_id) BETWEEN 1 AND 64),
            created_at TEXT NOT NULL,
            UNIQUE(project_id,task_id)
          );
          CREATE INDEX task_workspace_bindings_project ON task_workspace_bindings(project_id,created_at);
          PRAGMA user_version=14;
        `);
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
    if ((this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version === 14) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(`ALTER TABLE task_workspace_bindings ADD COLUMN completion_evidence TEXT
          CHECK(completion_evidence IS NULL OR length(completion_evidence)<=32768);
          PRAGMA user_version=15;`);
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
    if ((this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version === 15) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(`ALTER TABLE project_plugins ADD COLUMN configuration_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(configuration_json));
          PRAGMA user_version=16;`);
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
    if ((this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version === 16) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const enabled = this.db.prepare("SELECT project_id AS projectId,plugin_id AS pluginId,version FROM project_plugins WHERE status='enabled'")
          .all() as Array<{ projectId: string; pluginId: string; version: string }>;
        this.db.exec(`ALTER TABLE project_plugins ADD COLUMN granted_permissions_json TEXT NOT NULL DEFAULT '[]'
          CHECK(json_valid(granted_permissions_json) AND json_type(granted_permissions_json)='array');
          UPDATE project_plugins SET status='disabled',revoked_at=NULL,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE status='enabled';`);
        for (const plugin of enabled) this.event(plugin.projectId, 'plugin.permissions-review-required', {
          pluginId: plugin.pluginId, version: plugin.version, reason: 'explicit-scope-confirmation'
        });
        this.db.exec('PRAGMA user_version=17');
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 17) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE task_plan_revisions (
          task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
          revision INTEGER NOT NULL CHECK(revision > 0),
          steps_json TEXT NOT NULL CHECK(json_valid(steps_json) AND json_type(steps_json)='array'),
          created_at TEXT NOT NULL,
          PRIMARY KEY(task_id, revision)
        );
        PRAGMA user_version=18;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 18) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE task_plan_step_runs (
          task_id TEXT NOT NULL,
          plan_revision INTEGER NOT NULL,
          step_id TEXT NOT NULL,
          claim_id TEXT NOT NULL UNIQUE,
          state TEXT NOT NULL CHECK(state IN ('running','completed','failed','cancelled')),
          PRIMARY KEY(task_id,plan_revision,step_id),
          FOREIGN KEY(task_id,plan_revision) REFERENCES task_plan_revisions(task_id,revision) ON DELETE CASCADE
        );
        PRAGMA user_version=19;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 19) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE task_run_leases (
          task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          owner_id TEXT NOT NULL,
          lease_id TEXT NOT NULL UNIQUE,
          expires_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX task_run_leases_expiry ON task_run_leases(expires_at);
        PRAGMA user_version=20;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 20) {
      this.transaction(() => this.db.exec(`
        ALTER TABLE conversations ADD COLUMN archived_at TEXT;
        CREATE INDEX conversations_project_archive_created ON conversations(project_id,archived_at,created_at DESC);
        PRAGMA user_version=21;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 21) {
      this.transaction(() => this.db.exec(`
        ALTER TABLE conversations ADD COLUMN deleted_at TEXT;
        ALTER TABLE conversations ADD COLUMN is_temporary INTEGER NOT NULL DEFAULT 0 CHECK(is_temporary IN (0,1));
        ALTER TABLE conversations ADD COLUMN expires_at TEXT;
        CREATE INDEX conversations_project_lifecycle ON conversations(project_id,deleted_at,is_temporary,archived_at,created_at DESC);
        CREATE INDEX conversations_temporary_expiry ON conversations(expires_at) WHERE is_temporary=1;
        PRAGMA user_version=22;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 22) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE message_citations (
          message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
          ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 0 AND 19),
          source_id TEXT NOT NULL CHECK(length(source_id) BETWEEN 1 AND 16 AND source_id NOT GLOB '*[^0-9]*' AND substr(source_id,1,1)<>'0' AND CAST(source_id AS INTEGER)<=9007199254740991),
          source_hash TEXT NOT NULL CHECK(length(source_hash)=64 AND source_hash NOT GLOB '*[^0-9a-f]*'),
          start_line INTEGER NOT NULL CHECK(start_line BETWEEN 1 AND 2147483647),
          end_line INTEGER NOT NULL CHECK(end_line BETWEEN start_line AND 2147483647 AND end_line-start_line+1<=200),
          PRIMARY KEY(message_id,ordinal)
        );
        PRAGMA user_version=23;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 23) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE conversation_attachments (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          conversation_id TEXT NOT NULL,
          name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 255),
          format TEXT NOT NULL CHECK(format IN ('text','markdown','code','html','json','xml','csv','tsv','pdf','docx','xlsx','pptx','image')),
          byte_length INTEGER NOT NULL CHECK(byte_length BETWEEN 1 AND ${MAX_CONVERSATION_ATTACHMENT_BYTES}),
          sha256 TEXT NOT NULL CHECK(length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
          raw_bytes BLOB NOT NULL CHECK(length(raw_bytes)=byte_length),
          chunks_json TEXT NOT NULL CHECK(json_valid(chunks_json) AND json_type(chunks_json)='array'),
          idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 1 AND 128),
          created_at TEXT NOT NULL,
          UNIQUE(conversation_id,idempotency_key)
        );
        CREATE INDEX conversation_attachments_project_conversation ON conversation_attachments(project_id,conversation_id,created_at,id);
        CREATE TABLE message_attachments (
          message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
          ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 0 AND 9),
          attachment_id TEXT NOT NULL REFERENCES conversation_attachments(id) ON DELETE RESTRICT,
          PRIMARY KEY(message_id,ordinal),
          UNIQUE(message_id,attachment_id)
        );
        CREATE INDEX message_attachments_attachment ON message_attachments(attachment_id,message_id);
        PRAGMA user_version=24;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 24) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE message_feedback (
          message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
          rating TEXT NOT NULL CHECK(rating IN ('positive','negative')),
          updated_at TEXT NOT NULL
        );
        CREATE TABLE message_feedback_operations (
          conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
          idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 1 AND 128),
          message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
          operation TEXT NOT NULL CHECK(operation IN ('put','delete')),
          request_rating TEXT CHECK(request_rating IS NULL OR request_rating IN ('positive','negative')),
          result_json TEXT NOT NULL CHECK(json_valid(result_json) AND json_type(result_json)='object'),
          created_at TEXT NOT NULL,
          PRIMARY KEY(conversation_id,idempotency_key),
          CHECK((operation='put' AND request_rating IS NOT NULL) OR (operation='delete' AND request_rating IS NULL))
        );
        CREATE INDEX message_feedback_operations_message ON message_feedback_operations(message_id,created_at);
        PRAGMA user_version=25;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 25) {
      this.transaction(() => {
        const conversationColumns = this.db.prepare('PRAGMA table_info(conversations)').all() as Array<{ name: string }>;
        if (!conversationColumns.some(column => column.name === 'mode')) {
          this.db.exec(`ALTER TABLE conversations ADD COLUMN mode TEXT NOT NULL DEFAULT 'chat'
            CHECK(mode IN ('chat','engineering','research','computer','personal-agent'))`);
        }
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS conversation_tasks (
            task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
            conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
            message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
            created_at TEXT NOT NULL,
            UNIQUE(conversation_id,message_id)
          );
          CREATE INDEX IF NOT EXISTS conversation_tasks_conversation ON conversation_tasks(conversation_id,created_at,task_id);
          PRAGMA user_version=26;
        `);
      });
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 26) {
      this.transaction(() => this.db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS tasks_id_project ON tasks(id,project_id);
        CREATE TABLE codex_runs (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          task_id TEXT NOT NULL,
          attempt INTEGER NOT NULL CHECK(attempt BETWEEN 1 AND 2147483647),
          privacy TEXT NOT NULL CHECK(privacy='cloud-assisted'),
          workspace_fingerprint TEXT NOT NULL CHECK(length(workspace_fingerprint)=64 AND workspace_fingerprint NOT GLOB '*[^a-f0-9]*'),
          thread_id TEXT CHECK(thread_id IS NULL OR length(thread_id) BETWEEN 1 AND 256),
          turn_id TEXT CHECK(turn_id IS NULL OR length(turn_id) BETWEEN 1 AND 256),
          state TEXT NOT NULL CHECK(state IN ('starting','thread-started','turn-starting','running','completed','failed','cancelled','unknown')),
          error_code TEXT CHECK(error_code IS NULL OR (length(error_code) BETWEEN 1 AND 80 AND substr(error_code,1,1) GLOB '[A-Z0-9]' AND error_code NOT GLOB '*[^A-Z0-9._-]*')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(project_id,task_id,attempt),
          FOREIGN KEY(task_id,project_id) REFERENCES tasks(id,project_id) ON DELETE CASCADE
        );
        CREATE INDEX codex_runs_project_task_attempt ON codex_runs(project_id,task_id,attempt);
        CREATE UNIQUE INDEX codex_runs_single_active_task ON codex_runs(project_id,task_id)
          WHERE state IN ('starting','thread-started','turn-starting','running','unknown');
        PRAGMA user_version=27;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 27) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE IF NOT EXISTS agent_assignments (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          parent_task_id TEXT NOT NULL,
          child_task_id TEXT NOT NULL,
          specialist TEXT NOT NULL CHECK(specialist IN ('research','coding','document','security','automation','testing','review')),
          objective TEXT NOT NULL CHECK(length(objective) BETWEEN 1 AND 1000),
          acceptance TEXT NOT NULL CHECK(length(acceptance) BETWEEN 1 AND 1000),
          budget_json TEXT NOT NULL CHECK(json_valid(budget_json) AND json_type(budget_json)='object'),
          idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 1 AND 128),
          created_at TEXT NOT NULL,
          UNIQUE(project_id,parent_task_id,idempotency_key),
          UNIQUE(project_id,child_task_id),
          FOREIGN KEY(parent_task_id,project_id) REFERENCES tasks(id,project_id) ON DELETE CASCADE,
          FOREIGN KEY(child_task_id,project_id) REFERENCES tasks(id,project_id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS agent_assignments_parent_created ON agent_assignments(project_id,parent_task_id,created_at,id);
        CREATE INDEX IF NOT EXISTS agent_assignments_child ON agent_assignments(project_id,child_task_id);
        PRAGMA user_version=28;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 28) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE IF NOT EXISTS agent_assignment_results (
          id TEXT PRIMARY KEY,
          assignment_id TEXT NOT NULL REFERENCES agent_assignments(id) ON DELETE CASCADE,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          child_task_id TEXT NOT NULL,
          attempt INTEGER NOT NULL CHECK(attempt BETWEEN 1 AND 8),
          report_key TEXT NOT NULL CHECK(length(report_key) BETWEEN 1 AND 256),
          claims_json TEXT NOT NULL CHECK(json_valid(claims_json) AND json_type(claims_json)='array' AND length(claims_json)<=16000),
          review_state TEXT NOT NULL CHECK(review_state IN ('reported','verified','rejected','blocked','failed','cancelled')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(assignment_id,attempt),
          UNIQUE(assignment_id,report_key),
          FOREIGN KEY(child_task_id,project_id) REFERENCES tasks(id,project_id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS agent_assignment_results_parent ON agent_assignment_results(project_id,assignment_id,attempt);
        PRAGMA user_version=29;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 29) {
      const columns = this.db.prepare('PRAGMA table_info(agent_assignment_results)').all() as Array<{ name: string }>;
      if (!columns.length) throw new Error('AGENT_RESULT_MIGRATION_TABLE_MISSING');
      this.transaction(() => {
        if (!columns.some(column => column.name === 'evidence')) this.db.exec(`
          ALTER TABLE agent_assignment_results ADD COLUMN evidence TEXT NOT NULL
            DEFAULT 'Evidence was not captured by this earlier ECHA version.'
            CHECK(length(evidence) BETWEEN 1 AND 4000);
        `);
        this.db.exec('PRAGMA user_version=30');
      });
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 30) {
      this.transaction(() => this.db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS agent_assignments_identity_child
          ON agent_assignments(id,project_id,child_task_id);
        CREATE TABLE agent_assignment_results_v31 (
          id TEXT PRIMARY KEY,
          assignment_id TEXT NOT NULL,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          child_task_id TEXT NOT NULL,
          attempt INTEGER NOT NULL CHECK(attempt BETWEEN 1 AND 8),
          report_key TEXT NOT NULL CHECK(length(report_key) BETWEEN 1 AND 256),
          claims_json TEXT NOT NULL CHECK(json_valid(claims_json) AND json_type(claims_json)='array' AND length(claims_json)<=16000),
          review_state TEXT NOT NULL CHECK(review_state='reported'),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          evidence TEXT NOT NULL CHECK(length(evidence) BETWEEN 1 AND 4000),
          UNIQUE(assignment_id,attempt),
          UNIQUE(assignment_id,report_key),
          FOREIGN KEY(assignment_id,project_id,child_task_id)
            REFERENCES agent_assignments(id,project_id,child_task_id) ON DELETE CASCADE
        );
        INSERT INTO agent_assignment_results_v31(id,assignment_id,project_id,child_task_id,attempt,report_key,claims_json,review_state,created_at,updated_at,evidence)
          SELECT id,assignment_id,project_id,child_task_id,attempt,report_key,claims_json,'reported',created_at,updated_at,evidence
          FROM agent_assignment_results;
        DROP TABLE agent_assignment_results;
        ALTER TABLE agent_assignment_results_v31 RENAME TO agent_assignment_results;
        CREATE INDEX agent_assignment_results_parent ON agent_assignment_results(project_id,assignment_id,attempt);
        PRAGMA user_version=31;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 31) {
      const columns = this.db.prepare('PRAGMA table_info(task_workspace_bindings)').all() as Array<{ name: string }>;
      this.transaction(() => {
        this.db.prepare("UPDATE agent_assignment_results SET review_state='reported' WHERE review_state<>'reported'").run();
        if (!columns.some(column => column.name === 'completion_claims_json')) this.db.exec(`
          ALTER TABLE task_workspace_bindings ADD COLUMN completion_claims_json TEXT NOT NULL DEFAULT '[]'
            CHECK(json_valid(completion_claims_json) AND json_type(completion_claims_json)='array' AND length(completion_claims_json)<=32000);
        `);
        this.db.exec('PRAGMA user_version=32');
      });
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 32) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE IF NOT EXISTS agent_supervisor_runs (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          parent_task_id TEXT NOT NULL,
          idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 1 AND 128),
          state TEXT NOT NULL CHECK(state IN ('queued','running','cancelling','needs-review','completed','cancelled')),
          concurrency_limit INTEGER NOT NULL CHECK(concurrency_limit BETWEEN 1 AND ${MAX_AGENT_SUPERVISOR_CONCURRENCY}),
          owner_id TEXT,
          lease_expires_at TEXT,
          started_at TEXT,
          deadline_at TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(project_id,parent_task_id,idempotency_key),
          UNIQUE(id,project_id,parent_task_id),
          FOREIGN KEY(parent_task_id,project_id) REFERENCES tasks(id,project_id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS agent_supervisor_runs_parent ON agent_supervisor_runs(project_id,parent_task_id,created_at DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS agent_supervisor_runs_one_active ON agent_supervisor_runs(project_id,parent_task_id)
          WHERE state IN ('queued','running','cancelling');
        CREATE TABLE IF NOT EXISTS agent_supervisor_run_children (
          run_id TEXT NOT NULL,
          project_id TEXT NOT NULL,
          parent_task_id TEXT NOT NULL,
          assignment_id TEXT NOT NULL,
          child_task_id TEXT NOT NULL,
          ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 0 AND ${MAX_AGENT_SUPERVISOR_CHILDREN - 1}),
          dispatch_state TEXT NOT NULL CHECK(dispatch_state IN ('queued','running','finished','cancelled')),
          updated_at TEXT NOT NULL,
          PRIMARY KEY(run_id,assignment_id),
          UNIQUE(run_id,child_task_id),
          FOREIGN KEY(run_id,project_id,parent_task_id)
            REFERENCES agent_supervisor_runs(id,project_id,parent_task_id) ON DELETE CASCADE,
          FOREIGN KEY(assignment_id,project_id,child_task_id)
            REFERENCES agent_assignments(id,project_id,child_task_id) ON DELETE CASCADE,
          FOREIGN KEY(child_task_id,project_id) REFERENCES tasks(id,project_id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS agent_supervisor_children_dispatch ON agent_supervisor_run_children(run_id,dispatch_state,ordinal);
        PRAGMA user_version=33;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 33) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE agent_assignment_conflict_reviews (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          parent_task_id TEXT NOT NULL,
          claim_key TEXT NOT NULL CHECK(length(claim_key) BETWEEN 1 AND 64),
          observation_fingerprint TEXT NOT NULL CHECK(length(observation_fingerprint)=64
            AND observation_fingerprint NOT GLOB '*[^a-f0-9]*'),
          decision TEXT NOT NULL CHECK(decision IN ('select','keep-unresolved')),
          selected_result_id TEXT REFERENCES agent_assignment_results(id) ON DELETE CASCADE,
          note TEXT NOT NULL CHECK(length(note) BETWEEN 20 AND 1000),
          idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 1 AND 128),
          created_at TEXT NOT NULL,
          CHECK((decision='select' AND selected_result_id IS NOT NULL) OR
            (decision='keep-unresolved' AND selected_result_id IS NULL)),
          UNIQUE(project_id,parent_task_id,claim_key,observation_fingerprint,idempotency_key),
          FOREIGN KEY(parent_task_id,project_id) REFERENCES tasks(id,project_id) ON DELETE CASCADE
        );
        CREATE INDEX agent_assignment_conflict_reviews_current
          ON agent_assignment_conflict_reviews(project_id,parent_task_id,claim_key,observation_fingerprint);
        PRAGMA user_version=34;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 34) {
      this.transaction(() => this.db.exec(`
        ALTER TABLE agent_supervisor_run_children ADD COLUMN plan_revision INTEGER NOT NULL DEFAULT 1 CHECK(plan_revision>=1);
        UPDATE agent_supervisor_run_children SET plan_revision=COALESCE((
          SELECT MAX(revision) FROM task_plan_revisions p WHERE p.task_id=agent_supervisor_run_children.child_task_id
        ),1);
        CREATE TABLE agent_assignment_attempt_counters (
          assignment_id TEXT PRIMARY KEY REFERENCES agent_assignments(id) ON DELETE CASCADE,
          attempt_count INTEGER NOT NULL CHECK(attempt_count BETWEEN 0 AND ${MAX_AGENT_ASSIGNMENT_ATTEMPTS})
        );
        INSERT INTO agent_assignment_attempt_counters(assignment_id,attempt_count)
        SELECT a.id,MIN(${MAX_AGENT_ASSIGNMENT_ATTEMPTS},MAX(
          (SELECT COUNT(*) FROM agent_assignment_results r WHERE r.assignment_id=a.id),
          (SELECT COUNT(*) FROM agent_supervisor_run_children c WHERE c.assignment_id=a.id AND c.dispatch_state IN ('running','finished'))
        )) FROM agent_assignments a;
        CREATE TABLE agent_supervisor_run_child_snapshots (
          run_id TEXT NOT NULL,
          assignment_id TEXT NOT NULL,
          task_state TEXT NOT NULL CHECK(task_state IN ('queued','running','waiting','verifying','completed','failed','blocked','cancelled','recovering')),
          snapshot_at TEXT NOT NULL,
          PRIMARY KEY(run_id,assignment_id),
          FOREIGN KEY(run_id,assignment_id) REFERENCES agent_supervisor_run_children(run_id,assignment_id) ON DELETE CASCADE
        );
        CREATE TABLE agent_supervisor_child_retries (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          parent_task_id TEXT NOT NULL,
          prior_run_id TEXT NOT NULL,
          assignment_id TEXT NOT NULL,
          child_task_id TEXT NOT NULL,
          new_run_id TEXT NOT NULL,
          idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 1 AND 128),
          plan_revision INTEGER NOT NULL CHECK(plan_revision>=1),
          created_at TEXT NOT NULL,
          UNIQUE(project_id,parent_task_id,idempotency_key),
          UNIQUE(project_id,parent_task_id,prior_run_id,assignment_id),
          FOREIGN KEY(prior_run_id,project_id,parent_task_id)
            REFERENCES agent_supervisor_runs(id,project_id,parent_task_id) ON DELETE CASCADE,
          FOREIGN KEY(prior_run_id,assignment_id)
            REFERENCES agent_supervisor_run_children(run_id,assignment_id) ON DELETE CASCADE,
          FOREIGN KEY(new_run_id,project_id,parent_task_id)
            REFERENCES agent_supervisor_runs(id,project_id,parent_task_id) ON DELETE CASCADE,
          FOREIGN KEY(new_run_id,assignment_id)
            REFERENCES agent_supervisor_run_children(run_id,assignment_id) ON DELETE CASCADE,
          FOREIGN KEY(assignment_id,project_id,child_task_id)
            REFERENCES agent_assignments(id,project_id,child_task_id) ON DELETE CASCADE,
          FOREIGN KEY(child_task_id,project_id) REFERENCES tasks(id,project_id) ON DELETE CASCADE
        );
        CREATE INDEX agent_supervisor_child_retries_assignment
          ON agent_supervisor_child_retries(project_id,assignment_id,created_at);
        PRAGMA user_version=35;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 35) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE agent_supervisor_parent_recoveries (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          parent_task_id TEXT NOT NULL,
          source_run_id TEXT NOT NULL,
          fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64 AND fingerprint NOT GLOB '*[^a-f0-9]*'),
          packet_json TEXT NOT NULL CHECK(json_valid(packet_json) AND json_type(packet_json)='object' AND length(packet_json)<=${MAX_AGENT_SUPERVISOR_RECOVERY_BYTES}),
          state TEXT NOT NULL CHECK(state IN ('approved','consumed','stale')),
          idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 1 AND 128),
          created_at TEXT NOT NULL,
          consumed_at TEXT,
          consumed_task_run_lease_id TEXT,
          UNIQUE(project_id,parent_task_id,idempotency_key),
          FOREIGN KEY(parent_task_id,project_id) REFERENCES tasks(id,project_id) ON DELETE CASCADE,
          FOREIGN KEY(source_run_id,project_id,parent_task_id)
            REFERENCES agent_supervisor_runs(id,project_id,parent_task_id) ON DELETE CASCADE
        );
        CREATE INDEX agent_supervisor_parent_recoveries_source
          ON agent_supervisor_parent_recoveries(project_id,parent_task_id,source_run_id,created_at DESC);
        CREATE UNIQUE INDEX agent_supervisor_parent_recoveries_one_approved
          ON agent_supervisor_parent_recoveries(project_id,parent_task_id) WHERE state='approved';
        PRAGMA user_version=36;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 36) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE IF NOT EXISTS agent_supervisor_syntheses (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          parent_task_id TEXT NOT NULL,
          source_run_id TEXT NOT NULL,
          fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64 AND fingerprint NOT GLOB '*[^a-f0-9]*'),
          packet_json TEXT NOT NULL CHECK(json_valid(packet_json) AND json_type(packet_json)='object' AND length(packet_json)<=${MAX_AGENT_SUPERVISOR_SYNTHESIS_BYTES}),
          draft_json TEXT CHECK(draft_json IS NULL OR (json_valid(draft_json) AND json_type(draft_json)='object' AND length(draft_json)<=32768)),
          model_id TEXT CHECK(model_id IS NULL OR length(model_id)<=256),
          state TEXT NOT NULL CHECK(state IN ('prepared','generating','ready','consumed','stale')),
          idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 1 AND 128),
          created_at TEXT NOT NULL,
          generation_owner_id TEXT,
          generation_lease_expires_at TEXT,
          completed_at TEXT,
          consumed_at TEXT,
          consumed_task_run_lease_id TEXT,
          UNIQUE(project_id,parent_task_id,idempotency_key),
          FOREIGN KEY(parent_task_id,project_id) REFERENCES tasks(id,project_id) ON DELETE CASCADE,
          FOREIGN KEY(source_run_id,project_id,parent_task_id)
            REFERENCES agent_supervisor_runs(id,project_id,parent_task_id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS agent_supervisor_syntheses_source
          ON agent_supervisor_syntheses(project_id,parent_task_id,source_run_id,created_at DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS agent_supervisor_syntheses_one_active
          ON agent_supervisor_syntheses(project_id,parent_task_id) WHERE state IN ('prepared','generating');
        PRAGMA user_version=37;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 37) {
      const roleCheck = AGENT_ASSIGNMENT_ROLE_VALUES.map(role => `'${role}'`).join(',');
      this.db.exec('PRAGMA foreign_keys=OFF');
      try {
        this.transaction(() => this.db.exec(`
          CREATE TABLE agent_assignments_v38 (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            parent_task_id TEXT NOT NULL,
            child_task_id TEXT NOT NULL,
            specialist TEXT NOT NULL CHECK(specialist IN (${roleCheck})),
            objective TEXT NOT NULL CHECK(length(objective) BETWEEN 1 AND 1000),
            acceptance TEXT NOT NULL CHECK(length(acceptance) BETWEEN 1 AND 1000),
            budget_json TEXT NOT NULL CHECK(json_valid(budget_json) AND json_type(budget_json)='object'),
            idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 1 AND 128),
            created_at TEXT NOT NULL,
            UNIQUE(project_id,parent_task_id,idempotency_key),
            UNIQUE(project_id,child_task_id),
            FOREIGN KEY(parent_task_id,project_id) REFERENCES tasks(id,project_id) ON DELETE CASCADE,
            FOREIGN KEY(child_task_id,project_id) REFERENCES tasks(id,project_id) ON DELETE CASCADE
          );
          INSERT INTO agent_assignments_v38(id,project_id,parent_task_id,child_task_id,specialist,objective,acceptance,budget_json,idempotency_key,created_at)
            SELECT id,project_id,parent_task_id,child_task_id,specialist,objective,acceptance,budget_json,idempotency_key,created_at
            FROM agent_assignments;
          DROP TABLE agent_assignments;
          ALTER TABLE agent_assignments_v38 RENAME TO agent_assignments;
          CREATE UNIQUE INDEX agent_assignments_identity_child ON agent_assignments(id,project_id,child_task_id);
          CREATE INDEX agent_assignments_parent_created ON agent_assignments(project_id,parent_task_id,created_at,id);
          CREATE INDEX agent_assignments_child ON agent_assignments(project_id,child_task_id);
          PRAGMA user_version=38;
        `));
      } finally {
        this.db.exec('PRAGMA foreign_keys=ON');
      }
      if (this.db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('AGENT_ROLE_MIGRATION_FOREIGN_KEY_CHECK_FAILED');
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 38) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE IF NOT EXISTS personal_agents (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 100),
          goal TEXT NOT NULL CHECK(length(goal) BETWEEN 1 AND 10000),
          personality TEXT NOT NULL CHECK(length(personality)<=4000),
          instructions TEXT NOT NULL CHECK(length(instructions)<=8000),
          privacy TEXT NOT NULL CHECK(privacy IN ('local-only','cloud-assisted')),
          state TEXT NOT NULL CHECK(state IN ('active','paused','archived')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(project_id,id)
        );
        CREATE INDEX IF NOT EXISTS personal_agents_project_updated ON personal_agents(project_id,updated_at DESC,id);
        CREATE TABLE IF NOT EXISTS personal_agent_tasks (
          project_id TEXT NOT NULL,
          agent_id TEXT NOT NULL,
          task_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY(project_id,agent_id,task_id),
          UNIQUE(project_id,task_id),
          FOREIGN KEY(project_id,agent_id) REFERENCES personal_agents(project_id,id) ON DELETE CASCADE,
          FOREIGN KEY(project_id,task_id) REFERENCES tasks(project_id,id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS personal_agent_tasks_history ON personal_agent_tasks(project_id,agent_id,created_at DESC,task_id);
        PRAGMA user_version=39;
      `));
      if (this.db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('PERSONAL_AGENT_MIGRATION_FOREIGN_KEY_CHECK_FAILED');
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 39) {
      const columns = this.db.prepare('PRAGMA table_info(personal_agent_tasks)').all() as Array<{ name: string }>;
      const hasProfileSnapshot = columns.some(column => column.name === 'profile_snapshot_json');
      this.transaction(() => {
        if (!hasProfileSnapshot) {
          this.db.exec("ALTER TABLE personal_agent_tasks ADD COLUMN profile_snapshot_json TEXT NOT NULL DEFAULT '{}'");
          const links = this.db.prepare(`SELECT t.project_id AS projectId,t.agent_id AS agentId,t.task_id AS taskId,
            a.name,a.goal,a.personality,a.instructions,a.privacy FROM personal_agent_tasks t
            JOIN personal_agents a ON a.project_id=t.project_id AND a.id=t.agent_id`).all() as Array<{
              projectId: string; agentId: string; taskId: string; name: string; goal: string; personality: string; instructions: string; privacy: PersonalAgentPrivacy
            }>;
          const update = this.db.prepare('UPDATE personal_agent_tasks SET profile_snapshot_json=? WHERE project_id=? AND agent_id=? AND task_id=?');
          for (const link of links) update.run(JSON.stringify({ name: link.name, goal: link.goal, personality: link.personality,
            instructions: link.instructions, privacy: link.privacy }), link.projectId, link.agentId, link.taskId);
        }
        this.db.exec('PRAGMA user_version=40');
      });
      if (this.db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('PERSONAL_AGENT_SNAPSHOT_MIGRATION_FOREIGN_KEY_CHECK_FAILED');
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 40) {
      const columns = this.db.prepare('PRAGMA table_info(personal_agent_tasks)').all() as Array<{ name: string }>;
      this.transaction(() => {
        if (!columns.some(column => column.name === 'background_allowed')) {
          this.db.exec("ALTER TABLE personal_agent_tasks ADD COLUMN background_allowed INTEGER NOT NULL DEFAULT 0 CHECK(background_allowed IN (0,1))");
        }
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS personal_agent_daemon_settings (
            id INTEGER PRIMARY KEY CHECK(id=1),
            enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
            updated_at TEXT NOT NULL
          );
          INSERT OR IGNORE INTO personal_agent_daemon_settings(id,enabled,updated_at) VALUES(1,0,'${new Date().toISOString()}');
          CREATE TABLE IF NOT EXISTS personal_agent_daemon_runtime (
            id INTEGER PRIMARY KEY CHECK(id=1),
            instance_id TEXT,
            process_id INTEGER,
            active_project_id TEXT,
            active_task_id TEXT,
            active_lease_id TEXT,
            status TEXT NOT NULL CHECK(status IN ('stopped','running','stopping','error')),
            started_at TEXT,
            heartbeat_at TEXT,
            lease_expires_at TEXT,
            error_code TEXT,
            updated_at TEXT NOT NULL
          );
          INSERT OR IGNORE INTO personal_agent_daemon_runtime(id,status,updated_at) VALUES(1,'stopped','${new Date().toISOString()}');
          PRAGMA user_version=41;
        `);
      });
      if (this.db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('PERSONAL_AGENT_DAEMON_MIGRATION_FOREIGN_KEY_CHECK_FAILED');
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 41) {
      const runtimeColumns = this.db.prepare('PRAGMA table_info(personal_agent_daemon_runtime)').all() as Array<{ name: string }>;
      this.transaction(() => {
        if (!runtimeColumns.some(column => column.name === 'active_project_id')) this.db.exec('ALTER TABLE personal_agent_daemon_runtime ADD COLUMN active_project_id TEXT');
        if (!runtimeColumns.some(column => column.name === 'active_task_id')) this.db.exec('ALTER TABLE personal_agent_daemon_runtime ADD COLUMN active_task_id TEXT');
        if (!runtimeColumns.some(column => column.name === 'active_lease_id')) this.db.exec('ALTER TABLE personal_agent_daemon_runtime ADD COLUMN active_lease_id TEXT');
        this.db.exec('PRAGMA user_version=42');
      });
      if (this.db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('PERSONAL_AGENT_DAEMON_RUNTIME_MIGRATION_FOREIGN_KEY_CHECK_FAILED');
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 42) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE IF NOT EXISTS personal_agent_schedules (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          agent_id TEXT NOT NULL,
          idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 1 AND 128),
          request_sha256 TEXT NOT NULL CHECK(length(request_sha256)=64),
          objective TEXT NOT NULL CHECK(length(objective) BETWEEN 1 AND 10000),
          local_datetime TEXT NOT NULL CHECK(length(local_datetime)=16),
          time_zone TEXT NOT NULL CHECK(length(time_zone) BETWEEN 1 AND 128),
          disambiguation TEXT CHECK(disambiguation IS NULL OR disambiguation IN ('earlier','later')),
          due_at TEXT NOT NULL,
          misfire_policy TEXT NOT NULL CHECK(misfire_policy IN ('run_once','skip')),
          background_allowed INTEGER NOT NULL DEFAULT 0 CHECK(background_allowed IN (0,1)),
          profile_snapshot_json TEXT NOT NULL CHECK(json_valid(profile_snapshot_json)),
          state TEXT NOT NULL CHECK(state IN ('scheduled','promoted','skipped','disabled')),
          task_id TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          promoted_at TEXT,
          UNIQUE(project_id,agent_id,idempotency_key),
          UNIQUE(project_id,task_id),
          FOREIGN KEY(project_id,agent_id) REFERENCES personal_agents(project_id,id) ON DELETE CASCADE,
          FOREIGN KEY(project_id,task_id) REFERENCES tasks(project_id,id) ON DELETE RESTRICT,
          CHECK((state='promoted' AND task_id IS NOT NULL AND promoted_at IS NOT NULL)
            OR (state<>'promoted' AND task_id IS NULL AND promoted_at IS NULL))
        );
        CREATE INDEX IF NOT EXISTS personal_agent_schedules_due ON personal_agent_schedules(state,due_at,id);
        CREATE INDEX IF NOT EXISTS personal_agent_schedules_history ON personal_agent_schedules(project_id,agent_id,created_at DESC,id);
        PRAGMA user_version=43;
      `));
      if (this.db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('PERSONAL_AGENT_SCHEDULE_MIGRATION_FOREIGN_KEY_CHECK_FAILED');
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 43) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE IF NOT EXISTS personal_agent_event_triggers (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          agent_id TEXT NOT NULL,
          idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 1 AND 128),
          request_sha256 TEXT NOT NULL CHECK(length(request_sha256)=64),
          event_type TEXT NOT NULL CHECK(event_type IN ('task.failed','task.blocked')),
          objective TEXT NOT NULL CHECK(length(objective) BETWEEN 1 AND 8000),
          background_allowed INTEGER NOT NULL DEFAULT 0 CHECK(background_allowed IN (0,1)),
          notifications_enabled INTEGER NOT NULL CHECK(notifications_enabled IN (0,1)),
          quiet_hours_start TEXT,
          quiet_hours_end TEXT,
          time_zone TEXT,
          state TEXT NOT NULL CHECK(state IN ('enabled','disabled')),
          last_sequence INTEGER NOT NULL DEFAULT 0 CHECK(last_sequence>=0),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(project_id,agent_id,idempotency_key),
          UNIQUE(project_id,id),
          FOREIGN KEY(project_id,agent_id) REFERENCES personal_agents(project_id,id) ON DELETE CASCADE,
          CHECK((quiet_hours_start IS NULL AND quiet_hours_end IS NULL AND time_zone IS NULL)
            OR (quiet_hours_start IS NOT NULL AND quiet_hours_end IS NOT NULL AND time_zone IS NOT NULL
              AND length(quiet_hours_start)=5 AND length(quiet_hours_end)=5 AND length(time_zone) BETWEEN 1 AND 128))
        );
        CREATE INDEX IF NOT EXISTS personal_agent_event_triggers_cursor
          ON personal_agent_event_triggers(state,project_id,last_sequence,id);
        CREATE INDEX IF NOT EXISTS personal_agent_event_triggers_agent
          ON personal_agent_event_triggers(project_id,agent_id,created_at DESC,id);
        CREATE TABLE IF NOT EXISTS personal_agent_trigger_fires (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          trigger_id TEXT NOT NULL,
          source_event_id TEXT NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
          source_sequence INTEGER NOT NULL CHECK(source_sequence>0),
          source_event_type TEXT NOT NULL CHECK(source_event_type IN ('task.failed','task.blocked')),
          source_task_id TEXT NOT NULL,
          task_id TEXT NOT NULL,
          notification_state TEXT NOT NULL CHECK(notification_state IN ('disabled','pending','delivered','suppressed')),
          notification_due_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(project_id,trigger_id,source_event_id),
          UNIQUE(project_id,task_id),
          FOREIGN KEY(project_id,trigger_id) REFERENCES personal_agent_event_triggers(project_id,id) ON DELETE CASCADE,
          FOREIGN KEY(project_id,task_id) REFERENCES tasks(project_id,id) ON DELETE CASCADE,
          CHECK((notification_state='pending' AND notification_due_at IS NOT NULL)
            OR (notification_state<>'pending' AND notification_due_at IS NULL))
        );
        CREATE INDEX IF NOT EXISTS personal_agent_trigger_fires_notifications
          ON personal_agent_trigger_fires(notification_state,notification_due_at,id);
        CREATE INDEX IF NOT EXISTS personal_agent_trigger_fires_trigger
          ON personal_agent_trigger_fires(project_id,trigger_id,created_at DESC,id);
        PRAGMA user_version=44;
      `));
      if (this.db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('PERSONAL_AGENT_EVENT_TRIGGER_MIGRATION_FOREIGN_KEY_CHECK_FAILED');
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 44) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE IF NOT EXISTS personal_agent_event_trigger_poll_cursor (
          id INTEGER PRIMARY KEY CHECK(id=1),
          last_project_id TEXT NOT NULL,
          last_trigger_id TEXT NOT NULL
        );
        INSERT OR IGNORE INTO personal_agent_event_trigger_poll_cursor(id,last_project_id,last_trigger_id) VALUES(1,'','');
        PRAGMA user_version=45;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 45) {
      const scheduleColumns = new Set((this.db.prepare('PRAGMA table_info(personal_agent_schedules)').all() as Array<{ name: string }>).map(column => column.name));
      this.transaction(() => {
        if (!scheduleColumns.has('recurrence_json')) this.db.exec(`ALTER TABLE personal_agent_schedules ADD COLUMN recurrence_json TEXT
          CHECK(recurrence_json IS NULL OR (json_valid(recurrence_json) AND length(recurrence_json)<=256))`);
        if (!scheduleColumns.has('next_local_datetime')) this.db.exec(`ALTER TABLE personal_agent_schedules ADD COLUMN next_local_datetime TEXT
          CHECK(next_local_datetime IS NULL OR length(next_local_datetime)=16)`);
        if (!scheduleColumns.has('occurrence_index')) this.db.exec(`ALTER TABLE personal_agent_schedules ADD COLUMN occurrence_index INTEGER NOT NULL DEFAULT 0 CHECK(occurrence_index>=0)`);
        this.db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS personal_agent_schedules_project_identity ON personal_agent_schedules(project_id,id);
        CREATE UNIQUE INDEX IF NOT EXISTS tasks_project_identity ON tasks(project_id,id);
        CREATE TABLE IF NOT EXISTS personal_agent_schedule_occurrences (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          schedule_id TEXT NOT NULL,
          occurrence_key TEXT NOT NULL CHECK(length(occurrence_key)=16),
          local_datetime TEXT NOT NULL CHECK(length(local_datetime)=16),
          due_at TEXT,
          state TEXT NOT NULL CHECK(state IN ('promoted','skipped')),
          task_id TEXT,
          created_at TEXT NOT NULL,
          UNIQUE(schedule_id,occurrence_key),
          FOREIGN KEY(project_id,schedule_id) REFERENCES personal_agent_schedules(project_id,id) ON DELETE CASCADE,
          FOREIGN KEY(project_id,task_id) REFERENCES tasks(project_id,id) ON DELETE RESTRICT,
          CHECK((state='promoted' AND task_id IS NOT NULL AND due_at IS NOT NULL)
            OR (state='skipped' AND task_id IS NULL))
        );
        CREATE INDEX IF NOT EXISTS personal_agent_schedule_occurrences_history
          ON personal_agent_schedule_occurrences(project_id,schedule_id,created_at DESC,id);
        CREATE INDEX IF NOT EXISTS personal_agent_schedule_occurrences_task
          ON personal_agent_schedule_occurrences(project_id,task_id);
        PRAGMA user_version=46;
      `);
      });
      if (this.db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('PERSONAL_AGENT_RECURRING_SCHEDULE_MIGRATION_FOREIGN_KEY_CHECK_FAILED');
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 46) {
      const scheduleColumns = new Set((this.db.prepare('PRAGMA table_info(personal_agent_schedules)').all() as Array<{ name: string }>).map(column => column.name));
      const occurrenceColumns = new Set((this.db.prepare('PRAGMA table_info(personal_agent_schedule_occurrences)').all() as Array<{ name: string }>).map(column => column.name));
      this.transaction(() => {
        if (!scheduleColumns.has('terminal_reason')) this.db.exec(`ALTER TABLE personal_agent_schedules ADD COLUMN terminal_reason TEXT
          CHECK(terminal_reason IS NULL OR terminal_reason='date-range-exhausted')`);
        if (!occurrenceColumns.has('coalesced_count')) this.db.exec(`ALTER TABLE personal_agent_schedule_occurrences ADD COLUMN coalesced_count INTEGER NOT NULL DEFAULT 0
          CHECK(coalesced_count>=0)`);
        if (!occurrenceColumns.has('coalesced_through_local_datetime')) this.db.exec(`ALTER TABLE personal_agent_schedule_occurrences ADD COLUMN coalesced_through_local_datetime TEXT
          CHECK(coalesced_through_local_datetime IS NULL OR length(coalesced_through_local_datetime)=16)`);
        this.db.exec('PRAGMA user_version=47');
      });
      if (this.db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('PERSONAL_AGENT_RECURRING_SCHEDULE_HISTORY_MIGRATION_FOREIGN_KEY_CHECK_FAILED');
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 47) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE IF NOT EXISTS tool_effect_outbox (
          effect_id TEXT PRIMARY KEY REFERENCES tool_effects(id) ON DELETE CASCADE,
          state TEXT NOT NULL CHECK(state IN ('pending','dispatching','delivered','uncertain')),
          dispatch_owner TEXT,
          delivery_attempts INTEGER NOT NULL DEFAULT 0 CHECK(delivery_attempts>=0),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          CHECK((state='dispatching' AND dispatch_owner IS NOT NULL) OR state<>'dispatching'),
          CHECK(state='dispatching' OR dispatch_owner IS NULL)
        );
        CREATE INDEX IF NOT EXISTS tool_effect_outbox_state ON tool_effect_outbox(state,updated_at,effect_id);
        PRAGMA user_version=48;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 48) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE project_artifacts (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          conversation_id TEXT NOT NULL,
          source_message_id TEXT NOT NULL,
          name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
          format TEXT NOT NULL CHECK(format='markdown'),
          media_type TEXT NOT NULL CHECK(media_type='text/markdown'),
          byte_length INTEGER NOT NULL CHECK(byte_length BETWEEN 1 AND ${MAX_PROJECT_ARTIFACT_BYTES}),
          sha256 TEXT NOT NULL CHECK(length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
          content BLOB NOT NULL CHECK(length(content)=byte_length),
          idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 1 AND 128),
          created_at TEXT NOT NULL,
          UNIQUE(project_id,idempotency_key),
          UNIQUE(project_id,source_message_id)
        );
        CREATE INDEX project_artifacts_project_created ON project_artifacts(project_id,created_at DESC,id);
        PRAGMA user_version=49;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 49) {
      const artifactColumns = new Set((this.db.prepare('PRAGMA table_info(project_artifacts)').all() as Array<{ name: string }>).map(column => column.name));
      this.transaction(() => {
        if (!artifactColumns.has('current_version')) {
          this.db.exec('ALTER TABLE project_artifacts ADD COLUMN current_version INTEGER NOT NULL DEFAULT 1 CHECK(current_version BETWEEN 1 AND 1000000)');
        }
        if (!artifactColumns.has('updated_at')) this.db.exec("ALTER TABLE project_artifacts ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''");
        this.db.exec(`
          UPDATE project_artifacts SET updated_at=created_at WHERE updated_at='';
          CREATE UNIQUE INDEX IF NOT EXISTS project_artifacts_project_identity ON project_artifacts(project_id,id);
          CREATE TABLE IF NOT EXISTS project_artifact_versions (
            project_id TEXT NOT NULL,
            artifact_id TEXT NOT NULL,
            version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 1000000),
            base_version INTEGER NOT NULL CHECK(base_version BETWEEN 0 AND 1000000),
            base_sha256 TEXT NOT NULL CHECK(length(base_sha256)=64 AND base_sha256 NOT GLOB '*[^0-9a-f]*'),
            byte_length INTEGER NOT NULL CHECK(byte_length BETWEEN 1 AND ${MAX_PROJECT_ARTIFACT_BYTES}),
            sha256 TEXT NOT NULL CHECK(length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
            content BLOB NOT NULL CHECK(length(content)=byte_length),
            idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 1 AND 128),
            created_at TEXT NOT NULL,
            PRIMARY KEY(project_id,artifact_id,version),
            UNIQUE(project_id,artifact_id,idempotency_key),
            FOREIGN KEY(project_id,artifact_id) REFERENCES project_artifacts(project_id,id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS project_artifact_versions_history
            ON project_artifact_versions(project_id,artifact_id,version DESC);
        `);
        const legacyArtifacts = this.db.prepare(`SELECT id,project_id AS projectId,byte_length AS byteLength,
          sha256,content,created_at AS createdAt FROM project_artifacts`).all() as Array<{
          id: string; projectId: string; byteLength: number; sha256: string; content: Uint8Array; createdAt: string;
        }>;
        const insertInitialVersion = this.db.prepare(`INSERT OR IGNORE INTO project_artifact_versions(
          project_id,artifact_id,version,base_version,base_sha256,byte_length,sha256,content,idempotency_key,created_at
        ) VALUES(?,?,1,0,?,?,?,?, 'initial',?)`);
        for (const artifact of legacyArtifacts) {
          const bytes = new Uint8Array(artifact.content);
          const actualSha256 = createHash('sha256').update(bytes).digest('hex');
          if (bytes.byteLength !== artifact.byteLength || actualSha256 !== artifact.sha256) {
            throw new Error('PROJECT_ARTIFACT_VERSION_MIGRATION_CONTENT_CORRUPT');
          }
          try { decodeProjectArtifactContent(bytes); }
          catch { throw new Error('PROJECT_ARTIFACT_VERSION_MIGRATION_CONTENT_CORRUPT'); }
          insertInitialVersion.run(artifact.projectId, artifact.id, artifact.sha256, artifact.byteLength,
            artifact.sha256, bytes, artifact.createdAt);
        }
        this.db.exec('PRAGMA user_version=50');
      });
      if (this.db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('PROJECT_ARTIFACT_VERSION_MIGRATION_FOREIGN_KEY_CHECK_FAILED');
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 50) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE agent_supervisor_run_child_snapshots_v51 (
          run_id TEXT NOT NULL,
          assignment_id TEXT NOT NULL,
          task_state TEXT NOT NULL CHECK(task_state IN ('queued','paused','running','waiting','verifying','completed','failed','blocked','cancelled','recovering')),
          snapshot_at TEXT NOT NULL,
          PRIMARY KEY(run_id,assignment_id),
          FOREIGN KEY(run_id,assignment_id) REFERENCES agent_supervisor_run_children(run_id,assignment_id) ON DELETE CASCADE
        );
        INSERT INTO agent_supervisor_run_child_snapshots_v51(run_id,assignment_id,task_state,snapshot_at)
          SELECT run_id,assignment_id,task_state,snapshot_at FROM agent_supervisor_run_child_snapshots;
        DROP TABLE agent_supervisor_run_child_snapshots;
        ALTER TABLE agent_supervisor_run_child_snapshots_v51 RENAME TO agent_supervisor_run_child_snapshots;
        PRAGMA user_version=51;
      `));
      if (this.db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('TASK_PAUSE_MIGRATION_FOREIGN_KEY_CHECK_FAILED');
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 51) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE IF NOT EXISTS project_instructions (
          project_id TEXT PRIMARY KEY NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          -- SQLite length(TEXT) counts Unicode code points; the BLOB check rejects NUL before length() can truncate there.
          instructions TEXT NOT NULL CHECK(length(instructions)<=${MAX_PROJECT_INSTRUCTIONS_CHARACTERS} AND instr(CAST(instructions AS BLOB), X'00')=0),
          revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 2147483647),
          updated_at TEXT NOT NULL
        );
        PRAGMA user_version=52;
      `));
      if (this.db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('PROJECT_INSTRUCTIONS_MIGRATION_FOREIGN_KEY_CHECK_FAILED');
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 52) {
      this.transaction(() => {
        this.db.exec([
          "CREATE TABLE IF NOT EXISTS agent_questions (",
          "id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, task_id TEXT NOT NULL,",
          "run_revision INTEGER NOT NULL CHECK(run_revision BETWEEN 1 AND 2147483647),",
          "question TEXT NOT NULL CHECK(length(question) BETWEEN 1 AND " + MAX_AGENT_QUESTION_LENGTH + " AND instr(CAST(question AS BLOB), X'00')=0),",
          "state TEXT NOT NULL CHECK(state IN ('open','answered','dismissed')), revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 2147483647),",
          "answer TEXT CHECK(answer IS NULL OR (length(answer) BETWEEN 1 AND " + MAX_AGENT_ANSWER_LENGTH + " AND instr(CAST(answer AS BLOB), X'00')=0)),",
          "idempotency_key TEXT CHECK(idempotency_key IS NULL OR length(idempotency_key) BETWEEN 1 AND 128),",
          "answer_hash TEXT CHECK(answer_hash IS NULL OR (length(answer_hash)=64 AND answer_hash NOT GLOB '*[^0-9a-f]*')),",
          "created_at TEXT NOT NULL, updated_at TEXT NOT NULL, answered_at TEXT, UNIQUE(task_id,run_revision), UNIQUE(project_id,idempotency_key),",
          "FOREIGN KEY(project_id,task_id) REFERENCES tasks(project_id,id) ON DELETE CASCADE,",
          "CHECK((state='open' AND answer IS NULL AND idempotency_key IS NULL AND answer_hash IS NULL AND answered_at IS NULL) OR",
          "(state='answered' AND answer IS NOT NULL AND idempotency_key IS NOT NULL AND answer_hash IS NOT NULL AND answered_at IS NOT NULL) OR",
          "(state='dismissed' AND answer IS NULL AND idempotency_key IS NULL AND answer_hash IS NULL AND answered_at IS NULL))",
          ");",
          "CREATE INDEX IF NOT EXISTS agent_questions_project_created ON agent_questions(project_id,created_at DESC,id DESC);",
          "CREATE UNIQUE INDEX IF NOT EXISTS agent_questions_one_open_per_task ON agent_questions(task_id) WHERE state='open'"
        ].join('\n'));
        this.db.exec('PRAGMA user_version=53');
      });
      if (this.db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('AGENT_QUESTIONS_MIGRATION_FOREIGN_KEY_CHECK_FAILED');
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 53) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE IF NOT EXISTS remote_workers (
          id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL,
          revoked_at TEXT, last_seen_at TEXT, created_at TEXT NOT NULL, UNIQUE(project_id,id)
        );
        CREATE TABLE IF NOT EXISTS remote_jobs (
          id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          request_key TEXT NOT NULL, input TEXT NOT NULL CHECK(length(input) BETWEEN 1 AND 20000),
          state TEXT NOT NULL CHECK(state IN ('queued','leased','completed','review','cancelled')),
          worker_id TEXT, lease_hash TEXT, lease_expires_at TEXT, result TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
          UNIQUE(project_id,request_key),
          FOREIGN KEY(project_id,worker_id) REFERENCES remote_workers(project_id,id),
          CHECK(result IS NULL OR length(result)<=20000)
        );
        CREATE INDEX IF NOT EXISTS remote_jobs_queue ON remote_jobs(project_id,state,created_at);
        PRAGMA user_version=54;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 54) {
      this.transaction(() => {
        const workers = this.db.prepare('PRAGMA table_info(remote_workers)').all() as Array<{ name: string }>;
        const jobs = this.db.prepare('PRAGMA table_info(remote_jobs)').all() as Array<{ name: string }>;
        if (!workers.some(column => column.name === 'capability')) this.db.exec("ALTER TABLE remote_workers ADD COLUMN capability TEXT NOT NULL DEFAULT 'text-summary' CHECK(capability='text-summary')");
        if (!workers.some(column => column.name === 'capacity')) this.db.exec('ALTER TABLE remote_workers ADD COLUMN capacity INTEGER NOT NULL DEFAULT 20000 CHECK(capacity BETWEEN 1 AND 20000)');
        if (!jobs.some(column => column.name === 'required_capacity')) this.db.exec(`
          ALTER TABLE remote_jobs ADD COLUMN required_capacity INTEGER NOT NULL DEFAULT 20000 CHECK(required_capacity BETWEEN 1 AND 20000);
          UPDATE remote_jobs SET required_capacity=length(input);
        `);
        this.db.exec('PRAGMA user_version=55');
      });
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 55) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE IF NOT EXISTS project_privacy_policies (
          project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
          privacy TEXT NOT NULL CHECK(privacy IN ('local-only','cloud-assisted')),
          revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 2147483647), updated_at TEXT NOT NULL
        );
        PRAGMA user_version=56;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 56) {
      this.transaction(() => {
        const columns = new Set((this.db.prepare('PRAGMA table_info(memories)').all() as Array<{ name: string }>).map(column => column.name));
        if (!columns.has('revision')) this.db.exec('ALTER TABLE memories ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 2147483647)');
        if (!columns.has('corrected_at')) this.db.exec('ALTER TABLE memories ADD COLUMN corrected_at TEXT');
        this.db.exec('PRAGMA user_version=57');
      });
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 57) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE IF NOT EXISTS artifact_verifications (
          id TEXT PRIMARY KEY, project_id TEXT NOT NULL, artifact_id TEXT NOT NULL, version INTEGER NOT NULL,
          receipt TEXT NOT NULL CHECK(json_valid(receipt)), checked_at TEXT NOT NULL,
          FOREIGN KEY(project_id,artifact_id,version) REFERENCES project_artifact_versions(project_id,artifact_id,version) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS artifact_verifications_history ON artifact_verifications(project_id,artifact_id,checked_at DESC);
        PRAGMA user_version=58;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 58) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE IF NOT EXISTS knowledge_semantic_indexes (
          project_id TEXT PRIMARY KEY REFERENCES knowledge_roots(project_id) ON DELETE CASCADE,
          generation_id TEXT NOT NULL, model TEXT NOT NULL, digest TEXT NOT NULL,
          dimensions INTEGER NOT NULL CHECK(dimensions BETWEEN 1 AND 8192), indexed_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS knowledge_semantic_chunks (
          project_id TEXT NOT NULL REFERENCES knowledge_semantic_indexes(project_id) ON DELETE CASCADE,
          document_id INTEGER NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
          sha256 TEXT NOT NULL, ordinal INTEGER NOT NULL CHECK(ordinal>=0),
          start_line INTEGER NOT NULL CHECK(start_line>=1), end_line INTEGER NOT NULL CHECK(end_line>=start_line),
          vector BLOB NOT NULL, PRIMARY KEY(project_id,document_id,ordinal)
        );
        PRAGMA user_version=59;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 59) {
      this.transaction(() => this.db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS memories_project_id_unique ON memories(project_id,id);
        CREATE TABLE IF NOT EXISTS memory_semantic_vectors (
          project_id TEXT NOT NULL, memory_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 2147483647),
          content_sha256 TEXT NOT NULL CHECK(length(content_sha256)=64), model TEXT NOT NULL, digest TEXT NOT NULL,
          dimensions INTEGER NOT NULL CHECK(dimensions BETWEEN 1 AND 8192), vector BLOB NOT NULL, indexed_at TEXT NOT NULL,
          PRIMARY KEY(project_id,memory_id), FOREIGN KEY(project_id,memory_id) REFERENCES memories(project_id,id) ON DELETE CASCADE
        );
        CREATE TRIGGER IF NOT EXISTS memory_semantic_invalidate AFTER UPDATE OF content,revision,superseded_by,expires_at,source_message_id,project_id ON memories
        WHEN OLD.content IS NOT NEW.content OR OLD.revision IS NOT NEW.revision OR OLD.superseded_by IS NOT NEW.superseded_by
          OR OLD.expires_at IS NOT NEW.expires_at OR OLD.source_message_id IS NOT NEW.source_message_id OR OLD.project_id IS NOT NEW.project_id
        BEGIN DELETE FROM memory_semantic_vectors WHERE project_id=OLD.project_id AND memory_id=OLD.id; END;
        CREATE TRIGGER IF NOT EXISTS memory_semantic_conversation_privacy AFTER UPDATE OF deleted_at,is_temporary,expires_at ON conversations
        WHEN NEW.deleted_at IS NOT NULL OR NEW.is_temporary=1 OR NEW.expires_at IS NOT NULL
        BEGIN DELETE FROM memory_semantic_vectors WHERE memory_id IN (
          SELECT m.id FROM memories m JOIN messages s ON s.id=m.source_message_id WHERE s.conversation_id=NEW.id
        ); END;
        CREATE TRIGGER IF NOT EXISTS memory_semantic_message_delete BEFORE DELETE ON messages
        BEGIN DELETE FROM memory_semantic_vectors WHERE memory_id IN (SELECT id FROM memories WHERE source_message_id=OLD.id); END;
        PRAGMA user_version=60;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 60) {
      this.transaction(() => {
        const collision = this.db.prepare('SELECT 1 FROM knowledge_documents WHERE id>=4500000000000000 LIMIT 1').get();
        if (collision) throw new Error('RESEARCH_SOURCE_ID_RANGE_CONFLICT');
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS remote_research_sources (
            id INTEGER PRIMARY KEY AUTOINCREMENT CHECK(id>=4500000000000000 AND id<=9007199254740991),
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            url TEXT NOT NULL, title TEXT NOT NULL, sha256 TEXT NOT NULL CHECK(length(sha256)=64),
            content TEXT NOT NULL, byte_length INTEGER NOT NULL CHECK(byte_length BETWEEN 1 AND 800000),
            fetched_at TEXT NOT NULL, modified_at TEXT, UNIQUE(project_id,url,sha256)
          );
          INSERT INTO sqlite_sequence(name,seq) SELECT 'remote_research_sources',4499999999999999
            WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name='remote_research_sources');
          CREATE INDEX IF NOT EXISTS remote_research_project ON remote_research_sources(project_id,id DESC);
          CREATE TRIGGER IF NOT EXISTS knowledge_document_id_range_insert AFTER INSERT ON knowledge_documents
            WHEN NEW.id>=4500000000000000 BEGIN SELECT RAISE(ABORT,'KNOWLEDGE_SOURCE_ID_RANGE'); END;
          CREATE TRIGGER IF NOT EXISTS knowledge_document_id_range_update BEFORE UPDATE OF id ON knowledge_documents
            WHEN NEW.id>=4500000000000000 BEGIN SELECT RAISE(ABORT,'KNOWLEDGE_SOURCE_ID_RANGE'); END;
          PRAGMA user_version=61;
        `);
      });
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 61) {
      this.transaction(() => this.db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS remote_jobs_project_id_unique ON remote_jobs(project_id,id);
        CREATE TABLE IF NOT EXISTS remote_job_reviews (
          project_id TEXT NOT NULL, job_id TEXT NOT NULL, decision TEXT NOT NULL CHECK(decision IN ('cancel','retry')),
          retry_job_id TEXT, reviewed_at TEXT NOT NULL, PRIMARY KEY(project_id,job_id),
          FOREIGN KEY(project_id,job_id) REFERENCES remote_jobs(project_id,id) ON DELETE CASCADE,
          FOREIGN KEY(project_id,retry_job_id) REFERENCES remote_jobs(project_id,id),
          CHECK((decision='retry' AND retry_job_id IS NOT NULL) OR (decision='cancel' AND retry_job_id IS NULL))
        );
        PRAGMA user_version=62;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 62) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE IF NOT EXISTS active_message_search_documents (
          id INTEGER PRIMARY KEY, message_id TEXT NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS active_message_search_project ON active_message_search_documents(project_id);
        CREATE VIRTUAL TABLE IF NOT EXISTS active_message_search_fts USING fts5(content, tokenize='trigram');
        INSERT INTO active_message_search_fts(active_message_search_fts,rank) VALUES('secure-delete',1);
        CREATE TRIGGER IF NOT EXISTS active_message_search_insert AFTER INSERT ON active_message_search_documents BEGIN
          INSERT INTO active_message_search_fts(rowid,content) SELECT NEW.id,content FROM messages WHERE id=NEW.message_id;
        END;
        CREATE TRIGGER IF NOT EXISTS active_message_search_delete AFTER DELETE ON active_message_search_documents BEGIN
          DELETE FROM active_message_search_fts WHERE rowid=OLD.id;
        END;
        CREATE TRIGGER IF NOT EXISTS active_message_search_message_insert AFTER INSERT ON messages BEGIN
          INSERT OR IGNORE INTO active_message_search_documents(message_id,project_id)
          SELECT NEW.id,project_id FROM conversations WHERE id=NEW.conversation_id
            AND archived_at IS NULL AND deleted_at IS NULL AND is_temporary=0;
        END;
        CREATE TRIGGER IF NOT EXISTS active_message_search_message_update AFTER UPDATE OF content,conversation_id ON messages BEGIN
          DELETE FROM active_message_search_documents WHERE message_id=OLD.id;
          INSERT OR IGNORE INTO active_message_search_documents(message_id,project_id)
          SELECT NEW.id,project_id FROM conversations WHERE id=NEW.conversation_id
            AND archived_at IS NULL AND deleted_at IS NULL AND is_temporary=0;
        END;
        CREATE TRIGGER IF NOT EXISTS active_message_search_conversation_update
          AFTER UPDATE OF archived_at,deleted_at,is_temporary,project_id ON conversations BEGIN
          DELETE FROM active_message_search_documents WHERE message_id IN (SELECT id FROM messages WHERE conversation_id=OLD.id);
          INSERT OR IGNORE INTO active_message_search_documents(message_id,project_id)
          SELECT id,NEW.project_id FROM messages WHERE conversation_id=NEW.id
            AND NEW.archived_at IS NULL AND NEW.deleted_at IS NULL AND NEW.is_temporary=0;
        END;
        INSERT OR IGNORE INTO active_message_search_documents(message_id,project_id)
          SELECT m.id,c.project_id FROM messages m JOIN conversations c ON c.id=m.conversation_id
          WHERE c.archived_at IS NULL AND c.deleted_at IS NULL AND c.is_temporary=0;
        PRAGMA user_version=63;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 63) {
      this.transaction(() => {
        const columns = new Set((this.db.prepare('PRAGMA table_info(remote_research_sources)').all() as Array<{ name: string }>).map(column => column.name));
        const hasDate = columns.has('published_at'), hasBasis = columns.has('publication_basis');
        if (hasDate !== hasBasis) throw new Error('RESEARCH_PUBLICATION_SCHEMA_INCONSISTENT');
        // Recovery fixtures may retain the complete newer table when replaying an older migration.
        if (hasDate) {
          const definition = String(this.db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='remote_research_sources'").get()?.sql ?? '')
            .replace(/\s+/gu, '').toLowerCase();
          const expected = "publication_basistextnotnulldefault'unknown'check(publication_basisin('unknown','publisher-meta','article-jsonld'))" +
            "check((publication_basis='unknown'andpublished_atisnull)or(publication_basis<>'unknown'andpublished_atisnotnull))";
          if (!definition.includes(expected)) throw new Error('RESEARCH_PUBLICATION_SCHEMA_INCONSISTENT');
          this.db.exec('PRAGMA user_version=64');
        }
        else this.db.exec(RESEARCH_PUBLICATION_MIGRATION);
      });
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 64) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE IF NOT EXISTS project_model_preferences (
          project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
          provider_id TEXT,
          model_id TEXT,
          revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 2147483647),
          updated_at TEXT NOT NULL,
          CHECK((provider_id IS NULL AND model_id IS NULL) OR
            (provider_id IS NOT NULL AND model_id IS NOT NULL AND length(provider_id) BETWEEN 1 AND 128 AND
             length(model_id) BETWEEN 1 AND 256 AND instr(provider_id, char(0))=0 AND instr(model_id, char(0))=0))
        );
        PRAGMA user_version=65;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 65) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE IF NOT EXISTS project_permissions (
          project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
          workspace_writes TEXT NOT NULL CHECK(workspace_writes IN ('approval-required','disabled')),
          terminal TEXT NOT NULL CHECK(terminal IN ('enabled','disabled')),
          revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 2147483647),
          updated_at TEXT NOT NULL
        );
        PRAGMA user_version=66;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 66) {
      this.transaction(() => this.db.exec(`
        CREATE TABLE IF NOT EXISTS project_execution_settings (
          project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
          max_steps INTEGER NOT NULL CHECK(max_steps BETWEEN 1 AND 12),
          revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 2147483647),
          updated_at TEXT NOT NULL
        );
        PRAGMA user_version=67;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 67) {
      this.transaction(() => {
        this.db.exec(projectRepositoryBindingMigration);
        this.db.exec('PRAGMA user_version=68');
      });
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 68) {
      this.transaction(() => {
        const columns = new Set((this.db.prepare('PRAGMA table_info(task_plan_step_runs)').all() as Array<{ name: string }>).map(row => row.name));
        if (columns.has('milestone_evidence_json') !== columns.has('reused_from_revision')) {
          throw new Error('PLAN_MILESTONE_MIGRATION_INCOMPLETE');
        }
        if (!columns.has('milestone_evidence_json')) this.db.exec('ALTER TABLE task_plan_step_runs ADD COLUMN milestone_evidence_json TEXT');
        if (!columns.has('reused_from_revision')) this.db.exec('ALTER TABLE task_plan_step_runs ADD COLUMN reused_from_revision INTEGER');
        this.db.exec('PRAGMA user_version=69');
      });
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 69) {
      this.transaction(() => {
        const columns = new Set((this.db.prepare('PRAGMA table_info(task_plan_step_runs)').all() as Array<{ name: string }>).map(row => row.name));
        if (!columns.has('execution_evidence_json')) this.db.exec('ALTER TABLE task_plan_step_runs ADD COLUMN execution_evidence_json TEXT');
        this.db.exec('PRAGMA user_version=70');
      });
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 70) {
      this.transaction(() => this.db.exec(RESEARCH_REPORT_MIGRATION));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 71) {
      this.transaction(() => migrateResearchReportIdempotency(this.db));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 72) {
      this.transaction(() => migrateRemoteCompletions(this.db));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 73) {
      this.transaction(() => this.db.exec(KNOWLEDGE_REFRESH_MIGRATION));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 74) {
      this.transaction(() => migrateRemoteCancellations(this.db));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 75) {
      this.transaction(() => this.db.exec(NOTIFICATION_RECEIPT_MIGRATION));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 76) {
      this.transaction(() => this.db.exec(NOTIFICATION_CLEANUP_MIGRATION));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 77) {
      this.transaction(() => this.db.exec(MEMORY_RETRIEVAL_MIGRATION));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 78) {
      this.transaction(() => this.db.exec(`
        CREATE INDEX IF NOT EXISTS knowledge_documents_content_paths
          ON knowledge_documents(project_id,sha256,relative_path,id);
        PRAGMA user_version=79;
      `));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 79) {
      this.transaction(() => this.db.exec(`CREATE TABLE IF NOT EXISTS message_model_provenance (
        message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
        provider_id TEXT NOT NULL, model_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('local','cloud-gateway'))
      ); PRAGMA user_version=80;`));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 80) {
      this.transaction(() => {
        for (const table of ['patch_proposals', 'approvals']) {
          const columns = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
          if (!columns.some(column => column.name === 'instruction_fingerprint')) this.db.exec(`ALTER TABLE ${table} ADD COLUMN instruction_fingerprint TEXT`);
        }
        this.db.exec('PRAGMA user_version=81');
      });
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 81) {
      this.transaction(() => {
        const columns = this.db.prepare('PRAGMA table_info(approvals)').all() as Array<{ name: string }>;
        if (!columns.some(column => column.name === 'patch_proposal_id')) this.db.exec('ALTER TABLE approvals ADD COLUMN patch_proposal_id TEXT');
        this.db.exec('PRAGMA user_version=82');
      });
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 82) {
      this.transaction(() => {
        const columns = this.db.prepare('PRAGMA table_info(patch_proposals)').all() as Array<{ name: string }>;
        for (const [name, type] of [['operation_token', 'TEXT'], ['operation_pid', 'INTEGER'], ['operation_settled', 'INTEGER']]) {
          if (!columns.some(column => column.name === name)) this.db.exec(`ALTER TABLE patch_proposals ADD COLUMN ${name} ${type}`);
        }
        this.db.exec('PRAGMA user_version=83');
      });
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 83) {
      this.transaction(() => {
        this.db.exec(`CREATE TABLE IF NOT EXISTS task_workspace_requirements (
          task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          workspace_path TEXT NOT NULL, device_id TEXT NOT NULL, inode_id TEXT NOT NULL,
          parent_task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE
        );
        INSERT OR IGNORE INTO task_workspace_requirements(task_id,project_id,workspace_path,device_id,inode_id)
          SELECT b.task_id,b.project_id,b.workspace_path,b.device_id,b.inode_id FROM task_workspace_bindings b
          WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.scope_id=b.project_id AND e.type='task.follow-up-created'
            AND json_extract(e.payload,'$.taskId')=b.task_id);
        WITH RECURSIVE inherited(task_id,project_id,workspace_path,device_id,inode_id,parent_id) AS (
          SELECT task_id,project_id,workspace_path,device_id,inode_id,parent_task_id FROM task_workspace_requirements
          UNION
          SELECT t.id,t.project_id,'','','',NULL FROM tasks t WHERE EXISTS (
            SELECT 1 FROM events e WHERE e.scope_id=t.project_id AND e.type='task.execution-bound' AND json_extract(e.payload,'$.taskId')=t.id
          ) AND NOT EXISTS (SELECT 1 FROM task_workspace_requirements r WHERE r.task_id=t.id)
            AND NOT EXISTS (SELECT 1 FROM events e WHERE e.scope_id=t.project_id AND e.type='task.follow-up-created'
              AND json_extract(e.payload,'$.taskId')=t.id)
          UNION
          SELECT json_extract(e.payload,'$.taskId'),r.project_id,r.workspace_path,r.device_id,r.inode_id,r.task_id
          FROM inherited r JOIN events e ON e.scope_id=r.project_id AND e.type='task.follow-up-created'
            AND json_extract(e.payload,'$.parentTaskId')=r.task_id
          JOIN tasks t ON t.id=json_extract(e.payload,'$.taskId') AND t.project_id=r.project_id
        ) INSERT OR IGNORE INTO task_workspace_requirements(task_id,project_id,workspace_path,device_id,inode_id,parent_task_id)
          SELECT task_id,project_id,workspace_path,device_id,inode_id,parent_id FROM inherited WHERE parent_id IS NOT NULL;
        UPDATE task_workspace_requirements SET parent_task_id=(SELECT json_extract(e.payload,'$.parentTaskId') FROM events e
          WHERE e.scope_id=task_workspace_requirements.project_id AND e.type='task.follow-up-created'
            AND json_extract(e.payload,'$.taskId')=task_workspace_requirements.task_id ORDER BY e.sequence DESC LIMIT 1)
          WHERE EXISTS (SELECT 1 FROM events e WHERE e.scope_id=task_workspace_requirements.project_id
            AND e.type='task.follow-up-created' AND json_extract(e.payload,'$.taskId')=task_workspace_requirements.task_id);
        PRAGMA user_version=84;`);
      });
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 84) {
      this.transaction(() => migrateRemoteClaims(this.db));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 85) {
      this.transaction(() => {
        const hasType = (table: 'remote_workers' | 'remote_jobs') =>
          (this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some(column => column.name === 'work_type');
        for (const table of ['remote_workers', 'remote_jobs'] as const) {
          if (!hasType(table)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN work_type TEXT NOT NULL DEFAULT 'text-summary' CHECK(work_type IN ('text-summary','numeric-stats'))`);
        }
        this.db.exec(`CREATE INDEX IF NOT EXISTS remote_jobs_capability_queue ON remote_jobs(project_id,work_type,state,created_at);
          PRAGMA user_version=86;`);
      });
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 86) {
      migrateAuthoredArtifacts(this.db);
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 87) {
      this.transaction(() => { this.db.exec(PROJECT_IMAGE_ASSET_MIGRATION + ' PRAGMA user_version=88;'); });
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 88) {
      this.transaction(() => {
        const columns = new Set(this.db.prepare('PRAGMA table_info(patch_proposals)').all().map(row => String(row.name)));
        if (!columns.has('operation')) this.db.exec("ALTER TABLE patch_proposals ADD COLUMN operation TEXT NOT NULL DEFAULT 'replace' CHECK(operation IN ('replace','create'))");
        if (!columns.has('created_identity')) this.db.exec('ALTER TABLE patch_proposals ADD COLUMN created_identity TEXT');
        this.db.exec('PRAGMA user_version=89');
      });
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 89) {
      this.transaction(() => this.db.exec(PERSONAL_AGENT_MEMORY_MIGRATION));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 90) {
      this.transaction(() => this.db.exec(`CREATE INDEX IF NOT EXISTS agent_assignments_activity_order
        ON agent_assignments(project_id,created_at DESC,id DESC); PRAGMA user_version=91;`));
    }
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) === 91) {
      this.transaction(() => migrateMemoryForgetting(this.db));
    }
  }

  private recoverTerminalSessions(): void {
    this.transaction(() => {
      const rows = this.db.prepare(`SELECT id,project_id,owner_id FROM terminal_sessions
        WHERE state IN ('starting','running') AND owner_id<>?`).all(this.terminalSessionOwnerId) as Array<{ id: string; project_id: string; owner_id: string }>;
      const update = this.db.prepare(`UPDATE terminal_sessions SET state='interrupted',updated_at=?
        WHERE id=? AND owner_id=? AND state IN ('starting','running')`);
      const lastSequence = this.db.prepare('SELECT COALESCE(MAX(sequence),0) AS sequence FROM terminal_session_events WHERE session_id=?');
      const addEvent = this.db.prepare(`INSERT INTO terminal_session_events(session_id,sequence,stream,text,at) VALUES(?,?,'state',?,?)`);
      const now = new Date().toISOString();
      for (const row of rows) {
        update.run(now, row.id, row.owner_id);
        const sequence = Number((lastSequence.get(row.id) as { sequence: number }).sequence) + 1;
        addEvent.run(row.id, sequence, 'INTERRUPTED_AFTER_RESTART', now);
        this.event(row.project_id, 'terminal.session-interrupted', { id: row.id, reason: 'process-restart' });
      }
    });
  }

  private transaction<T>(run: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = run(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  private readTransaction<T>(run: () => T): T {
    this.db.exec('BEGIN');
    try { const result = run(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  private event(scopeId: string, type: string, payload: unknown): void {
    this.db.prepare('INSERT INTO events(id,scope_id,type,payload,created_at) VALUES(?,?,?,?,?)')
      .run(randomUUID(), scopeId, type, serializeSafeTelemetry(payload), new Date().toISOString());
    // Transactions are synchronous. Waiters resume after the current transaction
    // commits; a rollback only causes an extra empty read.
    this.projectEventNotifier.notify(scopeId);
  }

  /** Image bytes and titles stay out of the activity stream. */
  recordProjectImageActivity(projectId: string, action: 'created' | 'deleted', id: string): void {
    this.event(projectId, `image-asset.${action}`, { id });
  }

  /** Record only the outcome of an opt-in local knowledge refresh. */
  recordKnowledgeRefreshActivity(projectId: string, outcome: 'enabled' | 'disabled' | 'root-revoked' | 'retrying' | 'recovered' | 'ready'): void {
    if (!this.getProject(projectId) || !['enabled', 'disabled', 'root-revoked', 'retrying', 'recovered', 'ready'].includes(outcome)) return;
    this.event(projectId, `knowledge.refresh-${outcome}`, {});
  }

  revokeKnowledgeRefreshApproval(projectId: string, outcome: 'disabled' | 'root-revoked', approvalId?: string): boolean {
    return this.transaction(() => {
      const removed = approvalId === undefined
        ? this.db.prepare('DELETE FROM knowledge_refresh_approvals WHERE project_id=?').run(projectId)
        : this.db.prepare('DELETE FROM knowledge_refresh_approvals WHERE project_id=? AND approval_id=?').run(projectId, approvalId);
      if (removed.changes) this.recordKnowledgeRefreshActivity(projectId, outcome);
      return Boolean(removed.changes);
    });
  }

  /** Persist bounded numeric MCP progress for the exact running project task. */
  recordMcpProgress(projectId: string, taskId: string, progress: number, total?: number): void {
    if (!Number.isFinite(progress) || progress < 0 || progress > 1e12 ||
        (total !== undefined && (!Number.isFinite(total) || total < progress || total > 1e12))) return;
    this.transaction(() => {
      if (this.getTask(projectId, taskId)?.state !== 'running') return;
      this.event(projectId, 'mcp.progress', { taskId, progress, ...(total === undefined ? {} : { total }) });
    });
  }

  recordWorkspaceEvidence(projectId: string, evidence: WorkspaceEvidence): void {
    if (!this.getTask(projectId, evidence.taskId)) throw new Error('TASK_NOT_FOUND');
    this.transaction(() => {
      this.event(evidence.taskId, 'workspace.verification-evidence', evidence);
      this.db.prepare(`DELETE FROM events WHERE scope_id=? AND type='workspace.verification-evidence' AND sequence NOT IN
        (SELECT sequence FROM events WHERE scope_id=? AND type='workspace.verification-evidence' ORDER BY sequence DESC LIMIT 30)`)
        .run(evidence.taskId, evidence.taskId);
    });
  }

  workspaceEvidence(projectId: string, taskId: string): WorkspaceEvidence[] {
    if (!this.getTask(projectId, taskId)) throw new Error('TASK_NOT_FOUND');
    const rows = this.db.prepare(`SELECT payload FROM events WHERE scope_id=? AND type='workspace.verification-evidence'
      ORDER BY sequence DESC LIMIT 30`).all(taskId) as Array<{ payload: string }>;
    return rows.map(row => JSON.parse(row.payload) as WorkspaceEvidence);
  }

  recordTerminalRun(projectId: string, command: string, result: CommandResult): void {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    const { exitCode, durationMs, timedOut, cancelled, outputTruncated, terminationUncertain } = result;
    this.event(projectId, 'terminal.completed', { command, exitCode, durationMs, timedOut, cancelled, outputTruncated,
      terminationUncertain, outcome: terminalOutcome(result) });
  }

  recordIsolatedCleanupUncertain(projectId: string, taskId: string, containerName: string): void {
    if (!this.getTask(projectId, taskId) || !/^echa-test-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(containerName)) throw new Error('INVALID_CLEANUP_REFERENCE');
    this.event(projectId, 'workspace.cleanup-uncertain', { taskId, containerName });
  }

  recordMcpToolEvent(projectId: string, name: string, outcome: 'succeeded' | 'failed'): void {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    this.event(projectId, 'mcp.tool-call', { name, outcome });
  }

  recordBrowserActivity(projectId: string, taskId: string,
    type: 'browser.access-enabled' | 'browser.page-opened' | 'browser.page-read' | 'browser.accessibility-read' | 'browser.screenshot-consent' |
      'browser.child-frames-listed' | 'browser.child-frame-read' | 'browser.open-shadow-observation' | 'browser.open-shadow-read' |
      'browser.javascript-dialog' | 'browser.session-lost' |
      'browser.screenshot-captured' | 'browser.screenshot-analysis' | 'browser.form-approved' | 'browser.form-submitted' |
      'browser.link-approved' | 'browser.link-navigated' | 'browser.file-upload-approved' | 'browser.file-uploaded' |
      'browser.file-download-approved' | 'browser.file-downloaded',
    outcome: 'granted' | 'succeeded' | 'failed' | 'cancelled' | 'uncertain',
    metadata?: { dialogType: 'alert' | 'confirm' | 'prompt' | 'beforeunload' | 'unknown' }): void {
    if (!this.getTask(projectId, taskId)) throw new Error('TASK_NOT_FOUND');
    const validDialogType = metadata !== undefined &&
      (metadata.dialogType === 'alert' || metadata.dialogType === 'confirm' || metadata.dialogType === 'prompt' ||
        metadata.dialogType === 'beforeunload' || metadata.dialogType === 'unknown');
    if (type === 'browser.javascript-dialog' ? !validDialogType || outcome === 'granted' || outcome === 'uncertain'
      : metadata !== undefined) throw new Error('INVALID_BROWSER_ACTIVITY');
    if (type === 'browser.session-lost' && outcome !== 'failed') throw new Error('INVALID_BROWSER_ACTIVITY');
    if ((type === 'browser.access-enabled' || type === 'browser.screenshot-consent' || type === 'browser.form-approved' ||
      type === 'browser.link-approved' || type === 'browser.file-upload-approved' || type === 'browser.file-download-approved')
      ? outcome !== 'granted' : outcome === 'granted') {
      throw new Error('INVALID_BROWSER_ACTIVITY');
    }
    if (outcome === 'uncertain' && type !== 'browser.form-submitted' && type !== 'browser.link-navigated' &&
        type !== 'browser.file-uploaded' && type !== 'browser.file-downloaded') throw new Error('INVALID_BROWSER_ACTIVITY');
    this.event(projectId, type, { taskId, outcome, ...(metadata ? { dialogType: metadata.dialogType } : {}) });
  }

  recordWindowsUiaActionEvent(projectId: string, action: 'set-value' | 'invoke' | 'toggle' | 'select' | 'capture', outcome: 'approved' | 'revoked' | 'succeeded' | 'failed' | 'outcome-unknown' | 'cancelled'): void {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    this.event(projectId, 'computer.uia-action', { action, outcome });
  }

  recordTerminalSessionEvent(projectId: string, type: 'terminal.session-started' | 'terminal.session-stopped', sessionId: string, command?: string): void {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    this.event(projectId, type, { id: sessionId, ...(command ? { command } : {}) });
  }

  createTerminalSession(projectId: string, input: { id: string; command: string; cwd: string; ownerId: string }): void {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    if (![input.id, input.command, input.cwd, input.ownerId].every(value => typeof value === 'string' && value.length > 0 && value.length <= 4096)) throw new Error('INVALID_TERMINAL_SESSION');
    const now = new Date().toISOString();
    this.transaction(() => {
      this.pruneTerminalSessions(now);
      this.db.prepare(`INSERT INTO terminal_sessions(id,project_id,command,cwd,state,exit_code,signal,output_truncated,owner_id,created_at,updated_at)
        VALUES(?,?,?,?,'starting',NULL,NULL,0,?,?,?)`).run(input.id, projectId, input.command, input.cwd, input.ownerId, now, now);
      this.event(projectId, 'terminal.session-started', { id: input.id, command: input.command });
    });
  }

  setTerminalSessionState(projectId: string, id: string, ownerId: string, state: Exclude<TerminalSessionState, 'starting'>,
    result: { exitCode: number | null; signal: string | null; outputTruncated: boolean }, event?: TerminalSessionEvent): void {
    const now = new Date().toISOString();
    this.transaction(() => {
      const updated = this.db.prepare(`UPDATE terminal_sessions SET state=?,exit_code=?,signal=?,output_truncated=?,updated_at=?
        WHERE id=? AND project_id=? AND owner_id=? AND state IN ('starting','running')`)
        .run(state, result.exitCode, result.signal, result.outputTruncated ? 1 : 0, event?.at ?? now, id, projectId, ownerId);
      if (Number(updated.changes) !== 1) throw new Error('SESSION_STATE_CONFLICT');
      if (event) {
        if (!Number.isSafeInteger(event.sequence) || event.sequence < 1 || event.sequence > 4096 || event.stream !== 'state' || typeof event.text !== 'string' ||
            Buffer.byteLength(event.text, 'utf8') > 4096 || !Number.isFinite(Date.parse(event.at))) throw new Error('INVALID_TERMINAL_SESSION_EVENT');
        this.db.prepare(`INSERT INTO terminal_session_events(session_id,sequence,stream,text,at) VALUES(?,?,'state',?,?)`)
          .run(id, event.sequence, event.text, event.at);
      }
      const type = state === 'interrupted' ? 'terminal.session-interrupted' : state === 'running' ? 'terminal.session-running' : 'terminal.session-finished';
      this.event(projectId, type, { id, state, exitCode: result.exitCode, signal: result.signal });
      if (state === 'exited' || state === 'interrupted' || state === 'failed') this.pruneTerminalSessions(event?.at ?? now);
    });
  }

  private pruneTerminalSessions(now: string): void {
    const expiredBefore = new Date(Date.parse(now) - 30 * 24 * 60 * 60_000).toISOString();
    this.db.prepare(`DELETE FROM terminal_sessions WHERE state IN ('exited','interrupted','failed') AND updated_at<?`).run(expiredBefore);
    this.db.exec(`DELETE FROM terminal_sessions WHERE id IN (
      SELECT id FROM terminal_sessions WHERE state IN ('exited','interrupted','failed')
      ORDER BY updated_at DESC LIMIT -1 OFFSET 250
    )`);
  }

  appendTerminalSessionEvent(projectId: string, id: string, event: TerminalSessionEvent): void {
    if (!Number.isSafeInteger(event.sequence) || event.sequence < 1 || event.sequence > 4096 || !['stdout', 'stderr', 'state'].includes(event.stream) ||
        typeof event.text !== 'string' || Buffer.byteLength(event.text, 'utf8') > 1_048_576 || !Number.isFinite(Date.parse(event.at))) throw new Error('INVALID_TERMINAL_SESSION_EVENT');
    this.transaction(() => {
      const session = this.db.prepare(`SELECT state FROM terminal_sessions WHERE id=? AND project_id=?`).get(id, projectId) as { state: TerminalSessionState } | undefined;
      if (!session || !['starting', 'running'].includes(session.state)) throw new Error('SESSION_NOT_RUNNING');
      this.db.prepare(`INSERT INTO terminal_session_events(session_id,sequence,stream,text,at) VALUES(?,?,?,?,?)`)
        .run(id, event.sequence, event.stream, event.text, event.at);
      this.db.prepare('UPDATE terminal_sessions SET updated_at=? WHERE id=? AND project_id=?').run(event.at, id, projectId);
    });
  }

  getTerminalSession(projectId: string, id: string, after = 0): TerminalSessionRecord | undefined {
    if (!Number.isSafeInteger(after) || after < 0) throw new Error('INVALID_CURSOR');
    const row = this.db.prepare(`SELECT id,project_id,command,cwd,state,exit_code,signal,output_truncated,created_at,updated_at
      FROM terminal_sessions WHERE id=? AND project_id=?`).get(id, projectId) as {
      id: string; project_id: string; command: string; cwd: string; state: TerminalSessionState; exit_code: number | null;
      signal: string | null; output_truncated: number; created_at: string; updated_at: string;
    } | undefined;
    if (!row) return undefined;
    const events = this.db.prepare(`SELECT sequence,stream,text,at FROM terminal_session_events
      WHERE session_id=? AND sequence>? ORDER BY sequence LIMIT 4096`).all(id, after) as TerminalSessionEvent[];
    return { id: row.id, projectId: row.project_id, command: row.command, cwd: row.cwd, state: row.state,
      exitCode: row.exit_code, signal: row.signal, outputTruncated: Boolean(row.output_truncated),
      createdAt: row.created_at, updatedAt: row.updated_at, events };
  }

  listTerminalSessions(projectId: string, limit = 20): TerminalSessionSummary[] | undefined {
    if (!this.getProject(projectId)) return undefined;
    const boundedLimit = Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : 20, 50));
    const rows = this.db.prepare(`SELECT s.id,s.project_id,s.command,s.cwd,s.state,s.exit_code,s.signal,s.output_truncated,
      s.created_at,s.updated_at,COUNT(e.sequence) AS event_count FROM terminal_sessions s
      LEFT JOIN terminal_session_events e ON e.session_id=s.id WHERE s.project_id=?
      GROUP BY s.id ORDER BY s.created_at DESC LIMIT ?`).all(projectId, boundedLimit) as Array<{
        id: string; project_id: string; command: string; cwd: string; state: TerminalSessionState; exit_code: number | null;
        signal: string | null; output_truncated: number; created_at: string; updated_at: string; event_count: number;
      }>;
    return rows.map(row => ({ id: row.id, projectId: row.project_id, command: row.command, cwd: row.cwd,
      state: row.state, exitCode: row.exit_code, signal: row.signal, outputTruncated: Boolean(row.output_truncated),
      createdAt: row.created_at, updatedAt: row.updated_at, eventCount: Number(row.event_count) }));
  }

  createTerminalApproval(projectId: string, command: string, cwd: string, expiresAt: string): string {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    if (!Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now()) throw new Error('INVALID_EXPIRY');
    return this.transaction(() => {
      const id = randomUUID();
      this.db.prepare('INSERT INTO terminal_approvals(id,project_id,command,cwd,expires_at,created_at) VALUES(?,?,?,?,?,?)')
        .run(id, projectId, command, cwd, expiresAt, new Date().toISOString());
      this.event(projectId, 'terminal.approved', { id, command, cwd, expiresAt });
      return id;
    });
  }

  consumeTerminalApproval(projectId: string, approvalId: string, command: string, cwd: string): boolean {
    return this.transaction(() => {
      const result = this.db.prepare(`UPDATE terminal_approvals SET used_at=? WHERE id=? AND project_id=? AND command=? AND cwd=?
        AND used_at IS NULL AND expires_at>?`).run(new Date().toISOString(), approvalId, projectId, command, cwd, new Date().toISOString());
      if (Number(result.changes) !== 1) return false;
      this.event(projectId, 'terminal.approval-consumed', { id: approvalId, command, cwd });
      return true;
    });
  }

  createProject(name: string): Project {
    const project = { id: randomUUID(), name, createdAt: new Date().toISOString() };
    return this.transaction(() => {
      this.db.prepare('INSERT INTO projects VALUES(?,?,?)').run(project.id, project.name, project.createdAt);
      this.event(project.id, 'project.created', project);
      return project;
    });
  }

  listProjects(): Project[] {
    return (this.db.prepare('SELECT id,name,created_at AS createdAt FROM projects ORDER BY created_at DESC').all() as Project[]);
  }

  getProject(id: string): Project | undefined {
    return this.db.prepare('SELECT id,name,created_at AS createdAt FROM projects WHERE id=?').get(id) as Project | undefined;
  }

  /** A portable, scoped data export. Deliberately excludes operational credentials and file paths. */
  exportProject(projectId: string) {
    return this.readTransaction(() => {
      const project = this.getProject(projectId);
      if (!project) return undefined;
      const result = {
        schemaVersion: 1, exportedAt: new Date().toISOString(), project,
        privacy: this.getProjectPrivacyPolicy(projectId),
        instructions: this.getProjectInstructions(projectId),
        conversations: [] as Record<string, unknown>[], messages: [] as Record<string, unknown>[],
        memories: [] as Record<string, unknown>[], tasks: [] as Record<string, unknown>[],
        artifacts: [] as Record<string, unknown>[], imageAssets: [] as Record<string, unknown>[], knowledgeSources: [] as Record<string, unknown>[],
        researchReports: [] as Record<string, unknown>[],
        personalAgents: [] as Record<string, unknown>[], personalAgentMemory: [] as Record<string, unknown>[], taskLinks: [] as Record<string, unknown>[],
        agentTaskLinks: [] as Record<string, unknown>[], attachments: [] as Record<string, unknown>[],
        history: [] as Record<string, unknown>[], artifactVersions: [] as Record<string, unknown>[],
        personalAgentSchedules: [] as Record<string, unknown>[], personalAgentTriggers: [] as Record<string, unknown>[],
        personalAgentOccurrences: [] as Record<string, unknown>[], personalAgentTriggerFires: [] as Record<string, unknown>[],
        conversationLinks: [] as Record<string, unknown>[], messageCitations: [] as Record<string, unknown>[],
        messageFeedback: [] as Record<string, unknown>[], messageAttachmentLinks: [] as Record<string, unknown>[],
        settings: { model: getProjectModelPreference(this.db, projectId), permissions: getProjectPermissions(this.db, projectId),
          execution: getProjectExecutionSettings(this.db, projectId), repository: getProjectRepositoryBinding(this.db, projectId) }
      };
      // Every query has an explicit projection. Temporary and trashed conversations
      // remain outside portable exports, as do their messages and derived memories.
      const selections = [
        ['conversations', `SELECT id,title,created_at AS createdAt,archived_at AS archivedAt,mode
          FROM conversations WHERE project_id=? AND is_temporary=0 AND deleted_at IS NULL ORDER BY created_at,id`],
        ['messages', `SELECT m.id,m.conversation_id AS conversationId,m.role,
          CASE WHEN length(CAST(m.content AS BLOB))<=${MAX_PROJECT_EXPORT_BYTES} THEN m.content END AS content,
          m.created_at AS createdAt FROM messages m JOIN conversations c ON c.id=m.conversation_id
          WHERE c.project_id=? AND c.is_temporary=0 AND c.deleted_at IS NULL ORDER BY m.created_at,m.id`],
        ['memories', `SELECT id,CASE WHEN length(CAST(content AS BLOB))<=${MAX_PROJECT_EXPORT_BYTES} THEN content END AS content,
          memory_type AS memoryType,confidence,CASE WHEN EXISTS(
            SELECT 1 FROM messages m JOIN conversations c ON c.id=m.conversation_id
            WHERE m.id=memories.source_message_id AND c.project_id=memories.project_id
              AND c.is_temporary=0 AND c.deleted_at IS NULL) THEN source_message_id END AS sourceMessageId,
          expires_at AS expiresAt,created_at AS createdAt,updated_at AS updatedAt,revision,corrected_at AS correctedAt FROM memories
          WHERE project_id=? AND superseded_by IS NULL AND (expires_at IS NULL OR expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
          AND NOT EXISTS(SELECT 1 FROM messages m JOIN conversations c ON c.id=m.conversation_id
            WHERE m.id=memories.source_message_id AND (c.is_temporary=1 OR c.deleted_at IS NOT NULL))
          ORDER BY created_at,id`],
        ['tasks', `SELECT t.id,t.objective,t.state,t.revision,t.created_at AS createdAt,t.updated_at AS updatedAt
          FROM tasks t WHERE t.project_id=? AND NOT EXISTS(SELECT 1 FROM conversation_tasks ct
            JOIN conversations c ON c.id=ct.conversation_id WHERE ct.task_id=t.id AND (c.is_temporary=1 OR c.deleted_at IS NOT NULL))
          ORDER BY t.created_at,t.id`],
        ['artifacts', `SELECT a.id,a.name,a.format,a.media_type AS mediaType,a.byte_length AS byteLength,a.sha256,
          a.current_version AS version,CASE WHEN length(a.content)<=${MAX_PROJECT_EXPORT_BYTES} THEN CAST(a.content AS TEXT) END AS content,
      a.created_at AS createdAt,a.updated_at AS updatedAt FROM project_artifacts a WHERE a.project_id=?
          AND ${visibleArtifactSource('a')} ORDER BY a.created_at,a.id`],
        ['artifactVersions', `SELECT v.artifact_id AS artifactId,v.version,v.base_version AS baseVersion,v.base_sha256 AS baseSha256,
          v.byte_length AS byteLength,v.sha256,CASE WHEN length(v.content)<=${MAX_PROJECT_EXPORT_BYTES} THEN CAST(v.content AS TEXT) END AS content,
          v.created_at AS createdAt FROM project_artifact_versions v JOIN project_artifacts a ON a.id=v.artifact_id AND a.project_id=v.project_id
          WHERE v.project_id=? AND ${visibleArtifactSource('a')} ORDER BY v.artifact_id,v.version`],
        ['knowledgeSources', `SELECT CAST(id AS TEXT) AS sourceId,sha256,byte_length AS byteLength,
          modified_at AS modifiedAt,indexed_at AS indexedAt FROM knowledge_documents WHERE project_id=? ORDER BY id`],
        ['personalAgents', `SELECT id,name,goal,personality,instructions,privacy,state,created_at AS createdAt,updated_at AS updatedAt
          FROM personal_agents WHERE project_id=? ORDER BY created_at,id`],
        ['personalAgentMemory', `SELECT id,agent_id AS agentId,content,cloud_allowed AS cloudAllowed,created_at AS createdAt
          FROM personal_agent_memory WHERE project_id=? ORDER BY created_at,id`],
        ['taskLinks', `SELECT ct.task_id AS taskId,ct.conversation_id AS conversationId,ct.message_id AS messageId,ct.created_at AS createdAt
          FROM conversation_tasks ct JOIN tasks t ON t.id=ct.task_id JOIN conversations c ON c.id=ct.conversation_id
          JOIN messages m ON m.id=ct.message_id AND m.conversation_id=c.id
          WHERE t.project_id=? AND c.project_id=t.project_id AND c.is_temporary=0 AND c.deleted_at IS NULL ORDER BY ct.created_at,ct.task_id`],
        ['agentTaskLinks', `SELECT p.agent_id AS agentId,p.task_id AS taskId,p.created_at AS createdAt FROM personal_agent_tasks p
          JOIN tasks t ON t.id=p.task_id AND t.project_id=p.project_id
          WHERE p.project_id=? AND NOT EXISTS(SELECT 1 FROM conversation_tasks ct JOIN conversations c ON c.id=ct.conversation_id
            WHERE ct.task_id=t.id AND (c.is_temporary=1 OR c.deleted_at IS NOT NULL)) ORDER BY p.created_at,p.task_id`],
        ['attachments', `SELECT a.id,a.conversation_id AS conversationId,CASE WHEN c.archived_at IS NULL THEN 'active' ELSE 'archived' END AS conversationView,
          (SELECT m.id FROM message_attachments ma JOIN messages m ON m.id=ma.message_id WHERE ma.attachment_id=a.id
            AND m.conversation_id=a.conversation_id ORDER BY m.created_at,m.id LIMIT 1) AS messageId,
          a.name,a.format,a.byte_length AS byteLength,a.sha256,a.created_at AS createdAt
          FROM conversation_attachments a JOIN conversations c ON c.id=a.conversation_id AND c.project_id=a.project_id
          WHERE a.project_id=? AND c.is_temporary=0 AND c.deleted_at IS NULL AND (c.expires_at IS NULL OR c.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
          AND EXISTS(SELECT 1 FROM message_attachments ma JOIN messages m ON m.id=ma.message_id
            WHERE ma.attachment_id=a.id AND m.conversation_id=a.conversation_id) ORDER BY a.created_at,a.id`],
        ['history', `SELECT sequence,type,created_at AS createdAt FROM events WHERE scope_id=?
          AND (type GLOB 'project.*' OR type GLOB 'personal-agent.*' OR type GLOB 'plugin.*'
            OR type GLOB 'artifact.*' OR type IN ('image-asset.created','image-asset.deleted')) ORDER BY sequence`]
      ] as const;
      let rows = 0;
      let bytes = Buffer.byteLength(JSON.stringify(result), 'utf8');
      const images = new ProjectImageAssets(this.db);
      for (const asset of images.list(projectId)) {
        if (++rows > MAX_PROJECT_EXPORT_ROWS) throw new Error('PROJECT_EXPORT_TOO_LARGE');
        const image = images.get(projectId, asset.id);
        if (!image) throw new Error('PROJECT_IMAGE_CORRUPT');
        const output = { ...asset, mediaType: 'image/png', dataBase64: Buffer.from(image.bytes).toString('base64') };
        bytes += Buffer.byteLength(JSON.stringify(output), 'utf8') + 1;
        if (bytes > MAX_PROJECT_EXPORT_BYTES) throw new Error('PROJECT_EXPORT_TOO_LARGE');
        result.imageAssets.push(output);
      }
      if (result.privacy?.privacy === 'cloud-assisted') {
        for (const report of new DurableResearchReports(this).exportRows(projectId)) {
          if (++rows > MAX_PROJECT_EXPORT_ROWS) throw new Error('PROJECT_EXPORT_TOO_LARGE');
          bytes += Buffer.byteLength(JSON.stringify(report), 'utf8') + 1;
          if (bytes > MAX_PROJECT_EXPORT_BYTES) throw new Error('PROJECT_EXPORT_TOO_LARGE');
          result.researchReports.push(report);
        }
      }
      for (const [section, sql] of selections) {
        for (const row of this.db.prepare(sql).iterate(projectId)) {
          if (++rows > MAX_PROJECT_EXPORT_ROWS) throw new Error('PROJECT_EXPORT_TOO_LARGE');
          if ((section === 'messages' || section === 'artifacts' || section === 'artifactVersions' || section === 'memories') && row.content === null) throw new Error('PROJECT_EXPORT_TOO_LARGE');
          if ((section === 'artifacts' || section === 'artifactVersions') && (typeof row.content !== 'string' ||
              Buffer.byteLength(row.content, 'utf8') !== row.byteLength ||
              createHash('sha256').update(row.content, 'utf8').digest('hex') !== row.sha256)) {
            throw new Error('PROJECT_ARTIFACT_CONTENT_CORRUPT');
          }
          bytes += Buffer.byteLength(JSON.stringify(row), 'utf8') + 1;
          if (bytes > MAX_PROJECT_EXPORT_BYTES) throw new Error('PROJECT_EXPORT_TOO_LARGE');
          const output: Record<string, unknown> = { ...row };
          if (section === 'personalAgentMemory') output.cloudAllowed = Boolean(output.cloudAllowed);
          if (section === 'attachments' && typeof output.name === 'string') output.name = redactSecrets(output.name.split(/[\\/]/u).at(-1) ?? 'Attachment');
          if (section === 'history' && typeof output.type === 'string') output.type = redactSecrets(output.type);
          result[section].push(output);
        }
      }
      for (const section of ['personalAgentSchedules', 'personalAgentTriggers', 'personalAgentOccurrences', 'personalAgentTriggerFires'] as AutomationExportSection[]) {
        for (const row of readAutomationExportRows(this.db, projectId, section)) {
          if (++rows > MAX_PROJECT_EXPORT_ROWS) throw new Error('PROJECT_EXPORT_TOO_LARGE');
          bytes += Buffer.byteLength(JSON.stringify(row), 'utf8') + 1;
          if (bytes > MAX_PROJECT_EXPORT_BYTES) throw new Error('PROJECT_EXPORT_TOO_LARGE');
          result[section].push(row);
        }
      }
      for (const section of ['conversationLinks', 'messageCitations', 'messageFeedback', 'messageAttachmentLinks'] as ConversationProvenanceSection[]) {
        for (const row of readConversationProvenanceRows(this.db, projectId, section)) {
          if (++rows > MAX_PROJECT_EXPORT_ROWS) throw new Error('PROJECT_EXPORT_TOO_LARGE');
          bytes += Buffer.byteLength(JSON.stringify(row), 'utf8') + 1;
          if (bytes > MAX_PROJECT_EXPORT_BYTES) throw new Error('PROJECT_EXPORT_TOO_LARGE');
          result[section].push(row);
        }
      }
      if (Buffer.byteLength(JSON.stringify(result), 'utf8') > MAX_PROJECT_EXPORT_BYTES) throw new Error('PROJECT_EXPORT_TOO_LARGE');
      return result;
    });
  }

  getProjectPrivacyPolicy(projectId: string): ProjectPrivacyPolicy | undefined {
    const row = this.db.prepare(`SELECT COALESCE(v.privacy,'cloud-assisted') AS privacy,
      COALESCE(v.revision,0) AS revision,v.updated_at AS updatedAt FROM projects p
      LEFT JOIN project_privacy_policies v ON v.project_id=p.id WHERE p.id=?`).get(projectId) as ProjectPrivacyPolicy | undefined;
    return row ? { ...row } : undefined;
  }

  setProjectPrivacyPolicy(projectId: string, revision: number, privacy: ProjectPrivacyPolicy['privacy']): ProjectPrivacyPolicy | null {
    if (!Number.isSafeInteger(revision) || revision < 0 || revision > 2_147_483_647 ||
        (privacy !== 'local-only' && privacy !== 'cloud-assisted')) throw new Error('INVALID_PROJECT_PRIVACY');
    return this.transaction(() => {
      const current = this.getProjectPrivacyPolicy(projectId);
      if (!current) throw new Error('PROJECT_NOT_FOUND');
      if (current.revision !== revision) return null;
      // Revoke within the policy transaction. This also repairs databases from
      // versions that could stop between the policy write and revocation,
      // including when the owner is now re-enabling cloud access.
      if (current.privacy === 'local-only' || privacy === 'local-only') {
        const at = new Date().toISOString();
        const quarantined = this.db.prepare("SELECT id,worker_id FROM remote_jobs WHERE project_id=? AND state IN ('queued','leased')")
          .all(projectId) as Array<{ id: string; worker_id: string | null }>;
        const revokedWorkers = this.db.prepare('SELECT id FROM remote_workers WHERE project_id=? AND revoked_at IS NULL')
          .all(projectId) as Array<{ id: string }>;
        this.db.prepare('UPDATE remote_workers SET revoked_at=COALESCE(revoked_at,?) WHERE project_id=?')
          .run(at, projectId);
        this.db.prepare(`UPDATE remote_jobs SET state='review',lease_hash=NULL,lease_expires_at=NULL,updated_at=?
          WHERE project_id=? AND state IN ('queued','leased')`).run(at, projectId);
        for (const job of quarantined) this.event(projectId, 'remote.review', { jobId: job.id, ...(job.worker_id ? { workerId: job.worker_id } : {}) });
        for (const worker of revokedWorkers) this.event(projectId, 'remote.worker-revoked', { workerId: worker.id });
      }
      if (current.privacy === privacy) return current;
      if (revision === 2_147_483_647) throw new Error('PROJECT_PRIVACY_REVISION_EXHAUSTED');
      const next: ProjectPrivacyPolicy = { privacy, revision: revision + 1, updatedAt: new Date().toISOString() };
      this.db.prepare(`INSERT INTO project_privacy_policies(project_id,privacy,revision,updated_at) VALUES(?,?,?,?)
        ON CONFLICT(project_id) DO UPDATE SET privacy=excluded.privacy,revision=excluded.revision,updated_at=excluded.updated_at`)
        .run(projectId, privacy, next.revision, next.updatedAt);
      this.event(projectId, 'project.privacy-updated', { privacy, revision: next.revision });
      return next;
    });
  }

  getProjectInstructions(projectId: string): ProjectInstructions | undefined {
    const row = this.db.prepare(`SELECT COALESCE(i.instructions,'') AS instructions,
      COALESCE(i.revision,0) AS revision,i.updated_at AS updatedAt
      FROM projects p LEFT JOIN project_instructions i ON i.project_id=p.id WHERE p.id=?`).get(projectId) as ProjectInstructions | undefined;
    return row;
  }

  setProjectInstructions(projectId: string, expectedRevision: number, instructions: string): ProjectInstructions | null {
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || expectedRevision > 2_147_483_647 ||
        typeof instructions !== 'string' || countUnicodeCodePoints(instructions) > MAX_PROJECT_INSTRUCTIONS_CHARACTERS ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(instructions)) {
      throw new Error('INVALID_PROJECT_INSTRUCTIONS');
    }
    return this.transaction(() => {
      if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
      const current = this.db.prepare(`SELECT instructions,revision,updated_at AS updatedAt
        FROM project_instructions WHERE project_id=?`).get(projectId) as ProjectInstructions | undefined;
      const revision = current?.revision ?? 0;
      if (revision !== expectedRevision) return null;
      if ((current?.instructions ?? '') === instructions) return current ?? { instructions: '', revision: 0, updatedAt: null };
      if (revision >= 2_147_483_647) throw new Error('PROJECT_INSTRUCTIONS_REVISION_EXHAUSTED');
      const next: ProjectInstructions = { instructions, revision: revision + 1, updatedAt: new Date().toISOString() };
      this.db.prepare(`INSERT INTO project_instructions(project_id,instructions,revision,updated_at) VALUES(?,?,?,?)
        ON CONFLICT(project_id) DO UPDATE SET instructions=excluded.instructions,revision=excluded.revision,updated_at=excluded.updated_at`)
        .run(projectId, next.instructions, next.revision, next.updatedAt);
      this.event(projectId, 'project.instructions-updated', { revision: next.revision });
      return next;
    });
  }

  createPersonalAgent(projectId: string, input: CreatePersonalAgentInput): PersonalAgent {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    if (!Value.Check(createPersonalAgentSchema, input)) throw new Error('INVALID_PERSONAL_AGENT');
    const now = new Date().toISOString();
    const agent: PersonalAgent = {
      id: randomUUID(), projectId, name: input.name.trim(), goal: input.goal.trim(),
      personality: input.personality ?? '', instructions: input.instructions ?? '',
      privacy: input.privacy ?? 'local-only', state: 'active', createdAt: now, updatedAt: now
    };
    return this.transaction(() => {
      this.db.prepare(`INSERT INTO personal_agents(id,project_id,name,goal,personality,instructions,privacy,state,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?)`).run(agent.id, projectId, agent.name, agent.goal, agent.personality,
          agent.instructions, agent.privacy, agent.state, now, now);
      this.event(projectId, 'personal-agent.created', { agentId: agent.id });
      return agent;
    });
  }

  listPersonalAgents(projectId: string): PersonalAgent[] | undefined {
    if (!this.getProject(projectId)) return undefined;
    return this.db.prepare(`SELECT id,project_id AS projectId,name,goal,personality,instructions,privacy,state,
      created_at AS createdAt,updated_at AS updatedAt FROM personal_agents WHERE project_id=?
      ORDER BY updated_at DESC,id`).all(projectId) as PersonalAgent[];
  }

  getPersonalAgent(projectId: string, agentId: string): PersonalAgent | undefined {
    return this.db.prepare(`SELECT id,project_id AS projectId,name,goal,personality,instructions,privacy,state,
      created_at AS createdAt,updated_at AS updatedAt FROM personal_agents WHERE project_id=? AND id=?`)
      .get(projectId, agentId) as PersonalAgent | undefined;
  }

  updatePersonalAgent(projectId: string, agentId: string, input: UpdatePersonalAgentInput): PersonalAgent {
    if (!Value.Check(updatePersonalAgentSchema, input)) throw new Error('INVALID_PERSONAL_AGENT_UPDATE');
    return this.transaction(() => {
      const current = this.getPersonalAgent(projectId, agentId);
      if (!current) throw new Error('PERSONAL_AGENT_NOT_FOUND');
      const columnByField = { name: 'name', goal: 'goal', personality: 'personality', instructions: 'instructions',
        privacy: 'privacy', state: 'state' } as const;
      const updates = Object.entries(input) as Array<[keyof typeof columnByField, string]>;
      const sets = updates.map(([field]) => `${columnByField[field]}=?`);
      const values = updates.map(([field, value]) => field === 'name' || field === 'goal' ? value.trim() : value);
      const now = new Date().toISOString();
      this.db.prepare(`UPDATE personal_agents SET ${sets.join(',')},updated_at=? WHERE project_id=? AND id=?`)
        .run(...values, now, projectId, agentId);
      this.event(projectId, 'personal-agent.updated', { agentId, changedFields: updates.map(([field]) => field) });
      return this.getPersonalAgent(projectId, agentId)!;
    });
  }

  personalAgentDaemonEnabled(): boolean {
    return this.db.prepare('SELECT enabled FROM personal_agent_daemon_settings WHERE id=1').get()?.enabled === 1;
  }

  setPersonalAgentDaemonEnabled(enabled: boolean): PersonalAgentDaemonStatus {
    if (typeof enabled !== 'boolean') throw new Error('INVALID_BACKGROUND_DAEMON_SETTING');
    this.transaction(() => this.db.prepare('UPDATE personal_agent_daemon_settings SET enabled=?,updated_at=? WHERE id=1')
      .run(enabled ? 1 : 0, new Date().toISOString()));
    return this.getPersonalAgentDaemonStatus();
  }

  getPersonalAgentDaemonStatus(): PersonalAgentDaemonStatus {
    const setting = this.db.prepare('SELECT enabled FROM personal_agent_daemon_settings WHERE id=1').get() as { enabled: number } | undefined;
    const runtime = this.db.prepare(`SELECT status,heartbeat_at AS heartbeatAt,lease_expires_at AS leaseExpiresAt,error_code AS errorCode,
      active_project_id AS activeProjectId,active_task_id AS activeTaskId
      FROM personal_agent_daemon_runtime WHERE id=1`).get() as
        { status: string; heartbeatAt: string | null; leaseExpiresAt: string | null; errorCode: string | null;
          activeProjectId: string | null; activeTaskId: string | null } | undefined;
    const now = Date.now();
    const running = runtime?.status === 'running' && runtime.leaseExpiresAt !== null &&
      Number.isFinite(Date.parse(runtime.leaseExpiresAt)) && Date.parse(runtime.leaseExpiresAt) > now;
    const queued = this.db.prepare(`SELECT COUNT(*) AS count FROM personal_agent_tasks pat
      JOIN personal_agents pa ON pa.project_id=pat.project_id AND pa.id=pat.agent_id
      JOIN tasks t ON t.project_id=pat.project_id AND t.id=pat.task_id
      WHERE pat.background_allowed=1 AND t.state='queued' AND pa.state='active' AND pa.privacy='local-only'
        AND json_extract(pat.profile_snapshot_json,'$.privacy')='local-only'
        AND NOT EXISTS (SELECT 1 FROM task_workspace_bindings b WHERE b.project_id=t.project_id AND b.task_id=t.id)
        AND NOT EXISTS (SELECT 1 FROM tool_effects e WHERE e.project_id=t.project_id AND e.task_id=t.id AND e.state IN ('pending','uncertain'))
        AND NOT EXISTS (SELECT 1 FROM agent_supervisor_run_children c JOIN agent_supervisor_runs r
          ON r.id=c.run_id AND r.project_id=c.project_id AND r.parent_task_id=c.parent_task_id
          WHERE c.project_id=t.project_id AND c.child_task_id=t.id AND c.dispatch_state IN ('queued','running')
            AND r.state IN ('queued','running','cancelling'))`).get() as { count: number };
    return { enabled: setting?.enabled === 1, running, activeTaskId: runtime?.activeTaskId ?? null,
      activeProjectId: runtime?.activeProjectId ?? null, lastHeartbeatAt: runtime?.heartbeatAt ?? null,
      errorCode: runtime?.errorCode ?? null, authorizedQueuedTasks: Number(queued.count) };
  }

  tryAcquirePersonalAgentDaemon(instanceId: string, processId: number): boolean {
    if (!/^[a-f0-9-]{36}$/i.test(instanceId) || !Number.isSafeInteger(processId) || processId < 1) return false;
    return this.transaction(() => {
      const now = new Date();
      const settings = this.db.prepare('SELECT enabled FROM personal_agent_daemon_settings WHERE id=1').get() as { enabled: number } | undefined;
      if (settings?.enabled !== 1) return false;
      const current = this.db.prepare(`SELECT instance_id AS instanceId,status,lease_expires_at AS leaseExpiresAt
        FROM personal_agent_daemon_runtime WHERE id=1`).get() as
          { instanceId: string | null; status: string; leaseExpiresAt: string | null } | undefined;
      // An expired owner may still have an active task and uncertain effects.
      // Only the recovery path may clear that identity and quarantine its work.
      if (current?.status === 'running') return false;
      const iso = now.toISOString();
      this.db.prepare(`UPDATE personal_agent_daemon_runtime SET instance_id=?,process_id=?,status='running',
        active_project_id=NULL,active_task_id=NULL,active_lease_id=NULL,
        started_at=?,heartbeat_at=?,lease_expires_at=?,error_code=NULL,updated_at=? WHERE id=1`)
        .run(instanceId, processId, iso, iso, new Date(now.getTime() + 10_000).toISOString(), iso);
      return true;
    });
  }

  heartbeatPersonalAgentDaemon(instanceId: string): boolean {
    const now = new Date();
    return this.db.prepare(`UPDATE personal_agent_daemon_runtime SET heartbeat_at=?,lease_expires_at=?,updated_at=?
      WHERE id=1 AND instance_id=? AND status='running' AND lease_expires_at>?
        AND EXISTS (SELECT 1 FROM personal_agent_daemon_settings WHERE id=1 AND enabled=1)`)
      .run(now.toISOString(), new Date(now.getTime() + 10_000).toISOString(), now.toISOString(), instanceId, now.toISOString()).changes === 1;
  }

  ownsPersonalAgentDaemonTask(instanceId: string | undefined, projectId: string, taskId: string, leaseId: string): boolean {
    if (!instanceId) return false;
    const now = new Date().toISOString();
    return Boolean(this.db.prepare(`SELECT 1 FROM personal_agent_daemon_runtime r
      JOIN personal_agent_daemon_settings s ON s.id=1 AND s.enabled=1
      JOIN task_run_leases l ON l.project_id=r.active_project_id AND l.task_id=r.active_task_id AND l.lease_id=r.active_lease_id
      WHERE r.id=1 AND r.status='running' AND r.instance_id=? AND r.lease_expires_at>?
        AND r.active_project_id=? AND r.active_task_id=? AND r.active_lease_id=? AND l.owner_id=? AND l.expires_at>?`)
      .get(instanceId, now, projectId, taskId, leaseId, this.terminalSessionOwnerId, now));
  }

  releasePersonalAgentDaemon(instanceId: string): void {
    const now = new Date().toISOString();
    const interrupted = this.transaction(() => {
      const active = this.db.prepare(`SELECT active_project_id AS projectId,active_task_id AS taskId,active_lease_id AS leaseId
        FROM personal_agent_daemon_runtime WHERE id=1 AND instance_id=? AND status='running'`).get(instanceId) as
          { projectId: string | null; taskId: string | null; leaseId: string | null } | undefined;
      if (!active) return false;
      if (active.projectId && active.taskId && active.leaseId) {
        this.db.prepare('DELETE FROM task_run_leases WHERE project_id=? AND task_id=? AND lease_id=?')
          .run(active.projectId, active.taskId, active.leaseId);
      }
      this.db.prepare(`UPDATE personal_agent_daemon_runtime SET instance_id=NULL,process_id=NULL,status='stopped',
        lease_expires_at=NULL,active_project_id=NULL,active_task_id=NULL,active_lease_id=NULL,error_code=NULL,updated_at=?
        WHERE id=1 AND instance_id=?`).run(now, instanceId);
      return Boolean(active.projectId && active.taskId && active.leaseId);
    });
    if (interrupted) this.reconcileInterruptedExecution();
  }

  failPersonalAgentDaemon(instanceId: string, errorCode: string): boolean {
    const safeCode = /^[A-Z0-9_]{1,80}$/.test(errorCode) ? errorCode : 'BACKGROUND_DAEMON_FAILED';
    const now = new Date().toISOString();
    let hadActiveTask = false;
    const failed = this.transaction(() => {
      const active = this.db.prepare(`SELECT active_project_id AS projectId,active_task_id AS taskId,active_lease_id AS leaseId
        FROM personal_agent_daemon_runtime WHERE id=1 AND instance_id=? AND status='running'`).get(instanceId) as
          { projectId: string | null; taskId: string | null; leaseId: string | null } | undefined;
      if (!active) return false;
      if (active.projectId && active.taskId && active.leaseId) {
        hadActiveTask = true;
        this.db.prepare(`DELETE FROM task_run_leases WHERE project_id=? AND task_id=? AND lease_id=?`)
          .run(active.projectId, active.taskId, active.leaseId);
      }
      this.db.prepare(`UPDATE personal_agent_daemon_runtime SET instance_id=NULL,process_id=NULL,status='error',
        lease_expires_at=NULL,active_project_id=NULL,active_task_id=NULL,active_lease_id=NULL,error_code=?,updated_at=?
        WHERE id=1 AND instance_id=? AND status='running'`).run(safeCode, now, instanceId);
      return true;
    });
    if (failed && hadActiveTask) this.reconcileInterruptedExecution();
    return failed;
  }

  failPersonalAgentDaemonProcess(processId: number, errorCode: string): boolean {
    if (!Number.isSafeInteger(processId) || processId < 1) return false;
    const runtime = this.db.prepare(`SELECT instance_id AS instanceId FROM personal_agent_daemon_runtime
      WHERE id=1 AND process_id=? AND status='running'`).get(processId) as { instanceId: string | null } | undefined;
    return runtime?.instanceId ? this.failPersonalAgentDaemon(runtime.instanceId, errorCode) : false;
  }

  recoverExpiredPersonalAgentDaemonLease(): boolean {
    const now = new Date().toISOString();
    const recovered = this.transaction(() => {
      const active = this.db.prepare(`SELECT instance_id AS instanceId,active_project_id AS projectId,
        active_task_id AS taskId,active_lease_id AS leaseId FROM personal_agent_daemon_runtime
        WHERE id=1 AND status='running' AND (lease_expires_at IS NULL OR lease_expires_at<=?)`).get(now) as
          { instanceId: string | null; projectId: string | null; taskId: string | null; leaseId: string | null } | undefined;
      if (!active) return false;
      if (active.projectId && active.taskId && active.leaseId) {
        this.db.prepare('DELETE FROM task_run_leases WHERE project_id=? AND task_id=? AND lease_id=?')
          .run(active.projectId, active.taskId, active.leaseId);
      }
      return this.db.prepare(`UPDATE personal_agent_daemon_runtime SET instance_id=NULL,process_id=NULL,status='error',
        lease_expires_at=NULL,active_project_id=NULL,active_task_id=NULL,active_lease_id=NULL,
        error_code='BACKGROUND_DAEMON_LEASE_EXPIRED',updated_at=? WHERE id=1 AND instance_id=? AND status='running'
        AND (lease_expires_at IS NULL OR lease_expires_at<=?)`).run(now, active.instanceId, now).changes === 1;
    });
    if (recovered) this.reconcileInterruptedExecution();
    return recovered;
  }

  recordPersonalAgentDaemonStartupError(errorCode: string): void {
    const safeCode = /^[A-Z0-9_]{1,80}$/.test(errorCode) ? errorCode : 'BACKGROUND_DAEMON_START_FAILED';
    const now = new Date().toISOString();
    this.db.prepare(`UPDATE personal_agent_daemon_runtime SET instance_id=NULL,process_id=NULL,status='error',
      lease_expires_at=NULL,active_project_id=NULL,active_task_id=NULL,active_lease_id=NULL,error_code=?,updated_at=? WHERE id=1
      AND (status<>'running' OR lease_expires_at IS NULL OR lease_expires_at<=?)`).run(safeCode, now, now);
  }

  recordPersonalAgentBackgroundEvent(projectId: string, taskId: string, stage: 'started' | 'stopped'): void {
    if (!this.getPersonalAgentForTask(projectId, taskId)) throw new Error('PERSONAL_AGENT_TASK_NOT_FOUND');
    const task = this.getTask(projectId, taskId);
    if (!task) throw new Error('TASK_NOT_FOUND');
    this.transaction(() => this.event(projectId, `personal-agent.background-${stage}`, { taskId, state: task.state }));
  }

  listAuthorizedBackgroundTasks(limit = 20): Array<{ projectId: string; taskId: string }> {
    const boundedLimit = Number.isInteger(limit) ? Math.max(1, Math.min(100, limit)) : 20;
    if (!this.personalAgentDaemonEnabled()) return [];
    return this.db.prepare(`SELECT pat.project_id AS projectId,pat.task_id AS taskId FROM personal_agent_tasks pat
      JOIN personal_agents pa ON pa.project_id=pat.project_id AND pa.id=pat.agent_id
      JOIN tasks t ON t.project_id=pat.project_id AND t.id=pat.task_id
      WHERE pat.background_allowed=1 AND t.state='queued' AND pa.state='active' AND pa.privacy='local-only'
        AND json_extract(pat.profile_snapshot_json,'$.privacy')='local-only'
        AND NOT EXISTS (SELECT 1 FROM task_workspace_bindings b WHERE b.project_id=t.project_id AND b.task_id=t.id)
        AND NOT EXISTS (SELECT 1 FROM tool_effects e WHERE e.project_id=t.project_id AND e.task_id=t.id AND e.state IN ('pending','uncertain'))
        AND NOT EXISTS (SELECT 1 FROM agent_supervisor_run_children c JOIN agent_supervisor_runs r
          ON r.id=c.run_id AND r.project_id=c.project_id AND r.parent_task_id=c.parent_task_id
          WHERE c.project_id=t.project_id AND c.child_task_id=t.id AND c.dispatch_state IN ('queued','running')
            AND r.state IN ('queued','running','cancelling'))
      ORDER BY t.created_at,t.id LIMIT ?`).all(boundedLimit) as Array<{ projectId: string; taskId: string }>;
  }

  getPersonalAgentTaskBackgroundPolicy(projectId: string, taskId: string): {
    linked: boolean; daemonEnabled: boolean; authorized: boolean; agentState: PersonalAgentState | null;
    currentPrivacy: PersonalAgentPrivacy | null; snapshotPrivacy: PersonalAgentPrivacy | null
  } {
    const row = this.db.prepare(`SELECT pa.state AS agentState,pa.privacy AS currentPrivacy,
      json_extract(pat.profile_snapshot_json,'$.privacy') AS snapshotPrivacy,pat.background_allowed AS backgroundAllowed,
      t.state AS taskState,
      EXISTS (SELECT 1 FROM task_workspace_bindings b WHERE b.project_id=t.project_id AND b.task_id=t.id) AS hasWorkspaceBinding,
      EXISTS (SELECT 1 FROM tool_effects e WHERE e.project_id=t.project_id AND e.task_id=t.id AND e.state IN ('pending','uncertain')) AS hasUncertainEffect,
      EXISTS (SELECT 1 FROM agent_supervisor_run_children c JOIN agent_supervisor_runs r
        ON r.id=c.run_id AND r.project_id=c.project_id AND r.parent_task_id=c.parent_task_id
        WHERE c.project_id=t.project_id AND c.child_task_id=t.id AND c.dispatch_state IN ('queued','running')
          AND r.state IN ('queued','running','cancelling')) AS supervisorManaged
      FROM personal_agent_tasks pat JOIN personal_agents pa ON pa.project_id=pat.project_id AND pa.id=pat.agent_id
      JOIN tasks t ON t.project_id=pat.project_id AND t.id=pat.task_id
      WHERE pat.project_id=? AND pat.task_id=?`).get(projectId, taskId) as
        { agentState: PersonalAgentState; currentPrivacy: PersonalAgentPrivacy; snapshotPrivacy: PersonalAgentPrivacy | null;
          backgroundAllowed: number; taskState: TaskState; hasWorkspaceBinding: number;
          hasUncertainEffect: number; supervisorManaged: number } | undefined;
    const daemonEnabled = this.personalAgentDaemonEnabled();
    const safeLocalScope = row?.currentPrivacy === 'local-only' && row.snapshotPrivacy === 'local-only' && row.hasWorkspaceBinding === 0 &&
      row.hasUncertainEffect === 0 && row.supervisorManaged === 0;
    return { linked: Boolean(row), daemonEnabled, authorized: Boolean(row?.backgroundAllowed === 1 && row.agentState === 'active' &&
      safeLocalScope && (row.taskState === 'queued' || row.taskState === 'running')), agentState: row?.agentState ?? null,
      currentPrivacy: row?.currentPrivacy ?? null, snapshotPrivacy: row?.snapshotPrivacy ?? null };
  }

  setPersonalAgentTaskBackgroundAllowed(projectId: string, agentId: string, taskId: string, allowed: boolean): Task {
    if (typeof allowed !== 'boolean') throw new Error('INVALID_BACKGROUND_TASK_AUTHORIZATION');
    return this.transaction(() => {
      const row = this.db.prepare(`SELECT t.state AS taskState,pa.state AS agentState,pa.privacy AS currentPrivacy,
        json_extract(pat.profile_snapshot_json,'$.privacy') AS snapshotPrivacy,pat.background_allowed AS backgroundAllowed,
        EXISTS (SELECT 1 FROM task_workspace_bindings b WHERE b.project_id=t.project_id AND b.task_id=t.id) AS hasWorkspaceBinding,
        EXISTS (SELECT 1 FROM tool_effects e WHERE e.project_id=t.project_id AND e.task_id=t.id AND e.state IN ('pending','uncertain')) AS hasUncertainEffect,
        EXISTS (SELECT 1 FROM agent_supervisor_run_children c JOIN agent_supervisor_runs r
          ON r.id=c.run_id AND r.project_id=c.project_id AND r.parent_task_id=c.parent_task_id
          WHERE c.project_id=t.project_id AND c.child_task_id=t.id AND c.dispatch_state IN ('queued','running')
            AND r.state IN ('queued','running','cancelling')) AS supervisorManaged
        FROM personal_agent_tasks pat JOIN personal_agents pa ON pa.project_id=pat.project_id AND pa.id=pat.agent_id
        JOIN tasks t ON t.project_id=pat.project_id AND t.id=pat.task_id
        WHERE pat.project_id=? AND pat.agent_id=? AND pat.task_id=?`).get(projectId, agentId, taskId) as
          { taskState: TaskState; agentState: PersonalAgentState; currentPrivacy: PersonalAgentPrivacy;
            snapshotPrivacy: PersonalAgentPrivacy | null; backgroundAllowed: number; hasWorkspaceBinding: number;
            hasUncertainEffect: number; supervisorManaged: number } | undefined;
      if (!row) throw new Error('PERSONAL_AGENT_TASK_NOT_FOUND');
      if (allowed && (row.taskState !== 'queued' || row.agentState !== 'active')) throw new Error('BACKGROUND_TASK_NOT_QUEUED');
      if (allowed && (row.currentPrivacy !== 'local-only' || row.snapshotPrivacy !== 'local-only')) throw new Error('BACKGROUND_LOCAL_ONLY_REQUIRED');
      if (allowed && row.hasWorkspaceBinding) throw new Error('BACKGROUND_TASK_HAS_WORKSPACE_SCOPE');
      if (allowed && row.hasUncertainEffect) throw new Error('BACKGROUND_TASK_HAS_UNCERTAIN_EFFECT');
      if (allowed && row.supervisorManaged) throw new Error('BACKGROUND_TASK_SUPERVISOR_MANAGED');
      if ((row.backgroundAllowed === 1) === allowed) return { ...this.getTask(projectId, taskId)!, personalAgentBackgroundAllowed: allowed };
      this.db.prepare('UPDATE personal_agent_tasks SET background_allowed=? WHERE project_id=? AND agent_id=? AND task_id=?')
        .run(allowed ? 1 : 0, projectId, agentId, taskId);
      this.event(projectId, allowed ? 'personal-agent.background-authorized' : 'personal-agent.background-revoked', { agentId, taskId });
      return { ...this.getTask(projectId, taskId)!, personalAgentBackgroundAllowed: allowed };
    });
  }

  listPersonalAgentTasks(projectId: string, agentId: string): Task[] | undefined {
    if (!this.getPersonalAgent(projectId, agentId)) return undefined;
    const links = this.db.prepare(`SELECT task_id AS taskId,profile_snapshot_json AS profileSnapshotJson,
      background_allowed AS backgroundAllowed FROM personal_agent_tasks
      WHERE project_id=? AND agent_id=? ORDER BY created_at DESC,task_id DESC`).all(projectId, agentId) as Array<{ taskId: string; profileSnapshotJson: string; backgroundAllowed: number }>;
    return links.flatMap(link => {
      const task = this.getTask(projectId, link.taskId);
      if (!task) return [];
      const snapshot = this.readPersonalAgentContextSnapshot(link.profileSnapshotJson);
      return [{ ...task, personalAgentContextSnapshot: snapshot, personalAgentBackgroundAllowed: link.backgroundAllowed === 1 }];
    });
  }

  listProjectPersonalAgentTaskActivity(projectId: string, limit = 25): { items: PersonalAgentTaskActivity[]; truncated: boolean } | undefined {
    if (!this.getProject(projectId)) return undefined;
    const boundedLimit = Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : 25, 100));
    const rows = this.db.prepare(`SELECT t.id AS taskId,t.state,t.updated_at AS updatedAt,
        pat.profile_snapshot_json AS profileSnapshotJson
      FROM personal_agent_tasks pat
      JOIN tasks t ON t.id=pat.task_id AND t.project_id=pat.project_id
      WHERE pat.project_id=? AND t.state IN ('queued','paused','running','waiting','verifying','recovering')
      ORDER BY t.updated_at DESC,t.id DESC LIMIT ?`).all(projectId, boundedLimit + 1) as Array<{
        taskId: string; state: TaskState; updatedAt: string; profileSnapshotJson: string;
      }>;
    const truncated = rows.length > boundedLimit;
    return {
      items: rows.slice(0, boundedLimit).map(row => ({
        taskId: row.taskId,
        agentName: this.readPersonalAgentContextSnapshot(row.profileSnapshotJson).name,
        state: row.state,
        updatedAt: row.updatedAt
      })),
      truncated
    };
  }

  /** A narrow project-scoped activity projection for delegated specialist tasks. */
  listProjectAgentRunActivity(projectId: string, limit = 50, cursor?: string): AgentRunActivityResponse | undefined {
    if (!this.getProject(projectId)) return undefined;
    const boundedLimit = Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : 50, 100));
    let after: { createdAt: string; id: string } | undefined;
    if (cursor !== undefined) {
      try {
        if (cursor.length > 512 || !/^[A-Za-z0-9_-]+$/u.test(cursor)) throw new Error();
        const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
        if (!Array.isArray(value) || value.length !== 3 || value[0] !== projectId ||
            typeof value[1] !== 'string' || typeof value[2] !== 'string') throw new Error();
        after = this.db.prepare('SELECT created_at AS createdAt,id FROM agent_assignments WHERE project_id=? AND created_at=? AND id=?')
          .get(projectId, value[1], value[2]) as typeof after;
        if (!after) throw new Error();
      } catch { throw new Error('INVALID_AGENT_ACTIVITY_CURSOR'); }
    }
    const rows = this.db.prepare(`SELECT a.id AS assignmentId,a.parent_task_id AS parentTaskId,
        a.child_task_id AS childTaskId,a.specialist,a.objective,
        p.objective AS parentTitle,c.state,c.created_at AS createdAt,c.updated_at AS updatedAt,
        latest.type AS latestEventType,latest.created_at AS latestEventAt
      FROM agent_assignments a
      JOIN tasks p ON p.id=a.parent_task_id AND p.project_id=a.project_id
      JOIN tasks c ON c.id=a.child_task_id AND c.project_id=a.project_id
      LEFT JOIN events latest ON latest.scope_id=a.project_id AND latest.sequence=(
        SELECT MAX(e.sequence) FROM events e WHERE e.scope_id=a.project_id AND (
          json_extract(e.payload,'$.taskId')=a.child_task_id OR
          json_extract(e.payload,'$.id')=a.child_task_id OR
          json_extract(e.payload,'$.childTaskId')=a.child_task_id
        )
      )
      WHERE a.project_id=? AND (? IS NULL OR (a.created_at,a.id)<(?,?))
      ORDER BY a.created_at DESC,a.id DESC LIMIT ?`).all(projectId, after?.createdAt ?? null, after?.createdAt ?? null,
        after?.id ?? '', boundedLimit + 1) as Array<{
        assignmentId: string; parentTaskId: string; childTaskId: string; specialist: AgentAssignmentRole;
        objective: string; parentTitle: string; state: TaskState; createdAt: string; updatedAt: string;
        latestEventType: string | null; latestEventAt: string | null;
      }>;
    const truncated = rows.length > boundedLimit;
    const items: AgentRunActivity[] = rows.slice(0, boundedLimit).map(row => {
      const plan = this.getTaskPlanReadiness(projectId, row.childTaskId);
      if (!plan?.steps.length) return { ...row, progress: null, currentStep: null };
      const completed = plan.steps.filter(step => plan.readiness.get(step.id) === 'completed').length;
      const current = plan.steps.find(step => ['running', 'ready', 'waiting'].includes(plan.readiness.get(step.id) ?? ''));
      return { ...row, progress: { completed, total: plan.steps.length }, currentStep: current?.objective ?? null };
    });
    const last = items.at(-1);
    // Assignment creation time and ID never change when a task progresses.
    const anchor = truncated && last ? this.db.prepare('SELECT created_at AS createdAt FROM agent_assignments WHERE project_id=? AND id=?')
      .get(projectId, last.assignmentId) as { createdAt: string } | undefined : undefined;
    const nextCursor = anchor && last ? Buffer.from(JSON.stringify([projectId, anchor.createdAt, last.assignmentId])).toString('base64url') : null;
    return { items, truncated, nextCursor };
  }

  getPersonalAgentForTask(projectId: string, taskId: string): (PersonalAgent & { currentPrivacy: PersonalAgentPrivacy }) | undefined {
    const row = this.db.prepare(`SELECT a.id,a.project_id AS projectId,a.state,a.privacy AS currentPrivacy,
      a.created_at AS createdAt,a.updated_at AS updatedAt,
      t.profile_snapshot_json AS profileSnapshotJson FROM personal_agent_tasks t
      JOIN personal_agents a ON a.project_id=t.project_id AND a.id=t.agent_id
      WHERE t.project_id=? AND t.task_id=?`).get(projectId, taskId) as
        (Pick<PersonalAgent, 'id' | 'projectId' | 'state' | 'createdAt' | 'updatedAt'> &
          { currentPrivacy: PersonalAgentPrivacy; profileSnapshotJson: string }) | undefined;
    if (!row) return undefined;
    return { id: row.id, projectId: row.projectId, ...this.readPersonalAgentContextSnapshot(row.profileSnapshotJson),
      state: row.state, currentPrivacy: row.currentPrivacy, createdAt: row.createdAt, updatedAt: row.updatedAt };
  }

  private readPersonalAgentContextSnapshot(serialized: string): Omit<PersonalAgent, 'id' | 'projectId' | 'state' | 'createdAt' | 'updatedAt'> {
    let snapshot: unknown;
    try { snapshot = JSON.parse(serialized) as unknown; } catch { throw new Error('PERSONAL_AGENT_CONTEXT_SNAPSHOT_INVALID'); }
    if (!Value.Check(personalAgentTaskContextSchema, snapshot)) throw new Error('PERSONAL_AGENT_CONTEXT_SNAPSHOT_INVALID');
    return snapshot as Omit<PersonalAgent, 'id' | 'projectId' | 'state' | 'createdAt' | 'updatedAt'>;
  }

  createPersonalAgentTask(projectId: string, agentId: string, objective: string, idempotencyKey?: string): Task {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    if (typeof objective !== 'string' || !objective.trim() || objective.length > MAX_TASK_OBJECTIVE_LENGTH) {
      throw new Error('INVALID_OBJECTIVE');
    }
    if (idempotencyKey !== undefined && (typeof idempotencyKey !== 'string' || !/^\S[\s\S]{0,127}$/.test(idempotencyKey))) {
      throw new Error('INVALID_IDEMPOTENCY_KEY');
    }
    return this.transaction(() => {
      const agent = this.getPersonalAgent(projectId, agentId);
      if (!agent) throw new Error('PERSONAL_AGENT_NOT_FOUND');
      const normalizedObjective = objective.trim();
      if (idempotencyKey) {
        const existing = this.db.prepare(`SELECT id,objective FROM tasks WHERE project_id=? AND idempotency_key=?`)
          .get(projectId, idempotencyKey) as { id: string; objective: string } | undefined;
        if (existing) {
          const existingLink = this.db.prepare(`SELECT agent_id AS agentId,profile_snapshot_json AS profileSnapshotJson,
            background_allowed AS backgroundAllowed FROM personal_agent_tasks WHERE project_id=? AND task_id=?`)
            .get(projectId, existing.id) as { agentId: string; profileSnapshotJson: string; backgroundAllowed: number } | undefined;
          if (existing.objective !== normalizedObjective || existingLink?.agentId !== agentId) throw new Error('IDEMPOTENCY_CONFLICT');
          const task = this.getTask(projectId, existing.id)!;
          const snapshot = this.readPersonalAgentContextSnapshot(existingLink.profileSnapshotJson);
          return { ...task, personalAgentContextSnapshot: snapshot, personalAgentBackgroundAllowed: existingLink.backgroundAllowed === 1 };
        }
      }
      if (agent.state !== 'active') throw new Error('PERSONAL_AGENT_NOT_ACTIVE');
      const now = new Date().toISOString();
      const task: Task = { id: randomUUID(), projectId, objective: normalizedObjective, state: 'queued', revision: 0,
        evidence: null, createdAt: now, updatedAt: now };
      const profileSnapshot = JSON.stringify({ name: agent.name, goal: agent.goal, personality: agent.personality,
        instructions: agent.instructions, privacy: agent.privacy });
      this.db.prepare('INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?,?)')
        .run(task.id, projectId, task.objective, task.state, task.revision, null, idempotencyKey ?? null, now, now);
      this.db.prepare('INSERT INTO personal_agent_tasks(project_id,agent_id,task_id,created_at,profile_snapshot_json) VALUES(?,?,?,?,?)')
        .run(projectId, agentId, task.id, now, profileSnapshot);
      this.event(projectId, 'task.created', { id: task.id, state: task.state });
      this.event(projectId, 'personal-agent.task-linked', { agentId, taskId: task.id });
      return { ...task, personalAgentContextSnapshot: this.readPersonalAgentContextSnapshot(profileSnapshot), personalAgentBackgroundAllowed: false };
    });
  }

  private personalAgentScheduleFromRow(row: PersonalAgentScheduleRow): PersonalAgentSchedule {
    let recurrence: ScheduleRecurrence | null = null;
    if (row.recurrenceJson !== null) {
      try { recurrence = normalizeScheduleRecurrence(JSON.parse(row.recurrenceJson) as unknown); }
      catch {
        // A quarantined schedule remains visible and cannot be promoted again.
        if (row.state !== 'disabled') throw new Error('PERSONAL_AGENT_SCHEDULE_CORRUPT');
      }
    }
    return { ...row, recurrence, backgroundAllowed: row.backgroundAllowed === 1 };
  }

  private getPersonalAgentScheduleRow(projectId: string, agentId: string, scheduleId: string): PersonalAgentSchedule | undefined {
    const row = this.db.prepare(`SELECT id,project_id AS projectId,agent_id AS agentId,objective,local_datetime AS localDateTime,
      time_zone AS timeZone,disambiguation,due_at AS dueAt,misfire_policy AS misfirePolicy,
      background_allowed AS backgroundAllowed,state,task_id AS taskId,created_at AS createdAt,updated_at AS updatedAt,
      promoted_at AS promotedAt,recurrence_json AS recurrenceJson,occurrence_index AS occurrenceIndex,
      terminal_reason AS terminalReason,
      (SELECT count(*)+coalesce(sum(o.coalesced_count),0) FROM personal_agent_schedule_occurrences o WHERE o.schedule_id=personal_agent_schedules.id) AS occurrenceCount,
      (SELECT task_id FROM personal_agent_schedule_occurrences o WHERE o.schedule_id=personal_agent_schedules.id
        AND o.state='promoted' ORDER BY o.occurrence_key DESC,o.id DESC LIMIT 1) AS lastTaskId
      FROM personal_agent_schedules WHERE project_id=? AND agent_id=? AND id=?`)
      .get(projectId, agentId, scheduleId) as PersonalAgentScheduleRow | undefined;
    return row ? this.personalAgentScheduleFromRow(row) : undefined;
  }

  createPersonalAgentSchedule(projectId: string, agentId: string, input: CreatePersonalAgentScheduleInput, idempotencyKey: string):
    { schedule: PersonalAgentSchedule; created: boolean } {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    if (!Value.Check(createPersonalAgentScheduleSchema, input)) throw new Error('INVALID_PERSONAL_AGENT_SCHEDULE');
    if (typeof idempotencyKey !== 'string' || !/^\S[\s\S]{0,127}$/.test(idempotencyKey)) throw new Error('INVALID_IDEMPOTENCY_KEY');
    const objective = input.objective.trim();
    const disambiguation = input.disambiguation ?? null;
    const recurrence = input.recurrence ? normalizeScheduleRecurrence(input.recurrence) : null;
    if (recurrence && disambiguation === null) throw new Error('SCHEDULE_DST_DISAMBIGUATION_REQUIRED');
    let firstLocalDateTime = recurrence ? firstRecurringLocalDateTime(input.localDateTime, recurrence) : input.localDateTime;
    const initialGapDates: string[] = [];
    let dueAt: string;
    if (recurrence) {
      let resolution = resolveRecurringScheduleOccurrence(firstLocalDateTime, input.timeZone, disambiguation ?? undefined);
      while (resolution.kind === 'gap' && initialGapDates.length < 8) {
        initialGapDates.push(resolution.localDateTime);
        firstLocalDateTime = nextRecurringLocalDateTime(resolution.localDateTime, recurrence);
        resolution = resolveRecurringScheduleOccurrence(firstLocalDateTime, input.timeZone, disambiguation ?? undefined);
      }
      if (resolution.kind !== 'resolved') throw new Error('PERSONAL_AGENT_SCHEDULE_ADVANCE_LIMIT');
      dueAt = resolution.dueAt;
    } else {
      dueAt = resolveScheduleInstant(firstLocalDateTime, input.timeZone, disambiguation ?? undefined);
    }
    const request = { objective, localDateTime: input.localDateTime, timeZone: input.timeZone, disambiguation,
      ...(recurrence ? { recurrence } : {}), misfirePolicy: input.misfirePolicy, backgroundAllowed: input.backgroundAllowed };
    const requestSha256 = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    return this.transaction(() => {
      const prior = this.db.prepare(`SELECT id,request_sha256 AS requestSha256 FROM personal_agent_schedules
        WHERE project_id=? AND agent_id=? AND idempotency_key=?`).get(projectId, agentId, idempotencyKey) as
          { id: string; requestSha256: string } | undefined;
      if (prior) {
        if (prior.requestSha256 !== requestSha256) throw new Error('IDEMPOTENCY_CONFLICT');
        const schedule = this.getPersonalAgentScheduleRow(projectId, agentId, prior.id);
        if (!schedule) throw new Error('PERSONAL_AGENT_SCHEDULE_CORRUPT');
        return { schedule, created: false };
      }
      const agent = this.getPersonalAgent(projectId, agentId);
      if (!agent) throw new Error('PERSONAL_AGENT_NOT_FOUND');
      if (agent.state !== 'active') throw new Error('PERSONAL_AGENT_NOT_ACTIVE');
      if (input.backgroundAllowed && agent.privacy !== 'local-only') throw new Error('SCHEDULE_BACKGROUND_REQUIRES_LOCAL_ONLY');
      const now = new Date().toISOString();
      const id = randomUUID();
      const profileSnapshot = JSON.stringify({ name: agent.name, goal: agent.goal, personality: agent.personality,
        instructions: agent.instructions, privacy: agent.privacy });
      this.db.prepare(`INSERT INTO personal_agent_schedules(id,project_id,agent_id,idempotency_key,request_sha256,objective,
        local_datetime,time_zone,disambiguation,due_at,misfire_policy,background_allowed,profile_snapshot_json,
        recurrence_json,next_local_datetime,occurrence_index,state,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'scheduled',?,?)`)
        .run(id, projectId, agentId, idempotencyKey, requestSha256, objective, firstLocalDateTime, input.timeZone,
          disambiguation, dueAt, input.misfirePolicy, input.backgroundAllowed ? 1 : 0, profileSnapshot,
          recurrence ? JSON.stringify(recurrence) : null, recurrence ? firstLocalDateTime : null, initialGapDates.length, now, now);
      for (const localDateTime of initialGapDates) {
        this.db.prepare(`INSERT INTO personal_agent_schedule_occurrences
          (id,project_id,schedule_id,occurrence_key,local_datetime,due_at,state,task_id,created_at)
          VALUES(?,?,?,?,?,NULL,'skipped',NULL,?)`).run(randomUUID(), projectId, id, localDateTime, localDateTime, now);
      }
      this.event(projectId, 'personal-agent.schedule-created', { scheduleId: id, agentId, dueAt,
        localDateTime: firstLocalDateTime, requestedStartLocalDateTime: input.localDateTime,
        timeZone: input.timeZone, recurrence, misfirePolicy: input.misfirePolicy,
        backgroundAllowed: input.backgroundAllowed, recurring: recurrence !== null });
      for (const localDateTime of initialGapDates) this.event(projectId, 'personal-agent.schedule-skipped', {
        scheduleId: id, agentId, localDateTime, reason: 'daylight-saving-gap', recurring: true
      });
      const schedule = this.getPersonalAgentScheduleRow(projectId, agentId, id);
      if (!schedule) throw new Error('PERSONAL_AGENT_SCHEDULE_CORRUPT');
      return { schedule, created: true };
    });
  }

  listPersonalAgentScheduleOccurrences(projectId: string, agentId: string, scheduleId: string, before?: string) {
    if (!this.getPersonalAgentScheduleRow(projectId, agentId, scheduleId)) return undefined;
    if (before !== undefined && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u.test(before)) throw new Error('INVALID_OCCURRENCE_CURSOR');
    const rows = this.db.prepare(`SELECT id,local_datetime AS localDateTime,due_at AS dueAt,state,task_id AS taskId,
      coalesced_count AS coalescedCount,coalesced_through_local_datetime AS coalescedThroughLocalDateTime,created_at AS createdAt
      FROM personal_agent_schedule_occurrences WHERE project_id=? AND schedule_id=? AND (? IS NULL OR occurrence_key<?)
      ORDER BY occurrence_key DESC LIMIT 26`).all(projectId, scheduleId, before ?? null, before ?? null) as Array<{
        id: string; localDateTime: string; dueAt: string | null; state: 'promoted' | 'skipped'; taskId: string | null;
        coalescedCount: number; coalescedThroughLocalDateTime: string | null; createdAt: string;
      }>;
    return { occurrences: rows.slice(0, 25), nextBefore: rows.length > 25 ? rows[24]!.localDateTime : null };
  }

  listPersonalAgentSchedules(projectId: string, agentId: string, limit = 100):
    { schedules: PersonalAgentSchedule[]; truncated: boolean } | undefined {
    if (!this.getPersonalAgent(projectId, agentId)) return undefined;
    const boundedLimit = Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : 100, 200));
    const rows = this.db.prepare(`SELECT id,project_id AS projectId,agent_id AS agentId,objective,
      local_datetime AS localDateTime,time_zone AS timeZone,disambiguation,due_at AS dueAt,
      misfire_policy AS misfirePolicy,background_allowed AS backgroundAllowed,state,task_id AS taskId,
      created_at AS createdAt,updated_at AS updatedAt,promoted_at AS promotedAt,
      recurrence_json AS recurrenceJson,occurrence_index AS occurrenceIndex,
      terminal_reason AS terminalReason,
      (SELECT count(*)+coalesce(sum(o.coalesced_count),0) FROM personal_agent_schedule_occurrences o WHERE o.schedule_id=personal_agent_schedules.id) AS occurrenceCount,
      (SELECT task_id FROM personal_agent_schedule_occurrences o WHERE o.schedule_id=personal_agent_schedules.id
        AND o.state='promoted' ORDER BY o.occurrence_key DESC,o.id DESC LIMIT 1) AS lastTaskId
      FROM personal_agent_schedules WHERE project_id=? AND agent_id=?
      ORDER BY due_at ASC,id ASC LIMIT ?`).all(projectId, agentId, boundedLimit + 1) as PersonalAgentScheduleRow[];
    return { schedules: rows.slice(0, boundedLimit).map(row => this.personalAgentScheduleFromRow(row)),
      truncated: rows.length > boundedLimit };
  }

  disablePersonalAgentSchedule(projectId: string, agentId: string, scheduleId: string): PersonalAgentSchedule | undefined {
    return this.transaction(() => {
      if (!this.getPersonalAgent(projectId, agentId)) return undefined;
      const schedule = this.getPersonalAgentScheduleRow(projectId, agentId, scheduleId);
      if (!schedule) return undefined;
      if (schedule.state === 'promoted' || schedule.state === 'skipped') throw new Error('SCHEDULE_NOT_DISABLEABLE');
      if (schedule.state === 'scheduled') {
        const now = new Date().toISOString();
        const changed = this.db.prepare(`UPDATE personal_agent_schedules SET state='disabled',updated_at=?
          WHERE project_id=? AND agent_id=? AND id=? AND state='scheduled'`).run(now, projectId, agentId, scheduleId);
        if (changed.changes === 1) this.event(projectId, 'personal-agent.schedule-disabled', { scheduleId, agentId });
      }
      return this.getPersonalAgentScheduleRow(projectId, agentId, scheduleId);
    });
  }

  promoteDuePersonalAgentSchedules(instanceId: string, now = new Date().toISOString(), limit = 20): number {
    const nowMs = Date.parse(now);
    if (!Number.isFinite(nowMs)) throw new Error('INVALID_SCHEDULE_PROMOTION_TIME');
    const instant = new Date(nowMs).toISOString();
    const boundedLimit = Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : 20, 100));
    return this.transaction(() => {
      const owner = this.db.prepare(`SELECT 1 FROM personal_agent_daemon_runtime r
        JOIN personal_agent_daemon_settings s ON s.id=1 AND s.enabled=1
        WHERE r.id=1 AND r.instance_id=? AND r.status='running' AND r.lease_expires_at>?
          AND r.active_task_id IS NULL`).get(instanceId, instant);
      if (!owner) return 0;
      const rows = this.db.prepare(`SELECT id,project_id AS projectId,agent_id AS agentId,objective,
        local_datetime AS localDateTime,time_zone AS timeZone,disambiguation,due_at AS dueAt,
        misfire_policy AS misfirePolicy,background_allowed AS backgroundAllowed,profile_snapshot_json AS profileSnapshotJson,
        recurrence_json AS recurrenceJson,next_local_datetime AS nextLocalDateTime,occurrence_index AS occurrenceIndex
        FROM personal_agent_schedules s WHERE s.state='scheduled' AND s.due_at<=?
          AND (
            -- One-time skipped misfires can be retired even while their agent is paused.
            (s.recurrence_json IS NULL AND s.misfire_policy='skip' AND s.due_at<?)
            OR EXISTS (SELECT 1 FROM personal_agents a WHERE a.project_id=s.project_id AND a.id=s.agent_id
              AND a.state='active' AND (s.background_allowed=0 OR a.privacy='local-only'))
          ) ORDER BY s.due_at,s.id LIMIT ?`)
        .all(instant, new Date(nowMs - PERSONAL_AGENT_SCHEDULE_MISFIRE_GRACE_MS).toISOString(), boundedLimit) as Array<{ id: string; projectId: string; agentId: string; objective: string; localDateTime: string;
          timeZone: string; disambiguation: 'earlier' | 'later' | null; dueAt: string;
          misfirePolicy: PersonalAgentScheduleMisfirePolicy; backgroundAllowed: number; profileSnapshotJson: string;
          recurrenceJson: string | null; nextLocalDateTime: string | null; occurrenceIndex: number }>;
      let promoted = 0;
      for (const row of rows) {
        // A single damaged persisted schedule must not roll back other due work
        // or permanently crash the daemon. Unexpected storage errors still abort
        // the outer transaction. Savepoints also undo any partial task creation.
        this.db.exec('SAVEPOINT promote_one_schedule');
        try {
          const due = new Date(row.dueAt);
          if (!Number.isFinite(due.getTime()) || due.toISOString() !== row.dueAt) throw new Error('PERSONAL_AGENT_SCHEDULE_CORRUPT');
          if (row.recurrenceJson !== null) {
            promoted += this.promoteRecurringPersonalAgentSchedule(row, instant, nowMs);
            continue;
          }
          if (row.misfirePolicy === 'skip' && nowMs - Date.parse(row.dueAt) > PERSONAL_AGENT_SCHEDULE_MISFIRE_GRACE_MS) {
            const changed = this.db.prepare(`UPDATE personal_agent_schedules SET state='skipped',updated_at=?
              WHERE id=? AND project_id=? AND state='scheduled'`).run(instant, row.id, row.projectId);
            if (changed.changes === 1) this.event(row.projectId, 'personal-agent.schedule-skipped', {
              scheduleId: row.id, agentId: row.agentId, dueAt: row.dueAt, misfirePolicy: row.misfirePolicy
            });
            continue;
          }
          const agent = this.db.prepare(`SELECT state,privacy FROM personal_agents WHERE project_id=? AND id=?`)
            .get(row.projectId, row.agentId) as { state: PersonalAgentState; privacy: PersonalAgentPrivacy } | undefined;
          if (!agent || agent.state !== 'active' || (row.backgroundAllowed === 1 && agent.privacy !== 'local-only')) continue;
          const snapshot = this.readPersonalAgentContextSnapshot(row.profileSnapshotJson);
          if (row.backgroundAllowed === 1 && snapshot.privacy !== 'local-only') throw new Error('PERSONAL_AGENT_SCHEDULE_CORRUPT');
          const taskId = randomUUID();
          this.db.prepare(`INSERT INTO tasks(id,project_id,objective,state,revision,evidence,idempotency_key,created_at,updated_at)
            VALUES(?,?,?,'queued',0,NULL,NULL,?,?)`).run(taskId, row.projectId, row.objective, instant, instant);
          this.db.prepare(`INSERT INTO personal_agent_tasks(project_id,agent_id,task_id,created_at,profile_snapshot_json,background_allowed)
            VALUES(?,?,?,?,?,?)`).run(row.projectId, row.agentId, taskId, instant, row.profileSnapshotJson, row.backgroundAllowed);
          const changed = this.db.prepare(`UPDATE personal_agent_schedules SET state='promoted',task_id=?,promoted_at=?,updated_at=?
            WHERE id=? AND project_id=? AND state='scheduled'`).run(taskId, instant, instant, row.id, row.projectId);
          if (changed.changes !== 1) throw new Error('PERSONAL_AGENT_SCHEDULE_PROMOTION_RACE');
          this.event(row.projectId, 'task.created', { id: taskId, state: 'queued', scheduled: true });
          this.event(row.projectId, 'personal-agent.task-linked', { agentId: row.agentId, taskId });
          this.event(row.projectId, 'personal-agent.schedule-promoted', { scheduleId: row.id, agentId: row.agentId,
            taskId, backgroundAllowed: row.backgroundAllowed === 1 });
          promoted++;
        } catch (error) {
          this.db.exec('ROLLBACK TO promote_one_schedule');
          const invalid = error instanceof Error && [
            'PERSONAL_AGENT_SCHEDULE_CORRUPT', 'PERSONAL_AGENT_CONTEXT_SNAPSHOT_INVALID',
            'INVALID_SCHEDULE_LOCAL_DATETIME', 'INVALID_SCHEDULE_TIME_ZONE',
            'SCHEDULE_DST_DISAMBIGUATION_REQUIRED'
          ].includes(error.message);
          if (!invalid) throw error;
          const disabled = this.db.prepare(`UPDATE personal_agent_schedules SET state='disabled',updated_at=?
            WHERE id=? AND project_id=? AND state='scheduled'`).run(instant, row.id, row.projectId);
          if (disabled.changes !== 1) throw new Error('PERSONAL_AGENT_SCHEDULE_PROMOTION_RACE');
          this.event(row.projectId, 'personal-agent.schedule-disabled', {
            scheduleId: row.id, agentId: row.agentId, reason: 'invalid-persisted-schedule'
          });
        } finally { this.db.exec('RELEASE promote_one_schedule'); }
      }
      return promoted;
    });
  }

  private promoteRecurringPersonalAgentSchedule(row: {
    id: string; projectId: string; agentId: string; objective: string; timeZone: string;
    disambiguation: 'earlier' | 'later' | null; dueAt: string; misfirePolicy: PersonalAgentScheduleMisfirePolicy;
    backgroundAllowed: number; profileSnapshotJson: string; recurrenceJson: string | null; nextLocalDateTime: string | null;
    occurrenceIndex: number;
  }, instant: string, nowMs: number): number {
    if (row.recurrenceJson === null || !row.nextLocalDateTime || row.disambiguation === null) throw new Error('PERSONAL_AGENT_SCHEDULE_CORRUPT');
    let recurrence: ScheduleRecurrence;
    try { recurrence = normalizeScheduleRecurrence(JSON.parse(row.recurrenceJson) as unknown); }
    catch { throw new Error('PERSONAL_AGENT_SCHEDULE_CORRUPT'); }
    const agent = this.db.prepare(`SELECT state,privacy FROM personal_agents WHERE project_id=? AND id=?`)
      .get(row.projectId, row.agentId) as { state: PersonalAgentState; privacy: PersonalAgentPrivacy } | undefined;
    if (!agent || agent.state !== 'active' || (row.backgroundAllowed === 1 && agent.privacy !== 'local-only')) return 0;
    const snapshot = this.readPersonalAgentContextSnapshot(row.profileSnapshotJson);
    if (row.backgroundAllowed === 1 && snapshot.privacy !== 'local-only') throw new Error('PERSONAL_AGENT_SCHEDULE_CORRUPT');

    const occurrenceId = randomUUID();
    const overdueSkip = row.misfirePolicy === 'skip' && nowMs - Date.parse(row.dueAt) > PERSONAL_AGENT_SCHEDULE_MISFIRE_GRACE_MS;
    const localNow = recurringScheduleCutoffAt(instant, row.timeZone, row.nextLocalDateTime, row.disambiguation);
    const coalescedCount = countRecurringLocalOccurrences(row.nextLocalDateTime, recurrence, localNow);
    const coalescedThroughLocalDateTime = coalescedCount > 0
      ? lastRecurringLocalDateTimeThrough(row.nextLocalDateTime, recurrence, localNow) : null;
    let taskId: string | null = null;
    if (overdueSkip) {
      this.db.prepare(`INSERT INTO personal_agent_schedule_occurrences
        (id,project_id,schedule_id,occurrence_key,local_datetime,due_at,state,task_id,coalesced_count,coalesced_through_local_datetime,created_at)
        VALUES(?,?,?,?,?,?,'skipped',NULL,?,?,?)`).run(occurrenceId, row.projectId, row.id, row.nextLocalDateTime, row.nextLocalDateTime,
          row.dueAt, coalescedCount, coalescedThroughLocalDateTime, instant);
      this.event(row.projectId, 'personal-agent.schedule-skipped', { scheduleId: row.id, agentId: row.agentId,
        dueAt: row.dueAt, localDateTime: row.nextLocalDateTime, reason: 'misfire', misfirePolicy: row.misfirePolicy,
        coalescedCount, coalescedThroughLocalDateTime });
    } else {
      taskId = randomUUID();
      this.db.prepare(`INSERT INTO tasks(id,project_id,objective,state,revision,evidence,idempotency_key,created_at,updated_at)
        VALUES(?,?,?,'queued',0,NULL,NULL,?,?)`).run(taskId, row.projectId, row.objective, instant, instant);
      this.db.prepare(`INSERT INTO personal_agent_tasks(project_id,agent_id,task_id,created_at,profile_snapshot_json,background_allowed)
        VALUES(?,?,?,?,?,?)`).run(row.projectId, row.agentId, taskId, instant, row.profileSnapshotJson, row.backgroundAllowed);
      this.db.prepare(`INSERT INTO personal_agent_schedule_occurrences
        (id,project_id,schedule_id,occurrence_key,local_datetime,due_at,state,task_id,coalesced_count,coalesced_through_local_datetime,created_at)
        VALUES(?,?,?,?,?,?,'promoted',?,?,?,?)`).run(occurrenceId, row.projectId, row.id, row.nextLocalDateTime, row.nextLocalDateTime,
          row.dueAt, taskId, coalescedCount, coalescedThroughLocalDateTime, instant);
      this.event(row.projectId, 'task.created', { id: taskId, state: 'queued', scheduled: true, recurring: true });
      this.event(row.projectId, 'personal-agent.task-linked', { agentId: row.agentId, taskId });
      this.event(row.projectId, 'personal-agent.schedule-promoted', { scheduleId: row.id, agentId: row.agentId,
        taskId, occurrenceKey: row.nextLocalDateTime, backgroundAllowed: row.backgroundAllowed === 1, recurring: true,
        coalescedCount, coalescedThroughLocalDateTime });
    }
    if (coalescedCount > 0) this.event(row.projectId, 'personal-agent.schedule-occurrences-coalesced', {
      scheduleId: row.id, agentId: row.agentId, count: coalescedCount,
      throughLocalDateTime: coalescedThroughLocalDateTime, misfirePolicy: row.misfirePolicy
    });

    let previous = row.nextLocalDateTime;
    let nextLocalDateTime: string;
    try { nextLocalDateTime = nextRecurringLocalDateTime(previous, recurrence, localNow); }
    catch (error) {
      if (!(error instanceof Error) || error.message !== 'INVALID_SCHEDULE_LOCAL_DATETIME') throw error;
      const changed = this.db.prepare(`UPDATE personal_agent_schedules SET state='disabled',terminal_reason='date-range-exhausted',updated_at=?
        WHERE id=? AND project_id=? AND state='scheduled'`).run(instant, row.id, row.projectId);
      if (changed.changes !== 1) throw new Error('PERSONAL_AGENT_SCHEDULE_PROMOTION_RACE');
      this.event(row.projectId, 'personal-agent.schedule-ended', { scheduleId: row.id, agentId: row.agentId,
        reason: 'date-range-exhausted', lastTaskId: taskId, recurring: true });
      return taskId ? 1 : 0;
    }
    let nextResolution = resolveRecurringScheduleOccurrence(nextLocalDateTime, row.timeZone, row.disambiguation);
    let skippedGaps = 0;
    while (nextResolution.kind === 'gap' && skippedGaps < 8) {
      this.db.prepare(`INSERT INTO personal_agent_schedule_occurrences
        (id,project_id,schedule_id,occurrence_key,local_datetime,due_at,state,task_id,created_at)
        VALUES(?,?,?,?,?,NULL,'skipped',NULL,?)`).run(randomUUID(), row.projectId, row.id,
          nextResolution.localDateTime, nextResolution.localDateTime, instant);
      this.event(row.projectId, 'personal-agent.schedule-skipped', { scheduleId: row.id, agentId: row.agentId,
        localDateTime: nextResolution.localDateTime, reason: 'daylight-saving-gap', recurring: true });
      previous = nextResolution.localDateTime;
      nextLocalDateTime = nextRecurringLocalDateTime(previous, recurrence, localNow);
      nextResolution = resolveRecurringScheduleOccurrence(nextLocalDateTime, row.timeZone, row.disambiguation);
      skippedGaps++;
    }
    if (nextResolution.kind !== 'resolved') throw new Error('PERSONAL_AGENT_SCHEDULE_ADVANCE_LIMIT');
    const nextOccurrenceIndex = row.occurrenceIndex + 1 + coalescedCount + skippedGaps;
    const changed = this.db.prepare(`UPDATE personal_agent_schedules SET due_at=?,next_local_datetime=?,occurrence_index=?,updated_at=?
      WHERE id=? AND project_id=? AND state='scheduled' AND recurrence_json IS NOT NULL`)
      .run(nextResolution.dueAt, nextLocalDateTime, nextOccurrenceIndex, instant, row.id, row.projectId);
    if (changed.changes !== 1) throw new Error('PERSONAL_AGENT_SCHEDULE_PROMOTION_RACE');
    this.event(row.projectId, 'personal-agent.schedule-advanced', { scheduleId: row.id, agentId: row.agentId,
      nextDueAt: nextResolution.dueAt, nextLocalDateTime, timeZone: row.timeZone, occurrenceIndex: nextOccurrenceIndex,
      outcome: overdueSkip ? 'skipped' : 'promoted', taskId, coalescedCount, coalescedThroughLocalDateTime });
    return taskId ? 1 : 0;
  }

  private personalAgentEventTriggerFromRow(row: PersonalAgentEventTriggerRow): PersonalAgentEventTrigger {
    const quietHours = row.quietHoursStart && row.quietHoursEnd && row.timeZone
      ? { start: row.quietHoursStart, end: row.quietHoursEnd, timeZone: row.timeZone } : null;
    return { id: row.id, projectId: row.projectId, agentId: row.agentId, eventType: row.eventType, objective: row.objective,
      backgroundAllowed: row.backgroundAllowed === 1, notificationsEnabled: row.notificationsEnabled === 1,
      quietHours, state: row.state, lastSequence: row.lastSequence, createdAt: row.createdAt, updatedAt: row.updatedAt };
  }

  private getPersonalAgentEventTriggerRow(projectId: string, agentId: string, triggerId: string): PersonalAgentEventTriggerRow | undefined {
    const row = this.db.prepare(`SELECT id,project_id AS projectId,agent_id AS agentId,event_type AS eventType,objective,
      background_allowed AS backgroundAllowed,notifications_enabled AS notificationsEnabled,
      quiet_hours_start AS quietHoursStart,quiet_hours_end AS quietHoursEnd,time_zone AS timeZone,state,
      last_sequence AS lastSequence,created_at AS createdAt,updated_at AS updatedAt
      FROM personal_agent_event_triggers WHERE project_id=? AND agent_id=? AND id=?`)
      .get(projectId, agentId, triggerId) as PersonalAgentEventTriggerRow | undefined;
    return row;
  }

  createPersonalAgentEventTrigger(projectId: string, agentId: string, input: CreatePersonalAgentEventTriggerInput, idempotencyKey: string):
    { trigger: PersonalAgentEventTrigger; created: boolean } {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    if (!Value.Check(createPersonalAgentEventTriggerSchema, input)) throw new Error('INVALID_PERSONAL_AGENT_EVENT_TRIGGER');
    if (typeof idempotencyKey !== 'string' || !/^\S[\s\S]{0,127}$/.test(idempotencyKey)) throw new Error('INVALID_IDEMPOTENCY_KEY');
    const objective = input.objective.trim();
    const quietHours = input.quietHours;
    if (quietHours) notificationAvailableAt(new Date().toISOString(), quietHours);
    const request = { eventType: input.eventType, objective, backgroundAllowed: input.backgroundAllowed,
      notificationsEnabled: input.notificationsEnabled, quietHours };
    const requestSha256 = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    return this.transaction(() => {
      const prior = this.db.prepare(`SELECT id,request_sha256 AS requestSha256 FROM personal_agent_event_triggers
        WHERE project_id=? AND agent_id=? AND idempotency_key=?`).get(projectId, agentId, idempotencyKey) as
          { id: string; requestSha256: string } | undefined;
      if (prior) {
        if (prior.requestSha256 !== requestSha256) throw new Error('IDEMPOTENCY_CONFLICT');
        const row = this.getPersonalAgentEventTriggerRow(projectId, agentId, prior.id);
        if (!row) throw new Error('PERSONAL_AGENT_EVENT_TRIGGER_CORRUPT');
        return { trigger: this.personalAgentEventTriggerFromRow(row), created: false };
      }
      const agent = this.getPersonalAgent(projectId, agentId);
      if (!agent) throw new Error('PERSONAL_AGENT_NOT_FOUND');
      if (agent.state !== 'active') throw new Error('PERSONAL_AGENT_NOT_ACTIVE');
      if (input.backgroundAllowed && agent.privacy !== 'local-only') throw new Error('EVENT_TRIGGER_BACKGROUND_REQUIRES_LOCAL_ONLY');
      const now = new Date().toISOString();
      const id = randomUUID();
      const cursor = Number((this.db.prepare('SELECT COALESCE(MAX(sequence),0) AS sequence FROM events WHERE scope_id=?')
        .get(projectId) as { sequence: number }).sequence);
      this.db.prepare(`INSERT INTO personal_agent_event_triggers(id,project_id,agent_id,idempotency_key,request_sha256,
        event_type,objective,background_allowed,notifications_enabled,quiet_hours_start,quiet_hours_end,time_zone,state,
        last_sequence,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'enabled',?,?,?)`)
        .run(id, projectId, agentId, idempotencyKey, requestSha256, input.eventType, objective,
          input.backgroundAllowed ? 1 : 0, input.notificationsEnabled ? 1 : 0,
          quietHours?.start ?? null, quietHours?.end ?? null, quietHours?.timeZone ?? null, cursor, now, now);
      this.event(projectId, 'personal-agent.trigger-created', { triggerId: id, agentId, eventType: input.eventType,
        backgroundAllowed: input.backgroundAllowed, notificationsEnabled: input.notificationsEnabled });
      const row = this.getPersonalAgentEventTriggerRow(projectId, agentId, id);
      if (!row) throw new Error('PERSONAL_AGENT_EVENT_TRIGGER_CORRUPT');
      return { trigger: this.personalAgentEventTriggerFromRow(row), created: true };
    });
  }

  updatePersonalAgentTriggerNotifications(projectId: string, agentId: string, triggerId: string, input: { notificationsEnabled: boolean; quietHours: QuietHours | null }) {
    if (input.quietHours) notificationAvailableAt(new Date().toISOString(), input.quietHours);
    return this.transaction(() => {
      const row = this.getPersonalAgentEventTriggerRow(projectId, agentId, triggerId);
      if (!row) return undefined;
      if (row.state !== 'enabled') throw new Error('PERSONAL_AGENT_TRIGGER_DISABLED');
      const now = new Date().toISOString();
      const quiet = input.quietHours;
      this.db.prepare(`UPDATE personal_agent_event_triggers SET notifications_enabled=?,quiet_hours_start=?,quiet_hours_end=?,time_zone=?,updated_at=?
        WHERE project_id=? AND agent_id=? AND id=? AND state='enabled'`).run(input.notificationsEnabled ? 1 : 0,
          quiet?.start ?? null, quiet?.end ?? null, quiet?.timeZone ?? null, now, projectId, agentId, triggerId);
      if (!input.notificationsEnabled) {
        this.db.prepare(`UPDATE personal_agent_trigger_fires SET notification_state='suppressed',notification_due_at=NULL,updated_at=?
          WHERE project_id=? AND trigger_id=? AND notification_state='pending'`).run(now, projectId, triggerId);
      } else {
        const due = notificationAvailableAt(now, quiet);
        this.db.prepare(`UPDATE personal_agent_trigger_fires SET notification_due_at=?,updated_at=?
          WHERE project_id=? AND trigger_id=? AND notification_state='pending'`).run(due, now, projectId, triggerId);
      }
      this.event(projectId, 'personal-agent.trigger-notifications-updated', { triggerId, agentId, notificationsEnabled: input.notificationsEnabled });
      return this.personalAgentEventTriggerFromRow(this.getPersonalAgentEventTriggerRow(projectId, agentId, triggerId)!);
    });
  }

  listPersonalAgentTriggerFires(projectId: string, agentId: string, triggerId: string, before?: number) {
    if (!this.getPersonalAgentEventTriggerRow(projectId, agentId, triggerId)) return undefined;
    if (before !== undefined && (!Number.isSafeInteger(before) || before < 1)) throw new Error('INVALID_TRIGGER_CURSOR');
    const rows = this.db.prepare(`SELECT f.id,f.source_sequence AS sourceSequence,f.source_event_type AS sourceEventType,
      f.source_task_id AS sourceTaskId,f.task_id AS taskId,f.notification_state AS notificationState,
      f.notification_due_at AS notificationDueAt,f.created_at AS createdAt FROM personal_agent_trigger_fires f
      JOIN tasks t ON t.project_id=f.project_id AND t.id=f.source_task_id
      WHERE f.project_id=? AND f.trigger_id=? AND (? IS NULL OR f.source_sequence<?)
      AND NOT EXISTS(SELECT 1 FROM conversation_tasks ct JOIN conversations c ON c.id=ct.conversation_id
        WHERE ct.task_id IN (f.source_task_id,f.task_id) AND (c.is_temporary=1 OR c.deleted_at IS NOT NULL))
      ORDER BY f.source_sequence DESC LIMIT 26`).all(projectId, triggerId, before ?? null, before ?? null) as Array<{
        id: string; sourceSequence: number; sourceEventType: 'task.failed' | 'task.blocked'; sourceTaskId: string; taskId: string;
        notificationState: 'disabled' | 'pending' | 'delivered' | 'suppressed'; notificationDueAt: string | null; createdAt: string;
      }>;
    return { fires: rows.slice(0, 25), nextBefore: rows.length > 25 ? rows[24]!.sourceSequence : null };
  }

  listPersonalAgentEventTriggers(projectId: string, agentId: string, limit = 100):
    { triggers: PersonalAgentEventTrigger[]; truncated: boolean } | undefined {
    if (!this.getPersonalAgent(projectId, agentId)) return undefined;
    const boundedLimit = Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : 100, 200));
    const rows = this.db.prepare(`SELECT id,project_id AS projectId,agent_id AS agentId,event_type AS eventType,objective,
      background_allowed AS backgroundAllowed,notifications_enabled AS notificationsEnabled,
      quiet_hours_start AS quietHoursStart,quiet_hours_end AS quietHoursEnd,time_zone AS timeZone,state,
      last_sequence AS lastSequence,created_at AS createdAt,updated_at AS updatedAt
      FROM personal_agent_event_triggers WHERE project_id=? AND agent_id=? ORDER BY created_at DESC,id DESC LIMIT ?`)
      .all(projectId, agentId, boundedLimit + 1) as PersonalAgentEventTriggerRow[];
    return { triggers: rows.slice(0, boundedLimit).map(row => this.personalAgentEventTriggerFromRow(row)), truncated: rows.length > boundedLimit };
  }

  disablePersonalAgentEventTrigger(projectId: string, agentId: string, triggerId: string):
    { trigger: PersonalAgentEventTrigger; activeTaskIds: string[] } | undefined {
    return this.transaction(() => this.disablePersonalAgentEventTriggerInTransaction(projectId, agentId, triggerId));
  }

  private disablePersonalAgentEventTriggerInTransaction(projectId: string, agentId: string, triggerId: string):
    { trigger: PersonalAgentEventTrigger; activeTaskIds: string[] } | undefined {
      if (!this.getPersonalAgent(projectId, agentId)) return undefined;
      const trigger = this.getPersonalAgentEventTriggerRow(projectId, agentId, triggerId);
      if (!trigger) return undefined;
      const now = new Date().toISOString();
      if (trigger.state === 'enabled') {
        this.db.prepare(`UPDATE personal_agent_event_triggers SET state='disabled',updated_at=? WHERE project_id=? AND agent_id=? AND id=? AND state='enabled'`)
          .run(now, projectId, agentId, triggerId);
        this.db.prepare(`UPDATE personal_agent_trigger_fires SET notification_state='suppressed',notification_due_at=NULL,updated_at=?
          WHERE project_id=? AND trigger_id=? AND notification_state='pending'`).run(now, projectId, triggerId);
        const tasks = this.db.prepare(`SELECT t.id AS taskId,t.state,t.revision,pat.background_allowed AS backgroundAllowed
          FROM personal_agent_trigger_fires f JOIN tasks t ON t.project_id=f.project_id AND t.id=f.task_id
          JOIN personal_agent_tasks pat ON pat.project_id=f.project_id AND pat.task_id=f.task_id AND pat.agent_id=?
          WHERE f.project_id=? AND f.trigger_id=? AND t.state IN ('queued','paused','running','waiting','verifying','recovering')`)
          .all(agentId, projectId, triggerId) as Array<{ taskId: string; state: TaskState; revision: number; backgroundAllowed: number }>;
        this.db.prepare(`UPDATE personal_agent_tasks SET background_allowed=0 WHERE project_id=? AND agent_id=?
          AND task_id IN (SELECT task_id FROM personal_agent_trigger_fires WHERE project_id=? AND trigger_id=?)`)
          .run(projectId, agentId, projectId, triggerId);
        const activeTaskIds: string[] = [];
        for (const task of tasks) {
          if (task.state === 'queued' || task.state === 'paused') this.transitionTaskInTransaction(projectId, task.taskId, task.revision, 'cancelled');
          else activeTaskIds.push(task.taskId);
        }
        this.event(projectId, 'personal-agent.trigger-revoked', { triggerId, agentId, cancelledQueued: tasks.filter(task => task.state === 'queued').length,
          cancelledPaused: tasks.filter(task => task.state === 'paused').length,
          activeTasks: activeTaskIds.length });
      }
      const row = this.getPersonalAgentEventTriggerRow(projectId, agentId, triggerId);
      if (!row) throw new Error('PERSONAL_AGENT_EVENT_TRIGGER_CORRUPT');
      const activeTaskIds = this.db.prepare(`SELECT t.id AS taskId FROM personal_agent_trigger_fires f
        JOIN tasks t ON t.project_id=f.project_id AND t.id=f.task_id
        WHERE f.project_id=? AND f.trigger_id=? AND t.state IN ('running','waiting','verifying','recovering')`)
        .all(projectId, triggerId).map(result => (result as { taskId: string }).taskId);
      return { trigger: this.personalAgentEventTriggerFromRow(row), activeTaskIds };
  }

  /** Fail closed for damaged persisted quiet hours without blocking other triggers. */
  private validPersonalAgentTriggerQuietHours(start: string | null, end: string | null, timeZone: string | null): boolean {
    if (start === null && end === null && timeZone === null) return true;
    const clock = /^([01][0-9]|2[0-3]):[0-5][0-9]$/u;
    if (typeof start !== 'string' || typeof end !== 'string' || typeof timeZone !== 'string' ||
      !clock.test(start) || !clock.test(end) || start === end || !timeZone.length || timeZone.length > 128) return false;
    try { new Intl.DateTimeFormat('en', { timeZone }).format(0); return true; }
    catch { return false; }
  }

  private disableInvalidPersonalAgentTrigger(projectId: string, agentId: string, triggerId: string): void {
    const result = this.disablePersonalAgentEventTriggerInTransaction(projectId, agentId, triggerId);
    if (!result || result.trigger.state !== 'disabled') throw new Error('PERSONAL_AGENT_EVENT_TRIGGER_DISABLE_FAILED');
    this.event(projectId, 'personal-agent.trigger-invalid', { triggerId, agentId, reason: 'invalid-persisted-quiet-hours' });
  }

  processPersonalAgentEventTriggers(instanceId: string, now = new Date().toISOString(), limit = 20): number {
    const nowMs = Date.parse(now);
    if (!Number.isFinite(nowMs)) throw new Error('INVALID_EVENT_TRIGGER_PROCESS_TIME');
    const instant = new Date(nowMs).toISOString();
    const boundedLimit = Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : 20, 100));
    return this.transaction(() => {
      const owner = this.db.prepare(`SELECT 1 FROM personal_agent_daemon_runtime r
        JOIN personal_agent_daemon_settings s ON s.id=1 AND s.enabled=1
        WHERE r.id=1 AND r.instance_id=? AND r.status='running' AND r.lease_expires_at>? AND r.active_task_id IS NULL`)
        .get(instanceId, instant);
      if (!owner) return 0;
      const cursor = this.db.prepare(`SELECT last_project_id AS projectId,last_trigger_id AS triggerId
        FROM personal_agent_event_trigger_poll_cursor WHERE id=1`).get() as { projectId: string; triggerId: string } | undefined;
      if (!cursor) throw new Error('PERSONAL_AGENT_EVENT_TRIGGER_POLL_CURSOR_MISSING');
      const triggerRows = this.db.prepare(`SELECT id,project_id AS projectId,agent_id AS agentId,event_type AS eventType,objective,
        background_allowed AS backgroundAllowed,notifications_enabled AS notificationsEnabled,
        quiet_hours_start AS quietHoursStart,quiet_hours_end AS quietHoursEnd,time_zone AS timeZone,state,
        last_sequence AS lastSequence,created_at AS createdAt,updated_at AS updatedAt
        FROM personal_agent_event_triggers WHERE state='enabled'
        ORDER BY CASE WHEN project_id>? OR (project_id=? AND id>?) THEN 0 ELSE 1 END,project_id,id LIMIT ?`)
        .all(cursor.projectId, cursor.projectId, cursor.triggerId, boundedLimit) as PersonalAgentEventTriggerRow[];
      let created = 0;
      for (const triggerRow of triggerRows) {
        if (!this.validPersonalAgentTriggerQuietHours(triggerRow.quietHoursStart, triggerRow.quietHoursEnd, triggerRow.timeZone)) {
          this.disableInvalidPersonalAgentTrigger(triggerRow.projectId, triggerRow.agentId, triggerRow.id);
          continue;
        }
        const trigger = this.personalAgentEventTriggerFromRow(triggerRow);
        const sourceEvents = this.db.prepare(`SELECT sequence,id,type,payload,created_at AS createdAt FROM events
          WHERE scope_id=? AND sequence>? ORDER BY sequence LIMIT ?`).all(trigger.projectId, trigger.lastSequence, boundedLimit) as
            Array<{ sequence: number; id: string; type: string; payload: string; createdAt: string }>;
        let lastSequence = trigger.lastSequence;
        for (const sourceEvent of sourceEvents) {
          lastSequence = sourceEvent.sequence;
          if (sourceEvent.type !== 'task.transitioned') continue;
          let payload: unknown;
          try { payload = JSON.parse(sourceEvent.payload) as unknown; } catch { continue; }
          if (!payload || typeof payload !== 'object' || Array.isArray(payload)) continue;
          const record = payload as Record<string, unknown>;
          const state = record.to;
          const sourceTaskId = record.id;
          const eventType = state === 'failed' ? 'task.failed' : state === 'blocked' ? 'task.blocked' : null;
          if (!eventType || eventType !== trigger.eventType || typeof sourceTaskId !== 'string' || !sourceTaskId || sourceTaskId.length > 128) continue;
          const alreadyPersonalAgentTask = this.db.prepare(`SELECT 1 FROM personal_agent_tasks WHERE project_id=? AND task_id=?`)
            .get(trigger.projectId, sourceTaskId);
          if (alreadyPersonalAgentTask) continue;
          const agent = this.getPersonalAgent(trigger.projectId, trigger.agentId);
          if (!agent || agent.state !== 'active') continue;
          const backgroundAllowed = trigger.backgroundAllowed && agent.privacy === 'local-only';
          const profileSnapshot = JSON.stringify({ name: agent.name, goal: agent.goal, personality: agent.personality,
            instructions: agent.instructions, privacy: agent.privacy });
          const taskId = randomUUID();
          const objective = `${trigger.objective}\n\nA project task changed to ${eventType === 'task.failed' ? 'failed' : 'blocked'}. Review the saved task records for task ID ${sourceTaskId}, then report what needs attention.`;
          const exists = this.db.prepare(`SELECT 1 FROM personal_agent_trigger_fires WHERE project_id=? AND trigger_id=? AND source_event_id=?`)
            .get(trigger.projectId, trigger.id, sourceEvent.id);
          if (exists) continue;
          this.db.prepare(`INSERT INTO tasks(id,project_id,objective,state,revision,evidence,idempotency_key,created_at,updated_at)
            VALUES(?,?,?,'queued',0,NULL,NULL,?,?)`).run(taskId, trigger.projectId, objective, instant, instant);
          this.db.prepare(`INSERT INTO personal_agent_tasks(project_id,agent_id,task_id,created_at,profile_snapshot_json,background_allowed)
            VALUES(?,?,?,?,?,?)`).run(trigger.projectId, trigger.agentId, taskId, instant, profileSnapshot, backgroundAllowed ? 1 : 0);
          const quietHours = trigger.quietHours;
          const notificationDueAt = trigger.notificationsEnabled ? notificationAvailableAt(instant, quietHours) : null;
          const notificationState = trigger.notificationsEnabled ? 'pending' : 'disabled';
          this.db.prepare(`INSERT INTO personal_agent_trigger_fires(id,project_id,trigger_id,source_event_id,source_sequence,
            source_event_type,source_task_id,task_id,notification_state,notification_due_at,created_at,updated_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(randomUUID(), trigger.projectId, trigger.id, sourceEvent.id,
              sourceEvent.sequence, eventType, sourceTaskId, taskId, notificationState, notificationDueAt, instant, instant);
          this.event(trigger.projectId, 'task.created', { id: taskId, state: 'queued', triggered: true });
          this.event(trigger.projectId, 'personal-agent.task-linked', { agentId: trigger.agentId, taskId });
          this.event(trigger.projectId, 'personal-agent.trigger-fired', { triggerId: trigger.id, agentId: trigger.agentId,
            eventType, sourceTaskId, taskId, backgroundAllowed });
          created++;
        }
        if (lastSequence !== trigger.lastSequence) {
          this.db.prepare(`UPDATE personal_agent_event_triggers SET last_sequence=?,updated_at=? WHERE project_id=? AND agent_id=? AND id=? AND state='enabled'`)
            .run(lastSequence, instant, trigger.projectId, trigger.agentId, trigger.id);
        }
        this.db.prepare(`UPDATE personal_agent_event_trigger_poll_cursor SET last_project_id=?,last_trigger_id=? WHERE id=1`)
          .run(trigger.projectId, trigger.id);
      }
      return created;
    });
  }

  deliverDuePersonalAgentTriggerNotifications(instanceId: string, now = new Date().toISOString(), limit = 20): number {
    const nowMs = Date.parse(now);
    if (!Number.isFinite(nowMs)) throw new Error('INVALID_EVENT_TRIGGER_NOTIFICATION_TIME');
    const instant = new Date(nowMs).toISOString();
    const boundedLimit = Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : 20, 100));
    return this.transaction(() => {
      const owner = this.db.prepare(`SELECT 1 FROM personal_agent_daemon_runtime r
        JOIN personal_agent_daemon_settings s ON s.id=1 AND s.enabled=1
        WHERE r.id=1 AND r.instance_id=? AND r.status='running' AND r.lease_expires_at>? AND r.active_task_id IS NULL`)
        .get(instanceId, instant);
      if (!owner) return 0;
      const due = this.db.prepare(`SELECT f.id,f.project_id AS projectId,f.trigger_id AS triggerId,
        f.source_event_type AS eventType,f.source_task_id AS sourceTaskId,f.task_id AS taskId,
        t.agent_id AS agentId,t.quiet_hours_start AS quietStart,t.quiet_hours_end AS quietEnd,t.time_zone AS timeZone
        FROM personal_agent_trigger_fires f JOIN personal_agent_event_triggers t
          ON t.project_id=f.project_id AND t.id=f.trigger_id
        WHERE f.notification_state='pending' AND f.notification_due_at<=? AND t.state='enabled' AND t.notifications_enabled=1
        ORDER BY f.notification_due_at,f.id LIMIT ?`).all(instant, boundedLimit) as Array<{
          id: string; projectId: string; triggerId: string; eventType: PersonalAgentEventTriggerType; sourceTaskId: string; taskId: string; agentId: string;
          quietStart: string | null; quietEnd: string | null; timeZone: string | null;
        }>;
      const update = this.db.prepare(`UPDATE personal_agent_trigger_fires SET notification_state='delivered',notification_due_at=NULL,updated_at=?
        WHERE id=? AND notification_state='pending'`);
      const defer = this.db.prepare(`UPDATE personal_agent_trigger_fires SET notification_due_at=?,updated_at=?
        WHERE id=? AND notification_state='pending'`);
      // A restored or older database may contain the journal event while its
      // fire still says pending. Reconcile that receipt without delivering a
      // second notification. Match the full scoped legacy event identity.
      const receipt = this.db.prepare(`SELECT 1 FROM events WHERE scope_id=? AND type='personal-agent.trigger-notification'
        AND json_extract(CASE WHEN json_valid(payload) THEN payload ELSE '{}' END,'$.triggerId')=?
        AND json_extract(CASE WHEN json_valid(payload) THEN payload ELSE '{}' END,'$.agentId')=?
        AND json_extract(CASE WHEN json_valid(payload) THEN payload ELSE '{}' END,'$.eventType')=?
        AND json_extract(CASE WHEN json_valid(payload) THEN payload ELSE '{}' END,'$.sourceTaskId')=?
        AND json_extract(CASE WHEN json_valid(payload) THEN payload ELSE '{}' END,'$.taskId')=? LIMIT 1`);
      let delivered = 0;
      for (const row of due) {
        if (!this.validPersonalAgentTriggerQuietHours(row.quietStart, row.quietEnd, row.timeZone)) {
          this.disableInvalidPersonalAgentTrigger(row.projectId, row.agentId, row.triggerId);
          continue;
        }
        const alreadyDelivered = !!receipt.get(row.projectId, row.triggerId, row.agentId, row.eventType, row.sourceTaskId, row.taskId);
        // A daemon may have been offline past the original due time. Re-evaluate
        // the current local window before surfacing a notification on recovery.
        if (!alreadyDelivered && row.quietStart && row.quietEnd && row.timeZone) {
          const available = notificationAvailableAt(instant, { start: row.quietStart, end: row.quietEnd, timeZone: row.timeZone });
          if (Date.parse(available) > nowMs) { defer.run(available, instant, row.id); continue; }
        }
        const changed = update.run(instant, row.id);
        if (changed.changes !== 1) continue;
        if (alreadyDelivered) continue;
        this.event(row.projectId, 'personal-agent.trigger-notification', { triggerId: row.triggerId, agentId: row.agentId,
          eventType: row.eventType, sourceTaskId: row.sourceTaskId, taskId: row.taskId });
        delivered++;
      }
      return delivered;
    });
  }

  listProjectPlugins(projectId: string): ProjectPlugin[] | undefined {
    if (!this.getProject(projectId)) return undefined;
    const rows = this.db.prepare(`SELECT project_id AS projectId,plugin_id AS pluginId,version,manifest_json AS manifestJson,
      configuration_json AS configurationJson,granted_permissions_json AS grantedPermissionsJson,manifest_sha256 AS manifestSha256,status,installed_at AS installedAt,updated_at AS updatedAt,revoked_at AS revokedAt
      FROM project_plugins WHERE project_id=? ORDER BY installed_at,plugin_id`).all(projectId) as Array<{
        projectId: string; pluginId: string; version: string; manifestJson: string; configurationJson: string; grantedPermissionsJson: string; manifestSha256: string;
        status: ProjectPluginStatus; installedAt: string; updatedAt: string; revokedAt: string | null
      }>;
    return rows.flatMap(row => {
      const plugin = this.projectPluginFromRow(row);
      return plugin ? [plugin] : [];
    });
  }

  getProjectPlugin(projectId: string, pluginId: string): ProjectPlugin | undefined {
    const row = this.db.prepare(`SELECT project_id AS projectId,plugin_id AS pluginId,version,manifest_json AS manifestJson,
      configuration_json AS configurationJson,granted_permissions_json AS grantedPermissionsJson,manifest_sha256 AS manifestSha256,status,installed_at AS installedAt,updated_at AS updatedAt,revoked_at AS revokedAt
      FROM project_plugins WHERE project_id=? AND plugin_id=?`).get(projectId, pluginId) as {
        projectId: string; pluginId: string; version: string; manifestJson: string; configurationJson: string; grantedPermissionsJson: string; manifestSha256: string;
        status: ProjectPluginStatus; installedAt: string; updatedAt: string; revokedAt: string | null
      } | undefined;
    return row ? this.projectPluginFromRow(row) : undefined;
  }

  installProjectPlugin(projectId: string, manifest: PluginManifest): ProjectPlugin {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    if (!isPluginManifest(manifest)) throw new Error('INVALID_PLUGIN_MANIFEST');
    const manifestSha256 = hashPluginManifest(manifest);
    const configuration = resolvePluginConfiguration(manifest, {});
    if (!configuration) throw new Error('INVALID_PLUGIN_CONFIGURATION');
    return this.transaction(() => {
      const existing = this.getProjectPlugin(projectId, manifest.id);
      if (existing) {
        if (existing.status === 'revoked') throw new Error('PLUGIN_REVOKED');
        return existing;
      }
      const now = new Date().toISOString();
      this.db.prepare(`INSERT INTO project_plugins(project_id,plugin_id,version,manifest_json,configuration_json,granted_permissions_json,manifest_sha256,status,installed_at,updated_at,revoked_at)
        VALUES(?,?,?,?,?, '[]',?,'disabled',?,?,NULL)`).run(projectId, manifest.id, manifest.version, JSON.stringify(manifest), JSON.stringify(configuration), manifestSha256, now, now);
      this.event(projectId, 'plugin.installed', { pluginId: manifest.id, version: manifest.version, manifestSha256, grantedPermissions: [] });
      return this.getProjectPlugin(projectId, manifest.id)!;
    });
  }

  updateProjectPlugin(projectId: string, manifest: PluginManifest): ProjectPlugin {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    if (!isPluginManifest(manifest)) throw new Error('INVALID_PLUGIN_MANIFEST');
    const manifestSha256 = hashPluginManifest(manifest);
    return this.transaction(() => {
      const current = this.getProjectPlugin(projectId, manifest.id);
      if (!current) throw new Error('PLUGIN_NOT_INSTALLED');
      if (current.status === 'revoked') throw new Error('PLUGIN_REVOKED');
      if (comparePluginVersions(manifest.version, current.version) <= 0) throw new Error('PLUGIN_UPDATE_NOT_NEWER');
      const now = new Date().toISOString();
      const configuration = resolvePluginConfiguration(manifest, {});
      if (!configuration) throw new Error('INVALID_PLUGIN_CONFIGURATION');
      this.db.prepare(`UPDATE project_plugins SET version=?,manifest_json=?,configuration_json=?,granted_permissions_json='[]',manifest_sha256=?,status='disabled',updated_at=?,revoked_at=NULL
        WHERE project_id=? AND plugin_id=?`).run(manifest.version, JSON.stringify(manifest), JSON.stringify(configuration), manifestSha256, now, projectId, manifest.id);
      this.event(projectId, 'plugin.updated', { pluginId: manifest.id, fromVersion: current.version, toVersion: manifest.version,
        manifestSha256, status: 'disabled', grantedPermissions: [] });
      return this.getProjectPlugin(projectId, manifest.id)!;
    });
  }

  setProjectPluginConfiguration(projectId: string, pluginId: string, input: unknown): ProjectPlugin {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    return this.transaction(() => {
      const current = this.getProjectPlugin(projectId, pluginId);
      if (!current) throw new Error('PLUGIN_NOT_INSTALLED');
      if (current.status === 'revoked') throw new Error('PLUGIN_REVOKED');
      const configuration = resolvePluginConfiguration(current.manifest, input);
      if (!configuration) throw new Error('INVALID_PLUGIN_CONFIGURATION');
      const now = new Date().toISOString();
      this.db.prepare('UPDATE project_plugins SET configuration_json=?,updated_at=? WHERE project_id=? AND plugin_id=?')
        .run(JSON.stringify(configuration), now, projectId, pluginId);
      this.event(projectId, 'plugin.configured', { pluginId, version: current.version,
        manifestSha256: current.manifestSha256, keys: Object.keys(configuration).sort() });
      return this.getProjectPlugin(projectId, pluginId)!;
    });
  }

  setProjectPluginStatus(projectId: string, pluginId: string, status: ProjectPluginStatus, permissionGrant?: PluginPermission[]): ProjectPlugin {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    return this.transaction(() => {
      const current = this.getProjectPlugin(projectId, pluginId);
      if (!current) throw new Error('PLUGIN_NOT_INSTALLED');
      if (current.status === 'revoked' && status !== 'revoked') throw new Error('PLUGIN_REVOKED');
      let grantedPermissions = current.grantedPermissions;
      if (status === 'enabled') {
        if (!Array.isArray(permissionGrant) || new Set(permissionGrant).size !== permissionGrant.length ||
            permissionGrant.some(permission => !current.manifest.permissions.includes(permission))) {
          throw new Error('INVALID_PLUGIN_PERMISSION_GRANT');
        }
        grantedPermissions = current.manifest.permissions.filter(permission => permissionGrant.includes(permission));
      } else if (status === 'revoked') {
        grantedPermissions = [];
      }
      if (current.status === status && JSON.stringify(current.grantedPermissions) === JSON.stringify(grantedPermissions)) return current;
      const now = new Date().toISOString();
      this.db.prepare('UPDATE project_plugins SET status=?,granted_permissions_json=?,updated_at=?,revoked_at=? WHERE project_id=? AND plugin_id=?')
        .run(status, JSON.stringify(grantedPermissions), now, status === 'revoked' ? now : null, projectId, pluginId);
      this.event(projectId, `plugin.${status}`, { pluginId, version: current.version, status, grantedPermissions });
      return this.getProjectPlugin(projectId, pluginId)!;
    });
  }

  uninstallProjectPlugin(projectId: string, pluginId: string): boolean {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    return this.transaction(() => {
      const plugin = this.getProjectPlugin(projectId, pluginId);
      if (!plugin) return false;
      this.db.prepare('DELETE FROM project_plugins WHERE project_id=? AND plugin_id=?').run(projectId, pluginId);
      this.event(projectId, 'plugin.uninstalled', { pluginId, version: plugin.version });
      return true;
    });
  }

  hasProjectPluginPermission(projectId: string, pluginId: string, permission: PluginPermission): boolean {
    const plugin = this.getProjectPlugin(projectId, pluginId);
    return plugin?.status === 'enabled' && plugin.revokedAt === null && plugin.grantedPermissions.includes(permission);
  }

  recordProjectPluginToolEvent(projectId: string, pluginId: string, toolName: string, outcome: 'succeeded' | 'failed'): void {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    if (!this.hasProjectPluginPermission(projectId, pluginId, 'mcp.read')) throw new Error('PLUGIN_PERMISSION_REVOKED');
    const plugin = this.getProjectPlugin(projectId, pluginId);
    if (!plugin?.manifest.mcpTools.includes(toolName)) throw new Error('PLUGIN_TOOL_NOT_DECLARED');
    this.transaction(() => this.event(projectId, 'plugin.tool-call', { pluginId, toolName, outcome }));
  }

  private projectPluginFromRow(row: { projectId: string; pluginId: string; version: string; manifestJson: string; configurationJson: string; grantedPermissionsJson: string; manifestSha256: string;
    status: ProjectPluginStatus; installedAt: string; updatedAt: string; revokedAt: string | null }): ProjectPlugin | undefined {
    try {
      const storedManifest: unknown = JSON.parse(row.manifestJson);
      const manifest = restoreStoredPluginManifest(storedManifest);
      if (!manifest || manifest.id !== row.pluginId || manifest.version !== row.version ||
          hashPluginManifest(storedManifest) !== row.manifestSha256 || !['enabled', 'disabled', 'revoked'].includes(row.status) ||
          (row.status === 'revoked') !== (row.revokedAt !== null)) return undefined;
      const rawConfiguration: unknown = JSON.parse(row.configurationJson);
      const configuration = resolvePluginConfiguration(manifest, rawConfiguration);
      if (!configuration || Object.keys(configuration).length !== Object.keys(rawConfiguration as object).length) return undefined;
      const rawGrantedPermissions: unknown = JSON.parse(row.grantedPermissionsJson);
      if (!Array.isArray(rawGrantedPermissions) || new Set(rawGrantedPermissions).size !== rawGrantedPermissions.length ||
          rawGrantedPermissions.some(permission => !manifest.permissions.includes(permission)) ||
          (row.status === 'revoked' && rawGrantedPermissions.length !== 0)) return undefined;
      const grantedPermissions = manifest.permissions.filter(permission => rawGrantedPermissions.includes(permission));
      return { projectId: row.projectId, pluginId: row.pluginId, manifest, version: row.version, configuration, grantedPermissions,
        status: row.status, manifestSha256: row.manifestSha256, installedAt: row.installedAt,
        updatedAt: row.updatedAt, revokedAt: row.revokedAt };
    } catch { return undefined; }
  }

  getKnowledgeIndex(projectId: string): KnowledgeIndexSummary | undefined {
    if (!this.getProject(projectId)) return undefined;
    const row = this.db.prepare(`SELECT root_path AS rootPath,document_count AS documentCount,indexed_at AS indexedAt
      FROM knowledge_roots WHERE project_id=?`).get(projectId) as KnowledgeIndexSummary | undefined;
    return row ? { ...row, documentCount: Number(row.documentCount) } : { rootPath: null, documentCount: 0, indexedAt: null };
  }

  getKnowledgeSyncGeneration(projectId: string): string | null | undefined {
    if (!this.getProject(projectId)) return undefined;
    const row = this.db.prepare('SELECT generation_id FROM knowledge_roots WHERE project_id=?').get(projectId) as { generation_id: string } | undefined;
    return row?.generation_id ?? null;
  }

  syncKnowledgeDocuments(projectId: string, rootPath: string, documents: KnowledgeDocumentInput[], expectedGeneration: string | null, refreshApprovalId?: string): KnowledgeSyncResult {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    if (!isAbsolute(rootPath) || rootPath.length > 4096 || documents.length > 1000) throw new Error('INVALID_KNOWLEDGE_INDEX');
    let totalBytes = 0;
    const seenPaths = new Set<string>();
    for (const document of documents) {
      const path = document.path.replaceAll('\\', '/');
      const segments = path.split('/');
      const bytes = Buffer.byteLength(document.content, 'utf8');
      if (!path || path.length > 1000 || path.includes('\0') || path.startsWith('/') || segments.some(segment => !segment || segment === '.' || segment === '..') ||
          seenPaths.has(path) || document.content.includes('\0') || bytes < 1 || bytes > 256_000 || bytes !== document.bytes ||
          !/^[a-f0-9]{64}$/.test(document.sha256) || createHash('sha256').update(document.content, 'utf8').digest('hex') !== document.sha256 ||
          !Number.isFinite(Date.parse(document.modifiedAt))) throw new Error('INVALID_KNOWLEDGE_DOCUMENT');
      seenPaths.add(path);
      totalBytes += bytes;
      if (totalBytes > 20_000_000) throw new Error('INVALID_KNOWLEDGE_INDEX');
    }

    return this.transaction(() => {
      if (refreshApprovalId !== undefined) {
        const approved = this.db.prepare('SELECT 1 FROM knowledge_refresh_approvals WHERE project_id=? AND approval_id=? AND root_path=?')
          .get(projectId, refreshApprovalId, rootPath);
        if (!approved) throw new Error('KNOWLEDGE_REFRESH_REVOKED');
      }
      const now = new Date().toISOString();
      const currentRoot = this.db.prepare('SELECT root_path,generation_id FROM knowledge_roots WHERE project_id=?').get(projectId) as { root_path: string; generation_id: string } | undefined;
      if ((currentRoot?.generation_id ?? null) !== expectedGeneration) throw new Error('KNOWLEDGE_SYNC_CONFLICT');
      const nextGeneration = randomUUID();
      let deleted = 0;
      if (currentRoot && currentRoot.root_path !== rootPath) {
        deleted = Number((this.db.prepare('SELECT COUNT(*) AS total FROM knowledge_documents WHERE project_id=?').get(projectId) as { total: number }).total);
        this.db.prepare('DELETE FROM knowledge_roots WHERE project_id=?').run(projectId);
      }
      this.db.prepare(`INSERT INTO knowledge_roots(project_id,root_path,document_count,indexed_at,generation_id) VALUES(?,?,0,?,?)
        ON CONFLICT(project_id) DO UPDATE SET root_path=excluded.root_path,indexed_at=excluded.indexed_at,generation_id=excluded.generation_id`).run(projectId, rootPath, now, nextGeneration);

      let indexed = 0; let updated = 0; let unchanged = 0;
      for (const document of documents) {
        const path = document.path.replaceAll('\\', '/');
        const existing = this.db.prepare(`SELECT id,sha256 FROM knowledge_documents WHERE project_id=? AND relative_path=?`)
          .get(projectId, path) as { id: number; sha256: string } | undefined;
        if (!existing) {
          this.db.prepare(`INSERT INTO knowledge_documents(project_id,relative_path,sha256,content,byte_length,modified_at,indexed_at)
            VALUES(?,?,?,?,?,?,?)`).run(projectId, path, document.sha256, document.content, document.bytes, document.modifiedAt, now);
          indexed++;
        } else if (existing.sha256 === document.sha256) {
          this.db.prepare('UPDATE knowledge_documents SET byte_length=?,modified_at=?,indexed_at=? WHERE id=?')
            .run(document.bytes, document.modifiedAt, now, existing.id);
          unchanged++;
        } else {
          this.db.prepare(`UPDATE knowledge_documents SET sha256=?,content=?,byte_length=?,modified_at=?,indexed_at=? WHERE id=?`)
            .run(document.sha256, document.content, document.bytes, document.modifiedAt, now, existing.id);
          updated++;
        }
      }
      const oldPaths = this.db.prepare('SELECT id,relative_path AS path FROM knowledge_documents WHERE project_id=?').all(projectId) as Array<{ id: number; path: string }>;
      for (const old of oldPaths) {
        if (!seenPaths.has(old.path)) {
          this.db.prepare('DELETE FROM knowledge_documents WHERE id=? AND project_id=?').run(old.id, projectId);
          deleted++;
        }
      }
      const documentCount = documents.length;
      this.db.prepare('UPDATE knowledge_roots SET document_count=?,indexed_at=? WHERE project_id=?').run(documentCount, now, projectId);
      this.event(projectId, 'knowledge.synced', { indexed, updated, unchanged, deleted, documentCount });
      return { rootPath, documentCount, indexedAt: now, indexed, updated, unchanged, deleted };
    });
  }

  /** Search distinct content versions before applying the result limit. */
  searchDistinctKnowledgeDocuments(projectId: string, query: string, limit = 20): KnowledgeSearchResult[] | undefined {
    return this.searchKnowledgeDocuments(projectId, query, limit, true);
  }

  searchKnowledgeDocuments(projectId: string, query: string, limit = 20, distinctContent = false): KnowledgeSearchResult[] | undefined {
    if (!this.getProject(projectId)) return undefined;
    if (query.length > 200 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error('INVALID_KNOWLEDGE_QUERY');
    const terms = [...new Set(query.normalize('NFKC').toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])].slice(0, 16);
    if (!terms.length) return [];
    const expression = terms.map(term => `"${term.replaceAll('"', '""')}"`).join(' AND ');
    const markerSeed = randomUUID().replaceAll('-', '');
    const markerCharacter = (offset: number) => String.fromCodePoint(0xe000 + Number.parseInt(markerSeed.slice(offset, offset + 4), 16) % 0x1900);
    const matchStart = markerCharacter(0) + markerCharacter(4);
    const matchEnd = markerCharacter(8) + markerCharacter(12);
    const columns = `CAST(d.id AS TEXT) AS sourceId,d.relative_path AS path,d.sha256,d.byte_length AS bytes,d.modified_at AS modifiedAt,d.indexed_at AS indexedAt,
      snippet(knowledge_fts,0,'','',' … ',14) AS excerpt,highlight(knowledge_fts,0,?,?) AS locatedContent`;
    // FTS auxiliary functions must run in a MATCH context. Materialize scores
    // first, then rank one representative per hash within this project.
    const rows = distinctContent
      ? this.db.prepare(`WITH ranked AS MATERIALIZED (
          SELECT d.id,d.sha256,d.modified_at,d.relative_path,bm25(knowledge_fts) AS score
          FROM knowledge_fts JOIN knowledge_documents d ON d.id=knowledge_fts.rowid
          WHERE knowledge_fts MATCH ? AND d.project_id=?
        ), numbered AS (
          SELECT *,row_number() OVER (PARTITION BY sha256 ORDER BY score,modified_at DESC,relative_path,id) AS ordinal FROM ranked
        ), chosen AS MATERIALIZED (
          SELECT id,score,modified_at,relative_path FROM numbered WHERE ordinal=1 ORDER BY score,modified_at DESC,relative_path,id LIMIT ?
        )
        SELECT ${columns} FROM knowledge_fts JOIN knowledge_documents d ON d.id=knowledge_fts.rowid
        JOIN chosen c ON c.id=d.id WHERE knowledge_fts MATCH ? AND d.project_id=?
        ORDER BY c.score,c.modified_at DESC,c.relative_path,c.id`)
        .all(expression, projectId, limit, matchStart, matchEnd, expression, projectId)
      : this.db.prepare(`SELECT ${columns} FROM knowledge_fts JOIN knowledge_documents d ON d.id=knowledge_fts.rowid
          WHERE knowledge_fts MATCH ? AND d.project_id=? ORDER BY bm25(knowledge_fts),d.modified_at DESC,d.relative_path LIMIT ?`)
        .all(matchStart, matchEnd, expression, projectId, limit);
    const results = rows as Array<KnowledgeSearchResult & { locatedContent: string }>;
    return results.map(({ locatedContent, ...result }) => {
      const lineCount = locatedContent.split(/\r\n|[\r\n]/u).length;
      const lineMatches = new Map<number, Set<string>>();
      let cursor = 0;
      while (cursor < locatedContent.length) {
        const start = locatedContent.indexOf(matchStart, cursor);
        if (start < 0) break;
        const end = locatedContent.indexOf(matchEnd, start + matchStart.length);
        if (end < 0) break;
        const prefix = locatedContent.slice(0, start);
        const line = 1 + (prefix.match(/\r\n|[\r\n]/gu)?.length ?? 0);
        const token = locatedContent.slice(start + matchStart.length, end)
          .normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('und');
        if (token) {
          const tokens = lineMatches.get(line) ?? new Set<string>();
          tokens.add(token);
          lineMatches.set(line, tokens);
        }
        cursor = end + matchEnd.length;
      }
      let bestLine = 0;
      let bestScore = 0;
      for (const [line, tokens] of lineMatches) {
        if (tokens.size > bestScore) { bestLine = line; bestScore = tokens.size; }
      }
      if (!bestLine) bestLine = 1;
      const startLine = Math.max(1, bestLine - 8);
      return {
        ...result,
        startLine,
        endLine: Math.min(lineCount, startLine + 39)
      };
    });
  }

  getKnowledgeSource(projectId: string, sourceId: string): KnowledgeSourceRecord | undefined {
    if (!this.getProject(projectId) || !/^[1-9][0-9]{0,15}$/.test(sourceId)) return undefined;
    const numericId = Number(sourceId);
    if (!Number.isSafeInteger(numericId)) return undefined;
    const row = this.db.prepare(`SELECT CAST(id AS TEXT) AS sourceId,relative_path AS path,sha256,byte_length AS bytes,
      modified_at AS modifiedAt,indexed_at AS indexedAt
      FROM knowledge_documents WHERE project_id=? AND id=?`).get(projectId, numericId) as KnowledgeSourceRecord | undefined;
    return row ? { ...row, bytes: Number(row.bytes) } : undefined;
  }

  listKnowledgeSources(projectId: string): KnowledgeSourceList | undefined {
    if (!this.getProject(projectId)) return undefined;
    const limit = 100;
    const rows = this.db.prepare(`SELECT CAST(id AS TEXT) AS sourceId,relative_path AS path,sha256,byte_length AS bytes,
      modified_at AS modifiedAt,indexed_at AS indexedAt
      FROM knowledge_documents WHERE project_id=? ORDER BY relative_path COLLATE NOCASE,relative_path LIMIT ?`)
      .all(projectId, limit + 1) as KnowledgeSourceRecord[];
    const sources = rows.slice(0, limit).map(row => ({ ...row, bytes: Number(row.bytes) }));
    const safeSources = sources.filter(source => {
      const segments = source.path.split('/');
      return source.path.length > 0 && source.path.length <= 1000 && !isAbsolute(source.path) &&
        !/^[a-z]:/iu.test(source.path) && !/[\u0000-\u001f\u007f]/u.test(source.path) &&
        !source.path.includes('\\') && !source.path.startsWith('/') &&
        segments.every(segment => segment.length > 0 && segment !== '.' && segment !== '..') &&
        /^[1-9][0-9]{0,15}$/.test(source.sourceId) && /^[a-f0-9]{64}$/.test(source.sha256) &&
        Number.isSafeInteger(source.bytes) && source.bytes >= 0 && Number.isFinite(Date.parse(source.modifiedAt)) &&
        Number.isFinite(Date.parse(source.indexedAt));
    });
    return { sources: safeSources, truncated: rows.length > limit };
  }

  clearKnowledgeIndex(projectId: string): boolean {
    if (!this.getProject(projectId)) return false;
    const cleared = this.transaction(() => {
      const result = this.db.prepare('DELETE FROM knowledge_roots WHERE project_id=?').run(projectId);
      if (Number(result.changes)) this.event(projectId, 'knowledge.cleared', {});
      return Number(result.changes) > 0;
    });
    if (cleared) this.checkpointAfterPurge();
    return cleared;
  }

  private purgeExpiredMemoryRows(projectId: string, now: string): number {
    this.scrubMemoryEvents(projectId, 'expires_at IS NOT NULL AND expires_at<=?', now);
    const deleted = this.db.prepare('DELETE FROM memories WHERE project_id=? AND expires_at IS NOT NULL AND expires_at<=?').run(projectId, now);
    const count = Number(deleted.changes);
    if (count) this.event(projectId, 'memory.expired', { count });
    return count;
  }

  private scrubMemoryEvents(projectId: string, condition: 'id=?' | 'normalized_key=? AND memory_type=?' | 'expires_at IS NOT NULL AND expires_at<=?', ...values: string[]): void {
    // Conditions are fixed internal SQL fragments. Event payloads can contain user-provided source labels.
    const ids = this.db.prepare(`SELECT id FROM memories WHERE project_id=? AND ${condition}`).all(projectId, ...values) as Array<{ id: string }>;
    const remove = this.db.prepare(`DELETE FROM events WHERE scope_id=? AND
      ((type IN ('memory.created','memory.deleted','memory.corrected') AND json_extract(payload,'$.id')=?) OR
       (type='memory.superseded' AND (json_extract(payload,'$.id')=? OR json_extract(payload,'$.supersededBy')=?)))`);
    for (const { id } of ids) remove.run(projectId, id, id, id);
  }

  pruneExpiredMemories(projectId?: string): number {
    const now = new Date().toISOString();
    const projects = projectId ? [projectId] : (this.db.prepare('SELECT DISTINCT project_id FROM memories WHERE expires_at IS NOT NULL AND expires_at<=?').all(now) as Array<{ project_id: string }>).map(row => row.project_id);
    const count = this.transaction(() => projects.reduce((total, id) => total + this.purgeExpiredMemoryRows(id, now), 0));
    if (count) this.checkpointAfterPurge();
    return count;
  }

  /** Physically remove expired memories even when a project is idle. Limit each
   * maintenance pass so a large backlog cannot monopolize the database. */
  cleanupExpiredMemoryRetention(): number {
    const now = new Date().toISOString();
    const count = this.transaction(() => {
      const rows = this.db.prepare(`SELECT id,project_id AS projectId FROM memories
        WHERE expires_at IS NOT NULL AND expires_at<=? ORDER BY expires_at,id LIMIT ?`)
        .all(now, MEMORY_RETENTION_CLEANUP_BATCH_SIZE) as Array<{ id: string; projectId: string }>;
      const remove = this.db.prepare('DELETE FROM memories WHERE project_id=? AND id=? AND expires_at IS NOT NULL AND expires_at<=?');
      const counts = new Map<string, number>();
      for (const row of rows) {
        this.scrubMemoryEvents(row.projectId, 'id=?', row.id);
        const deleted = Number(remove.run(row.projectId, row.id, now).changes);
        if (deleted) counts.set(row.projectId, (counts.get(row.projectId) ?? 0) + deleted);
      }
      for (const [projectId, expired] of counts) this.event(projectId, 'memory.expired', { count: expired });
      return [...counts.values()].reduce((sum, value) => sum + value, 0);
    });
    if (count) this.checkpointAfterPurge();
    return count;
  }

  getMemorySettings(projectId: string): MemorySettings | undefined {
    if (!this.getProject(projectId)) return undefined;
    const row = this.db.prepare('SELECT auto_capture_enabled,retention_days FROM memory_preferences WHERE project_id=?').get(projectId) as { auto_capture_enabled: number; retention_days: number } | undefined;
    return { autoCaptureEnabled: Boolean(row?.auto_capture_enabled ?? 0), retentionDays: (row?.retention_days ?? 365) as MemorySettings['retentionDays'] };
  }

  setMemorySettings(projectId: string, settings: MemorySettings): MemorySettings {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    if (typeof settings.autoCaptureEnabled !== 'boolean' || ![30, 90, 365].includes(settings.retentionDays)) throw new Error('INVALID_MEMORY_SETTINGS');
    return this.transaction(() => {
      const now = new Date().toISOString();
      this.db.prepare(`INSERT INTO memory_preferences(project_id,auto_capture_enabled,retention_days,updated_at) VALUES(?,?,?,?)
        ON CONFLICT(project_id) DO UPDATE SET auto_capture_enabled=excluded.auto_capture_enabled,retention_days=excluded.retention_days,updated_at=excluded.updated_at`)
        .run(projectId, settings.autoCaptureEnabled ? 1 : 0, settings.retentionDays, now);
      const families = this.db.prepare(`SELECT memory_type,normalized_key,MAX(updated_at) AS updated_at FROM memories
        WHERE project_id=? AND source LIKE 'automatic:%' AND superseded_by IS NULL GROUP BY memory_type,normalized_key`)
        .all(projectId) as Array<{ memory_type: MemoryType; normalized_key: string; updated_at: string }>;
      for (const family of families) {
        const expiresAt = new Date(Date.parse(family.updated_at) + settings.retentionDays * 24 * 60 * 60_000).toISOString();
        this.db.prepare('UPDATE memories SET expires_at=? WHERE project_id=? AND memory_type=? AND normalized_key=?')
          .run(expiresAt, projectId, family.memory_type, family.normalized_key);
      }
      this.purgeExpiredMemoryRows(projectId, now);
      if (!settings.autoCaptureEnabled) {
        this.db.prepare(`UPDATE memory_capture_jobs SET status='skipped',reason='disabled',updated_at=?
          WHERE project_id=? AND status IN ('queued','processing')`).run(now, projectId);
      }
      this.event(projectId, 'memory.settings-changed', settings);
      return settings;
    });
  }

  recoverMemoryCaptureJobs(): void {
    this.transaction(() => {
      const now = new Date().toISOString();
      this.db.prepare(`UPDATE memory_capture_jobs SET status='queued',reason=NULL,updated_at=? WHERE status='processing'
        AND EXISTS(SELECT 1 FROM memory_preferences p WHERE p.project_id=memory_capture_jobs.project_id AND p.auto_capture_enabled=1)
        AND EXISTS(SELECT 1 FROM conversations c WHERE c.id=memory_capture_jobs.conversation_id AND c.project_id=memory_capture_jobs.project_id
          AND c.is_temporary=0 AND c.deleted_at IS NULL AND (c.expires_at IS NULL OR c.expires_at>?))`)
        .run(now, now);
      this.db.prepare(`UPDATE memory_capture_jobs SET status='skipped',reason='conversation-unavailable',updated_at=? WHERE status IN ('queued','processing')
        AND NOT EXISTS(SELECT 1 FROM conversations c WHERE c.id=memory_capture_jobs.conversation_id AND c.project_id=memory_capture_jobs.project_id
          AND c.is_temporary=0 AND c.deleted_at IS NULL AND (c.expires_at IS NULL OR c.expires_at>?))`)
        .run(now, now);
      this.db.prepare(`UPDATE memory_capture_jobs SET status='skipped',reason='disabled',updated_at=? WHERE status IN ('queued','processing')
        AND NOT EXISTS(SELECT 1 FROM memory_preferences p WHERE p.project_id=memory_capture_jobs.project_id AND p.auto_capture_enabled=1)`)
        .run(now);
    });
  }

  claimNextMemoryCaptureJob(): MemoryCaptureJob | undefined {
    return this.transaction(() => {
      const now = new Date().toISOString();
      this.db.prepare(`UPDATE memory_capture_jobs SET status='skipped',reason='conversation-unavailable',updated_at=? WHERE status='queued'
        AND NOT EXISTS(SELECT 1 FROM conversations c WHERE c.id=memory_capture_jobs.conversation_id AND c.project_id=memory_capture_jobs.project_id
          AND c.is_temporary=0 AND c.deleted_at IS NULL AND (c.expires_at IS NULL OR c.expires_at>?))`)
        .run(now, now);
      const row = this.db.prepare(`SELECT j.id,j.project_id AS projectId,j.conversation_id AS conversationId,
        j.message_id AS messageId,j.attempts FROM memory_capture_jobs j JOIN memory_preferences p ON p.project_id=j.project_id
        JOIN conversations c ON c.id=j.conversation_id
        WHERE j.status='queued' AND p.auto_capture_enabled=1 AND j.attempts<3 AND c.is_temporary=0 AND c.deleted_at IS NULL
          AND (c.expires_at IS NULL OR c.expires_at>?) ORDER BY j.created_at,j.id LIMIT 1`).get(now) as MemoryCaptureJob | undefined;
      if (!row) return undefined;
      const result = this.db.prepare(`UPDATE memory_capture_jobs SET status='processing',attempts=attempts+1,updated_at=?
        WHERE id=? AND status='queued'`).run(now, row.id);
      if (Number(result.changes) !== 1) return undefined;
      this.event(row.projectId, 'memory.capture-processing', { jobId: row.id, messageId: row.messageId });
      return { ...row, attempts: row.attempts + 1 };
    });
  }

  getMemoryCaptureSource(projectId: string, messageId: string): { conversationId: string; content: string } | undefined {
    return this.db.prepare(`SELECT c.id AS conversationId,m.content FROM messages m JOIN conversations c ON c.id=m.conversation_id
      WHERE m.id=? AND m.role='user' AND c.project_id=? AND c.is_temporary=0 AND c.deleted_at IS NULL
        AND (c.expires_at IS NULL OR c.expires_at>?)`).get(messageId, projectId, new Date().toISOString()) as { conversationId: string; content: string } | undefined;
  }

  completeMemoryCaptureJob(jobId: string, candidates: MemoryCaptureCandidate[], skippedReason?: string): void {
    this.transaction(() => {
      const job = this.db.prepare(`SELECT id,project_id AS projectId,conversation_id AS conversationId,message_id AS messageId,status,source_sequence AS sourceSequence
        FROM memory_capture_jobs WHERE id=?`).get(jobId) as (MemoryCaptureJob & { status: string; sourceSequence: number }) | undefined;
      if (!job || job.status !== 'processing') throw new Error('MEMORY_JOB_STATE_CONFLICT');
      const settings = this.getMemorySettings(job.projectId);
      const sourceAvailable = Boolean(this.db.prepare(`SELECT 1 FROM messages m JOIN conversations c ON c.id=m.conversation_id
        WHERE m.id=? AND m.conversation_id=? AND m.role='user' AND c.project_id=? AND c.is_temporary=0 AND c.deleted_at IS NULL
          AND (c.expires_at IS NULL OR c.expires_at>?)`).get(job.messageId, job.conversationId, job.projectId, new Date().toISOString()));
      const reason = !settings?.autoCaptureEnabled ? 'disabled' : !sourceAvailable ? 'conversation-unavailable' : skippedReason;
      const validCandidates = reason ? [] : candidates;
      if (validCandidates.length > 16) throw new Error('MEMORY_CANDIDATE_LIMIT');
      const now = new Date().toISOString();
      this.purgeExpiredMemoryRows(job.projectId, now);
      const expiresAt = new Date(Date.parse(now) + (settings?.retentionDays ?? 365) * 24 * 60 * 60_000).toISOString();
      const seenKeys = new Set<string>();
      for (const candidate of validCandidates) {
        if (!candidate.content.trim() || candidate.content.length > 500 || !candidate.key.trim() || candidate.key.length > 128 ||
            !['preference', 'project', 'decision', 'fact'].includes(candidate.type) || !Number.isFinite(candidate.confidence) ||
            candidate.confidence < 0.5 || candidate.confidence > 1) throw new Error('INVALID_MEMORY_CANDIDATE');
        // A queued message must not recreate a family the user has since forgotten.
        // New messages have a later sequence and can establish a new preference.
        if (isForgottenMemoryCandidate(this.db, job.projectId, candidate.type, candidate.key, job.sourceSequence)) continue;
        const key = `${candidate.type}:${candidate.key}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        const active = this.db.prepare(`SELECT id,content,memory_type AS memoryType FROM memories WHERE project_id=? AND memory_type=?
          AND normalized_key=? AND superseded_by IS NULL ORDER BY updated_at DESC,id DESC LIMIT 1`)
          .get(job.projectId, candidate.type, candidate.key) as { id: string; content: string; memoryType: MemoryType } | undefined;
        if (active && this.db.prepare('SELECT 1 FROM memories WHERE id=? AND corrected_at IS NOT NULL').get(active.id)) continue;
        if (active && active.content.trim().toLocaleLowerCase() === candidate.content.trim().replace(/\s+/g, ' ').toLocaleLowerCase()) {
          this.db.prepare(`UPDATE memories SET expires_at=?,confidence=MAX(confidence,?),updated_at=?
            WHERE project_id=? AND memory_type=? AND normalized_key=?`).run(expiresAt, candidate.confidence, now, job.projectId, candidate.type, candidate.key);
          continue;
        }
        this.db.prepare('UPDATE memories SET expires_at=? WHERE project_id=? AND memory_type=? AND normalized_key=?')
          .run(expiresAt, job.projectId, candidate.type, candidate.key);
        const id = randomUUID();
        this.db.prepare(`INSERT INTO memories(id,project_id,content,source,created_at,updated_at,memory_type,confidence,source_message_id,
          normalized_key,supersedes_id,superseded_by,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL,?)`)
          .run(id, job.projectId, candidate.content.trim().replace(/\s+/g, ' '), `automatic:${candidate.type}`, now, now,
            candidate.type, candidate.confidence, job.messageId, candidate.key, active?.id ?? null, expiresAt);
        if (active) {
          this.db.prepare('UPDATE memories SET superseded_by=?,updated_at=? WHERE id=? AND project_id=?')
            .run(id, now, active.id, job.projectId);
          this.event(job.projectId, 'memory.superseded', { id: active.id, supersededBy: id, memoryType: candidate.type });
        }
        this.event(job.projectId, 'memory.created', { id, source: `automatic:${candidate.type}`, confidence: candidate.confidence });
      }
      const status = seenKeys.size ? 'processed' : 'skipped';
      const finalReason = reason ?? (validCandidates.length && !seenKeys.size ? 'forgotten' : 'no-eligible-memory');
      const result = this.db.prepare(`UPDATE memory_capture_jobs SET status=?,reason=?,updated_at=? WHERE id=? AND status='processing'`)
        .run(status, status === 'skipped' ? finalReason : null, now, job.id);
      if (Number(result.changes) !== 1) throw new Error('MEMORY_JOB_STATE_CONFLICT');
      this.event(job.projectId, 'memory.capture-finished', { jobId, messageId: job.messageId, status, captured: seenKeys.size,
        reason: status === 'skipped' ? finalReason : undefined });
    });
  }

  failMemoryCaptureJob(jobId: string): boolean {
    return this.transaction(() => {
      const job = this.db.prepare("SELECT project_id AS projectId,conversation_id AS conversationId,message_id AS messageId,attempts FROM memory_capture_jobs WHERE id=? AND status='processing'").get(jobId) as { projectId: string; conversationId: string; messageId: string; attempts: number } | undefined;
      if (!job) return false;
      const now = new Date().toISOString();
      const sourceAvailable = Boolean(this.db.prepare(`SELECT 1 FROM messages m JOIN conversations c ON c.id=m.conversation_id
        WHERE m.id=? AND m.conversation_id=? AND m.role='user' AND c.project_id=? AND c.is_temporary=0 AND c.deleted_at IS NULL
          AND (c.expires_at IS NULL OR c.expires_at>?)`).get(job.messageId, job.conversationId, job.projectId, now));
      const retry = sourceAvailable && job.attempts < 3 && Boolean(this.getMemorySettings(job.projectId)?.autoCaptureEnabled);
      const status = sourceAvailable ? (retry ? 'queued' : 'failed') : 'skipped';
      const reason = sourceAvailable ? (retry ? null : 'processing-failed') : 'conversation-unavailable';
      this.db.prepare('UPDATE memory_capture_jobs SET status=?,reason=?,updated_at=? WHERE id=?').run(status, reason, now, jobId);
      if (status === 'failed') this.event(job.projectId, 'memory.capture-failed', { jobId, reason: 'processing-failed' });
      else if (status === 'skipped') this.event(job.projectId, 'memory.capture-finished', { jobId, messageId: job.messageId, status: 'skipped', captured: 0, reason });
      return retry;
    });
  }

  hasQueuedMemoryCaptureJobs(): boolean {
    return Number((this.db.prepare(`SELECT COUNT(*) AS total FROM memory_capture_jobs WHERE status='queued'`).get() as { total: number }).total) > 0;
  }

  getMemoryCaptureJob(projectId: string, messageId: string): { status: string; reason: string | null } | undefined {
    if (!this.getProject(projectId)) return undefined;
    return this.db.prepare('SELECT status,reason FROM memory_capture_jobs WHERE project_id=? AND message_id=?')
      .get(projectId, messageId) as { status: string; reason: string | null } | undefined;
  }

  memoryCaptureStatus(projectId: string): { queued: number; processing: number; completed: number; skipped: number; failed: number } | undefined {
    if (!this.getProject(projectId)) return undefined;
    const rows = this.db.prepare('SELECT status,COUNT(*) AS total FROM memory_capture_jobs WHERE project_id=? GROUP BY status')
      .all(projectId) as Array<{ status: string; total: number }>;
    const totals = { queued: 0, processing: 0, completed: 0, skipped: 0, failed: 0 };
    for (const row of rows) totals[row.status === 'processed' ? 'completed' : row.status as keyof typeof totals] = Number(row.total);
    return totals;
  }

  createMemory(projectId: string, content: string, source: string): MemoryItem {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    if (!content.trim() || content.length > 4000 || !source.trim() || source.length > 200) throw new Error('INVALID_MEMORY');
    const now = new Date().toISOString();
    const item: MemoryItem = { id: randomUUID(), projectId, content: content.trim(), source: source.trim(), memoryType: 'note', confidence: 1,
      sourceMessageId: null, supersedesId: null, expiresAt: null, createdAt: now, updatedAt: now, revision: 1, correctedAt: null };
    return this.transaction(() => {
      this.db.prepare(`INSERT INTO memories(id,project_id,content,source,created_at,updated_at,memory_type,confidence,source_message_id,
        normalized_key,supersedes_id,superseded_by,expires_at) VALUES(?,?,?,?,?,?,'note',1.0,NULL,'',NULL,NULL,NULL)`)
        .run(item.id, projectId, item.content, item.source, now, now);
      this.event(projectId, 'memory.created', { id: item.id, source: item.source });
      return item;
    });
  }

  listMemories(projectId: string, query = '', limit = 50): MemoryItem[] | undefined {
    return this.listMemoriesWithCount(projectId, query, limit)?.memories;
  }

  /** Keyset pagination for the project library, ordered by update time and ID. */
  listMemoryPage(projectId: string, query: string, cursor: string | null): { memories: MemoryItem[]; nextCursor: string | null } | undefined {
    if (!this.getProject(projectId)) return undefined;
    let boundary: [string, string] | null = null;
    if (cursor) {
      try {
        if (cursor.length > 2048 || !/^[A-Za-z0-9_-]+$/u.test(cursor)) throw new Error();
        const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
        if (!Array.isArray(value) || value.length !== 4 || value[0] !== projectId || value[1] !== query ||
          typeof value[2] !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(value[2]) ||
          typeof value[3] !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/u.test(value[3])) throw new Error();
        boundary = [value[2], value[3]];
      } catch { throw new Error('INVALID_MEMORY_CURSOR'); }
    }
    this.pruneExpiredMemories(projectId);
    const now = new Date().toISOString();
    const needle = `%${query.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`;
    const rows = this.db.prepare(`SELECT id,project_id AS projectId,content,source,memory_type AS memoryType,confidence,
      source_message_id AS sourceMessageId,supersedes_id AS supersedesId,expires_at AS expiresAt,created_at AS createdAt,updated_at AS updatedAt,
      revision,corrected_at AS correctedAt FROM memories WHERE project_id=? AND superseded_by IS NULL AND (expires_at IS NULL OR expires_at>?)
      AND NOT EXISTS(SELECT 1 FROM messages sm JOIN conversations sc ON sc.id=sm.conversation_id WHERE sm.id=memories.source_message_id
        AND (sc.is_temporary=1 OR sc.deleted_at IS NOT NULL OR (sc.expires_at IS NOT NULL AND sc.expires_at<=?)))
      AND content LIKE ? ESCAPE '\\' AND (? IS NULL OR updated_at<? OR (updated_at=? AND id<?))
      ORDER BY updated_at DESC,id DESC LIMIT 51`).all(projectId, now, now, needle, boundary?.[0] ?? null,
        boundary?.[0] ?? null, boundary?.[0] ?? null, boundary?.[1] ?? null) as MemoryItem[];
    const memories = rows.slice(0, 50), last = memories.at(-1);
    const nextCursor = rows.length > 50 && last ? Buffer.from(JSON.stringify([projectId, query, last.updatedAt, last.id])).toString('base64url') : null;
    return { memories, nextCursor };
  }

  /** Count all active project memories, independently of the query and page limit. */
  listMemoriesWithCount(projectId: string, query = '', limit = 50): { memories: MemoryItem[]; total: number } | undefined {
    if (!this.getProject(projectId)) return undefined;
    this.pruneExpiredMemories(projectId);
    const count = Math.min(Math.max(limit, 1), 100);
    const needle = `%${query.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`;
    const active = `project_id=? AND superseded_by IS NULL AND (expires_at IS NULL OR expires_at>?)
      AND NOT EXISTS(SELECT 1 FROM messages sm JOIN conversations sc ON sc.id=sm.conversation_id WHERE sm.id=memories.source_message_id
        AND (sc.is_temporary=1 OR sc.deleted_at IS NOT NULL OR (sc.expires_at IS NOT NULL AND sc.expires_at<=?)))`;
    const now = new Date().toISOString();
    return this.readTransaction(() => {
      const total = Number(this.db.prepare(`SELECT COUNT(*) AS count FROM memories WHERE ${active}`).get(projectId, now, now)?.count);
      const memories = this.db.prepare(`SELECT id,project_id AS projectId,content,source,memory_type AS memoryType,confidence,
      source_message_id AS sourceMessageId,supersedes_id AS supersedesId,expires_at AS expiresAt,created_at AS createdAt,updated_at AS updatedAt,
      revision,corrected_at AS correctedAt
      FROM memories WHERE ${active} AND content LIKE ? ESCAPE '\\' ORDER BY updated_at DESC,id DESC LIMIT ?`)
        .all(projectId, now, now, needle, count) as MemoryItem[];
      return { memories, total };
    });
  }

  getMemory(projectId: string, id: string): MemoryItem | undefined {
    const now = new Date().toISOString();
    const row = this.db.prepare(activeMemoryByIdSql).get(projectId, id, now, now) as MemoryItem | undefined;
    return row ? { ...row } : undefined;
  }

  /** Resolve only a live, project-owned source for an active memory. */
  getMemorySource(projectId: string, memoryId: string): { conversationId: string; messageId: string; view: 'active' | 'archived' } | undefined {
    const memory = this.getMemory(projectId, memoryId);
    if (!memory?.sourceMessageId) return undefined;
    const row = this.db.prepare(`SELECT c.id AS conversationId,m.id AS messageId,c.archived_at AS archivedAt
      FROM messages m JOIN conversations c ON c.id=m.conversation_id
      WHERE m.id=? AND c.project_id=? AND c.is_temporary=0 AND c.deleted_at IS NULL
      AND (c.expires_at IS NULL OR c.expires_at>?)`).get(memory.sourceMessageId, projectId, new Date().toISOString()) as
      { conversationId: string; messageId: string; archivedAt: string | null } | undefined;
    return row ? { conversationId: row.conversationId, messageId: row.messageId, view: row.archivedAt ? 'archived' : 'active' } : undefined;
  }

  correctMemory(projectId: string, id: string, revision: number, content: string): MemoryItem | null | undefined {
    if (!Number.isSafeInteger(revision) || revision < 1 || revision > 2_147_483_647 ||
        typeof content !== 'string' || !content.trim() || content.length > 4000 ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(content)) throw new Error('INVALID_MEMORY');
    const corrected = this.transaction(() => {
      if (!this.getProject(projectId)) return undefined;
      const now = new Date().toISOString();
      const current = this.getMemory(projectId, id);
      if (!current) return undefined;
      if (current.revision !== revision) return null;
      if (current.content === content.trim()) return { ...current };
      if (revision === 2_147_483_647) throw new Error('MEMORY_REVISION_EXHAUSTED');
      this.scrubMemoryEvents(projectId, 'id=?', id);
      this.db.prepare('UPDATE memories SET content=?,revision=revision+1,corrected_at=?,updated_at=? WHERE project_id=? AND id=? AND revision=?')
        .run(content.trim(), now, now, projectId, id, revision);
      this.event(projectId, 'memory.corrected', { id, revision: revision + 1 });
      return this.getMemory(projectId, id);
    });
    if (corrected) this.checkpointAfterPurge();
    return corrected;
  }

  retrieveMemories(projectId: string, query: string, limit = 8): MemoryItem[] | undefined {
    if (!this.getProject(projectId)) return undefined;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 12) throw new Error('INVALID_MEMORY_QUERY');
    const expression = memoryFtsExpression(query);
    // An unrelated query must not inject arbitrary saved notes into a chat.
    if (!expression) return [];
    const now = new Date().toISOString();
    const rows = this.db.prepare(`SELECT m.id,m.project_id AS projectId,m.content,m.source,m.memory_type AS memoryType,m.confidence,
      m.source_message_id AS sourceMessageId,m.supersedes_id AS supersedesId,m.expires_at AS expiresAt,
      m.created_at AS createdAt,m.updated_at AS updatedAt,m.revision,m.corrected_at AS correctedAt
      FROM memory_retrieval_fts JOIN memory_retrieval_documents d ON d.id=memory_retrieval_fts.rowid
      JOIN memories m ON m.id=d.memory_id
      WHERE memory_retrieval_fts MATCH ? AND m.project_id=? AND m.superseded_by IS NULL
        AND (m.expires_at IS NULL OR m.expires_at>?)
        AND NOT EXISTS(SELECT 1 FROM messages sm JOIN conversations sc ON sc.id=sm.conversation_id
          WHERE sm.id=m.source_message_id AND (sc.is_temporary=1 OR sc.deleted_at IS NOT NULL
            OR (sc.expires_at IS NOT NULL AND sc.expires_at<=?)))
      ORDER BY bm25(memory_retrieval_fts),m.updated_at DESC,m.id LIMIT ?`)
      .all(expression, projectId, now, now, Math.min(48, limit * 4)) as MemoryItem[];
    return rankMemoryCandidates(rows, limit, Date.now(), query);
  }

  deleteMemory(projectId: string, id: string): boolean {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    const deleted = this.transaction(() => {
      const memory = this.db.prepare('SELECT normalized_key,memory_type FROM memories WHERE project_id=? AND id=?').get(projectId, id) as { normalized_key: string; memory_type: MemoryType } | undefined;
      if (!memory) return false;
      if (memory.normalized_key) rememberForgottenFamily(this.db, projectId, memory.memory_type, memory.normalized_key);
      if (memory.normalized_key) this.scrubMemoryEvents(projectId, 'normalized_key=? AND memory_type=?', memory.normalized_key, memory.memory_type);
      else this.scrubMemoryEvents(projectId, 'id=?', id);
      const result = memory.normalized_key
        ? this.db.prepare('DELETE FROM memories WHERE project_id=? AND normalized_key=? AND memory_type=?').run(projectId, memory.normalized_key, memory.memory_type)
        : this.db.prepare('DELETE FROM memories WHERE project_id=? AND id=?').run(projectId, id);
      if (result.changes) this.event(projectId, 'memory.deleted', { id });
      return result.changes > 0;
    });
    if (deleted) this.checkpointAfterPurge();
    return deleted;
  }

  createConversation(projectId: string, title: string, parentId: string | null = null, temporary = false,
    requestedMode?: ConversationMode): Conversation {
    return this.transaction(() => {
      if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
      if (temporary && parentId) throw new Error('TEMPORARY_BRANCH_FORBIDDEN');
      const parent = parentId ? this.getConversation(projectId, parentId) : undefined;
      if (parentId && !parent) throw new Error('PARENT_NOT_FOUND');
      if (parent?.archivedAt) throw new Error('CONVERSATION_ARCHIVED');
      if (parent?.deletedAt) throw new Error('CONVERSATION_DELETED');
      if (parent?.isTemporary) throw new Error('TEMPORARY_BRANCH_FORBIDDEN');
      if (parent?.expiresAt && Date.parse(parent.expiresAt) <= Date.now()) throw new Error('CONVERSATION_EXPIRED');
      const requestedModeOrInherited = requestedMode ?? parent?.mode ?? 'chat';
      if (!isConversationMode(requestedModeOrInherited)) throw new Error('INVALID_CONVERSATION_MODE');
      const mode = temporary ? 'chat' : requestedModeOrInherited;
      const createdAt = new Date().toISOString();
      const expiresAt = temporary ? new Date(Date.now() + TEMPORARY_CONVERSATION_TTL_MS).toISOString() : null;
      const conversation: Conversation = {
        id: randomUUID(), projectId, title: temporary ? 'Temporary chat' : title, parentId,
        createdAt, archivedAt: null, deletedAt: null, isTemporary: temporary, expiresAt, mode
      };
      this.db.prepare('INSERT INTO conversations(id,project_id,title,parent_id,created_at,archived_at,deleted_at,is_temporary,expires_at,mode) VALUES(?,?,?,?,?,NULL,NULL,?,?,?)')
        .run(conversation.id, projectId, conversation.title, parentId, conversation.createdAt, Number(temporary), expiresAt, mode);
      if (parent) {
        const rows = this.db.prepare(`SELECT id,conversation_id AS conversationId,role,content,created_at AS createdAt
          FROM messages WHERE conversation_id=? ORDER BY created_at,id`).all(parent.id) as MessageRow[];
        const messages = this.hydrateMessages(rows);
        this.copyMessageRows(messages, conversation.id);
      }
      this.event(projectId, 'conversation.created', conversation);
      return conversation;
    });
  }

  private copyMessageRows(messages: Message[], destinationConversationId: string): void {
    const insertMessage = this.db.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?)');
    const insertCitation = this.db.prepare('INSERT INTO message_citations(message_id,ordinal,source_id,source_hash,start_line,end_line) VALUES(?,?,?,?,?,?)');
    const insertAttachment = this.db.prepare('INSERT INTO message_attachments(message_id,ordinal,attachment_id) VALUES(?,?,?)');
    const existingIds = new Set(messages.map(message => message.id));
    const idTaken = this.db.prepare('SELECT 1 FROM messages WHERE id=?');
    let index = 0;
    while (index < messages.length) {
      const createdAt = messages[index]!.createdAt;
      let end = index + 1;
      while (end < messages.length && messages[end]!.createdAt === createdAt) end += 1;
      const ids: string[] = [];
      while (ids.length < end - index) {
        const id = randomUUID();
        if (!existingIds.has(id) && !idTaken.get(id)) { existingIds.add(id); ids.push(id); }
      }
      ids.sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
      for (let offset = 0; offset < ids.length; offset += 1) {
        const message = messages[index + offset]!;
        const copiedId = ids[offset]!;
        insertMessage.run(copiedId, destinationConversationId, message.role, message.content, null, message.createdAt);
        for (let ordinal = 0; ordinal < message.citations.length; ordinal += 1) {
          const citation = message.citations[ordinal]!;
          insertCitation.run(copiedId, ordinal, citation.sourceId, citation.sha256, citation.startLine, citation.endLine);
        }
        for (let ordinal = 0; ordinal < (message.attachments?.length ?? 0); ordinal += 1) {
          insertAttachment.run(copiedId, ordinal, message.attachments![ordinal]!.id);
        }
        if (message.modelProvenance) this.db.prepare('INSERT INTO message_model_provenance VALUES(?,?,?,?)')
          .run(copiedId, message.modelProvenance.providerId, message.modelProvenance.model, message.modelProvenance.kind);
      }
      index = end;
    }
  }

  private hydrateMessages(rows: MessageRow[]): Message[] {
    const messages: Message[] = rows.map(row => ({ ...row, citations: [] }));
    if (messages.length === 0) return messages;
    const byId = new Map(messages.map(message => [message.id, message]));
    for (let offset = 0; offset < messages.length; offset += 800) {
      const ids = messages.slice(offset, offset + 800).map(message => message.id);
      const placeholders = ids.map(() => '?').join(',');
      const citations = this.db.prepare(`SELECT message_id AS messageId,source_id AS sourceId,source_hash AS sha256,start_line AS startLine,end_line AS endLine
        FROM message_citations WHERE message_id IN (${placeholders}) ORDER BY message_id,ordinal`).all(...ids) as Array<MessageCitation & { messageId: string }>;
      for (const citation of citations) {
        const { messageId, ...value } = citation;
        byId.get(messageId)?.citations.push(value);
      }
      const attachments = this.db.prepare(`SELECT ma.message_id AS messageId,a.id,a.name,a.format,a.byte_length AS byteLength,a.sha256,a.created_at AS createdAt
        FROM message_attachments ma JOIN conversation_attachments a ON a.id=ma.attachment_id
        WHERE ma.message_id IN (${placeholders}) ORDER BY ma.message_id,ma.ordinal`).all(...ids) as Array<MessageAttachmentSummary & { messageId: string }>;
      for (const attachment of attachments) {
        const { messageId, ...summary } = attachment;
        const message = byId.get(messageId);
        if (message) (message.attachments ??= []).push(summary);
      }
      const feedback = this.db.prepare(`SELECT message_id AS messageId,rating,updated_at AS updatedAt
        FROM message_feedback WHERE message_id IN (${placeholders})`).all(...ids) as Array<MessageFeedback & { messageId: string }>;
      for (const item of feedback) {
        const message = byId.get(item.messageId);
        if (message?.role === 'assistant') message.feedback = { rating: item.rating, updatedAt: item.updatedAt };
      }
      const provenance = this.db.prepare(`SELECT message_id AS messageId,provider_id AS providerId,model_id AS model,kind
        FROM message_model_provenance WHERE message_id IN (${placeholders})`).all(...ids) as Array<ModelProvenance & { messageId: string }>;
      for (const { messageId, ...route } of provenance) {
        const message = byId.get(messageId);
        if (message?.role === 'assistant') message.modelProvenance = route;
      }
    }
    return messages;
  }

  private parseAttachmentRow(row: ConversationAttachmentRow): ConversationAttachment {
    let chunks: DocumentChunk[];
    try { chunks = JSON.parse(row.chunksJson) as DocumentChunk[]; }
    catch { throw new Error('ATTACHMENT_STORE_CORRUPT'); }
    if (!Array.isArray(chunks) || chunks.some((chunk, index) => !chunk || chunk.index !== index || typeof chunk.text !== 'string' || !Array.isArray(chunk.references))) {
      throw new Error('ATTACHMENT_STORE_CORRUPT');
    }
    return { id: row.id, projectId: row.projectId, conversationId: row.conversationId, name: row.name,
      format: row.format, byteLength: row.byteLength, sha256: row.sha256, createdAt: row.createdAt, chunks };
  }

  private attachmentRowSelect(): string {
    return `SELECT a.id,a.project_id AS projectId,a.conversation_id AS conversationId,a.name,a.format,a.byte_length AS byteLength,
      a.sha256,a.created_at AS createdAt,a.chunks_json AS chunksJson FROM conversation_attachments a`;
  }

  getConversationAttachmentByIdempotency(projectId: string, conversationId: string, idempotencyKey: string): ConversationAttachment | undefined {
    const row = this.db.prepare(`${this.attachmentRowSelect()} WHERE a.project_id=? AND a.conversation_id=? AND a.idempotency_key=?`)
      .get(projectId, conversationId, idempotencyKey) as ConversationAttachmentRow | undefined;
    return row ? this.parseAttachmentRow(row) : undefined;
  }

  createConversationAttachment(projectId: string, conversationId: string, bytes: Uint8Array, parsed: ParsedDocument,
    idempotencyKey: string): { attachment: ConversationAttachment; replayed: boolean } {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > MAX_CONVERSATION_ATTACHMENT_BYTES ||
        parsed.byteLength !== bytes.byteLength || !parsed.name || parsed.name.length > 255 || !Array.isArray(parsed.chunks) ||
        typeof idempotencyKey !== 'string' || !idempotencyKey.trim() || idempotencyKey.length > 128) {
      throw new Error('INVALID_CONVERSATION_ATTACHMENT');
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const chunksJson = JSON.stringify(parsed.chunks);
    return this.transaction(() => {
      const existing = this.getConversationAttachmentByIdempotency(projectId, conversationId, idempotencyKey);
      if (existing) {
        if (existing.name !== parsed.name || existing.byteLength !== bytes.byteLength || existing.sha256 !== sha256) {
          throw new Error('IDEMPOTENCY_CONFLICT');
        }
        return { attachment: existing, replayed: true };
      }
      const conversation = this.getConversation(projectId, conversationId);
      if (!conversation) throw new Error('CONVERSATION_NOT_FOUND');
      if (conversation.archivedAt !== null || conversation.deletedAt !== null) throw new Error('CONVERSATION_READONLY');
      if (conversation.expiresAt && Date.parse(conversation.expiresAt) <= Date.now()) throw new Error('CONVERSATION_EXPIRED');
      const attachment: ConversationAttachment = {
        id: randomUUID(), projectId, conversationId, name: parsed.name, format: parsed.format,
        byteLength: bytes.byteLength, sha256, createdAt: new Date().toISOString(), chunks: parsed.chunks
      };
      this.db.prepare(`INSERT INTO conversation_attachments(id,project_id,conversation_id,name,format,byte_length,sha256,raw_bytes,chunks_json,idempotency_key,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(attachment.id, projectId, conversationId, attachment.name, attachment.format,
        attachment.byteLength, sha256, Buffer.from(bytes), chunksJson, idempotencyKey, attachment.createdAt);
      return { attachment, replayed: false };
    });
  }

  getConversationAttachment(projectId: string, conversationId: string, attachmentId: string): ConversationAttachment | undefined {
    const row = this.db.prepare(`${this.attachmentRowSelect()} WHERE a.id=? AND a.project_id=? AND
      (a.conversation_id=? OR EXISTS(SELECT 1 FROM message_attachments ma JOIN messages m ON m.id=ma.message_id
        WHERE ma.attachment_id=a.id AND m.conversation_id=?))`)
      .get(attachmentId, projectId, conversationId, conversationId) as ConversationAttachmentRow | undefined;
    return row ? this.parseAttachmentRow(row) : undefined;
  }

  deleteConversationAttachment(projectId: string, conversationId: string, attachmentId: string): 'deleted' | 'not-found' | 'bound' | 'readonly' {
    return this.transaction(() => {
      const conversation = this.getConversation(projectId, conversationId);
      if (!conversation) return 'not-found';
      if (conversation.archivedAt !== null || conversation.deletedAt !== null ||
          (conversation.expiresAt && Date.parse(conversation.expiresAt) <= Date.now())) return 'readonly';
      const owned = this.db.prepare('SELECT 1 FROM conversation_attachments WHERE id=? AND project_id=? AND conversation_id=?')
        .get(attachmentId, projectId, conversationId);
      if (!owned) return 'not-found';
      const bound = this.db.prepare('SELECT 1 FROM message_attachments WHERE attachment_id=? LIMIT 1').get(attachmentId);
      if (bound) return 'bound';
      this.db.prepare('DELETE FROM conversation_attachments WHERE id=? AND project_id=? AND conversation_id=?')
        .run(attachmentId, projectId, conversationId);
      return 'deleted';
    });
  }

  getUserMessageAttachments(projectId: string, conversationId: string, messageId: string): { content: string; attachments: ConversationAttachment[] } | undefined {
    const message = this.db.prepare(`SELECT m.content FROM messages m JOIN conversations c ON c.id=m.conversation_id
      WHERE m.id=? AND m.conversation_id=? AND c.project_id=? AND m.role='user'`).get(messageId, conversationId, projectId);
    if (!message) return undefined;
    const rows = this.db.prepare(`${this.attachmentRowSelect()} JOIN message_attachments ma ON ma.attachment_id=a.id
      JOIN messages m ON m.id=ma.message_id WHERE a.project_id=? AND m.id=? AND m.conversation_id=? ORDER BY ma.ordinal`)
      .all(projectId, messageId, conversationId) as ConversationAttachmentRow[];
    return { content: String(message.content), attachments: rows.map(row => this.parseAttachmentRow(row)) };
  }

  /** Internal model-dispatch access to bytes bound to one exact, scoped user message. Never use in public responses. */
  getUserMessageImageAttachmentBytes(projectId: string, conversationId: string, messageId: string): ConversationImageAttachmentBytes[] | undefined {
    const message = this.db.prepare(`SELECT 1 FROM messages m JOIN conversations c ON c.id=m.conversation_id
      WHERE m.id=? AND m.conversation_id=? AND c.project_id=? AND m.role='user'`).get(messageId, conversationId, projectId);
    if (!message) return undefined;
    const rows = this.db.prepare(`SELECT a.id,a.name,a.byte_length AS byteLength,a.sha256,a.raw_bytes AS rawBytes
      FROM conversation_attachments a JOIN message_attachments ma ON ma.attachment_id=a.id
      JOIN messages m ON m.id=ma.message_id WHERE a.project_id=? AND a.conversation_id=? AND m.id=? AND
      m.conversation_id=? AND m.role='user' AND a.format='image' ORDER BY ma.ordinal`)
      .all(projectId, conversationId, messageId, conversationId) as Array<{
        id: string; name: string; byteLength: number; sha256: string; rawBytes: Uint8Array
      }>;
    return rows.map(row => {
      const bytes = new Uint8Array(row.rawBytes);
      if (bytes.byteLength !== row.byteLength || createHash('sha256').update(bytes).digest('hex') !== row.sha256) {
        throw new Error('ATTACHMENT_STORE_CORRUPT');
      }
      if (bytes.byteLength >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
          bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
        return { id: row.id, name: row.name, byteLength: row.byteLength, sha256: row.sha256, mediaType: 'image/png' as const, bytes };
      }
      if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return { id: row.id, name: row.name, byteLength: row.byteLength, sha256: row.sha256, mediaType: 'image/jpeg' as const, bytes };
      }
      throw new Error('ATTACHMENT_STORE_CORRUPT');
    });
  }

  getConversation(projectId: string, id: string): Conversation | undefined {
    const row = this.db.prepare('SELECT id,project_id AS projectId,title,parent_id AS parentId,created_at AS createdAt,archived_at AS archivedAt,deleted_at AS deletedAt,is_temporary AS isTemporary,expires_at AS expiresAt,mode FROM conversations WHERE project_id=? AND id=?')
      .get(projectId, id) as (Omit<Conversation, 'isTemporary'> & { isTemporary: number }) | undefined;
    return row ? { ...row, isTemporary: Boolean(row.isTemporary) } : undefined;
  }

  listConversations(projectId: string, requestedView: ConversationView | boolean = 'active'): Conversation[] {
    this.cleanupConversationRetention();
    const view: ConversationView = typeof requestedView === 'boolean' ? (requestedView ? 'archived' : 'active') : requestedView;
    const predicates: Record<ConversationView, string> = {
      active: 'archived_at IS NULL AND deleted_at IS NULL AND is_temporary=0',
      archived: 'archived_at IS NOT NULL AND deleted_at IS NULL AND is_temporary=0',
      trash: 'deleted_at IS NOT NULL AND is_temporary=0',
      temporary: 'is_temporary=1 AND deleted_at IS NULL AND expires_at>?'
    };
    const now = new Date().toISOString();
    const rows = this.db.prepare('SELECT id,project_id AS projectId,title,parent_id AS parentId,created_at AS createdAt,archived_at AS archivedAt,deleted_at AS deletedAt,is_temporary AS isTemporary,expires_at AS expiresAt,mode FROM conversations WHERE project_id=? AND ' + predicates[view] + ' ORDER BY created_at DESC,id DESC')
      .all(...(view === 'temporary' ? [projectId, now] : [projectId])) as Array<Omit<Conversation, 'isTemporary'> & { isTemporary: number }>;
    return rows.map(row => ({ ...row, isTemporary: Boolean(row.isTemporary) }));
  }

  setConversationMode(projectId: string, conversationId: string, mode: ConversationMode): Conversation | undefined {
    if (!isConversationMode(mode)) throw new Error('INVALID_CONVERSATION_MODE');
    return this.transaction(() => {
      const conversation = this.getConversation(projectId, conversationId);
      if (!conversation) return undefined;
      if (conversation.archivedAt) throw new Error('CONVERSATION_ARCHIVED');
      if (conversation.deletedAt) throw new Error('CONVERSATION_DELETED');
      if (conversation.expiresAt && Date.parse(conversation.expiresAt) <= Date.now()) throw new Error('CONVERSATION_EXPIRED');
      if (conversation.isTemporary) throw new Error('TEMPORARY_MODE_UNAVAILABLE');
      if (conversation.mode !== mode) {
        this.db.prepare('UPDATE conversations SET mode=? WHERE project_id=? AND id=?').run(mode, projectId, conversationId);
        this.event(projectId, 'conversation.mode-changed', { conversationId, mode });
      }
      return this.getConversation(projectId, conversationId);
    });
  }

  renameConversation(projectId: string, id: string, title: string): Conversation | undefined {
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 200) throw new Error('INVALID_TITLE');
    return this.transaction(() => {
      const conversation = this.getConversation(projectId, id);
      if (!conversation) return undefined;
      if (conversation.archivedAt !== null) throw new Error('CONVERSATION_ARCHIVED');
      if (conversation.deletedAt !== null) throw new Error('CONVERSATION_DELETED');
      if (conversation.isTemporary) throw new Error('TEMPORARY_CONVERSATION_READONLY');
      const normalizedTitle = title.trim();
      if (normalizedTitle !== conversation.title) {
        this.db.prepare('UPDATE conversations SET title=? WHERE project_id=? AND id=?').run(normalizedTitle, projectId, id);
        this.event(projectId, 'conversation.renamed', { id });
      }
      return this.getConversation(projectId, id);
    });
  }

  setConversationArchived(projectId: string, id: string, archived: boolean): Conversation | undefined {
    return this.transaction(() => {
      const conversation = this.getConversation(projectId, id);
      if (!conversation) return undefined;
      if (conversation.deletedAt !== null) throw new Error('CONVERSATION_DELETED');
      if (conversation.isTemporary) throw new Error('TEMPORARY_CONVERSATION_READONLY');
      if (archived && conversation.archivedAt === null) {
        this.db.prepare('UPDATE conversations SET archived_at=? WHERE project_id=? AND id=?').run(new Date().toISOString(), projectId, id);
        this.event(projectId, 'conversation.archived', { id });
      } else if (!archived && conversation.archivedAt !== null) {
        this.db.prepare('UPDATE conversations SET archived_at=NULL WHERE project_id=? AND id=?').run(projectId, id);
        this.event(projectId, 'conversation.restored', { id });
      }
      return this.getConversation(projectId, id);
    });
  }

  deleteConversation(projectId: string, id: string): { conversation: Conversation; purged: boolean } | undefined {
    const result = this.transaction(() => {
      const conversation = this.getConversation(projectId, id);
      if (!conversation) return undefined;
      const now = new Date().toISOString();
      if (conversation.isTemporary) {
        this.purgeConversationData(projectId, id);
        return { conversation, purged: true };
      }
      if (conversation.deletedAt === null) {
        this.db.prepare('UPDATE conversations SET deleted_at=? WHERE project_id=? AND id=? AND deleted_at IS NULL').run(now, projectId, id);
        // Replay frames contain provider output. Trash must remove them immediately,
        // including from the next live backup, while preserving the chat transcript.
        if (this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='chat_stream_runs'").get()) {
          this.db.prepare(`DELETE FROM chat_stream_runs WHERE
            json_extract(CASE WHEN json_valid(scope) THEN scope ELSE '[]' END,'$[0]')=? AND
            json_extract(CASE WHEN json_valid(scope) THEN scope ELSE '[]' END,'$[1]')=?`).run(projectId, id);
        }
        this.db.prepare("UPDATE memory_capture_jobs SET status='skipped',reason='conversation-deleted',updated_at=? WHERE project_id=? AND conversation_id=? AND status IN ('queued','processing')")
          .run(now, projectId, id);
        this.scrubConversationEvents(projectId, id);
        scrubArtifactSourceEvents(this.db, projectId, id);
        this.removeAutomaticMemoriesForConversation(id);
        this.event(projectId, 'conversation.deleted', { id });
      }
      const updated = this.getConversation(projectId, id);
      return updated ? { conversation: updated, purged: false } : undefined;
    });
    if (result) this.checkpointAfterPurge();
    return result;
  }

  undeleteConversation(projectId: string, id: string): Conversation | undefined {
    return this.transaction(() => {
      const conversation = this.getConversation(projectId, id);
      if (!conversation) return undefined;
      if (conversation.isTemporary) throw new Error('TEMPORARY_CONVERSATION_NOT_RESTORABLE');
      if (conversation.deletedAt !== null) {
        this.db.prepare('UPDATE conversations SET deleted_at=NULL WHERE project_id=? AND id=?').run(projectId, id);
        this.event(projectId, 'conversation.undeleted', { id });
      }
      return this.getConversation(projectId, id);
    });
  }

  /** Review a single terminal linked task whose only persisted history is its lifecycle. */
  conversationPurgeReview(projectId: string, id: string): { conversationId: string; task: { id: string; objective: string; revision: number; state: TaskState; evidence: string | null } | null;
    eligible: boolean; reason: 'multiple-tasks' | 'cancel-first' | 'dependent-records' | 'unexpected-history' | null } | undefined {
    const conversation = this.getConversation(projectId, id);
    if (!conversation || !conversation.deletedAt || conversation.isTemporary) return undefined;
    const tasks = this.db.prepare(`SELECT t.id,t.objective,t.revision,t.state,substr(t.evidence,1,10000) AS evidence FROM conversation_tasks ct JOIN tasks t ON t.id=ct.task_id
      WHERE ct.conversation_id=? AND t.project_id=? ORDER BY t.id LIMIT 2`).all(id, projectId) as Array<{ id: string; objective: string; revision: number; state: TaskState; evidence: string | null }>;
    const task = tasks[0] ?? null;
    const review = { conversationId: id, task, eligible: true, reason: null as 'multiple-tasks' | 'cancel-first' | 'dependent-records' | 'unexpected-history' | null };
    if (tasks.length > 1) return { ...review, task: null, eligible: false, reason: 'multiple-tasks' };
    if (!task) return review;
    if (task) { task.objective = redactSecrets(task.objective); if (task.evidence) task.evidence = redactSecrets(task.evidence); }
    if (!['cancelled', 'completed', 'failed'].includes(task.state)) return { ...review, eligible: false, reason: 'cancel-first' };
    // Check all task references, including non-FK provenance columns. Unknown future tables
    // with a task reference must also block deletion rather than silently cascade.
    const tables = this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>;
    const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
    for (const { name } of tables) {
      if (name === 'conversation_tasks' || name === 'tasks') continue;
      const columns = this.db.prepare(`PRAGMA table_info(${quote(name)})`).all() as Array<{ name: string }>;
      const references = columns.filter(column => column.name === 'task_id' || column.name.endsWith('_task_id'));
      if (references.length && this.db.prepare(`SELECT 1 FROM ${quote(name)} WHERE ${references.map(column => `${quote(column.name)}=?`).join(' OR ')} LIMIT 1`)
        .get(...references.map(() => task.id))) return { ...review, eligible: false, reason: 'dependent-records' };
    }
    if (this.db.prepare('SELECT 1 FROM events WHERE scope_id=? LIMIT 1').get(task.id)) {
      return { ...review, eligible: false, reason: 'unexpected-history' };
    }
    const events = this.db.prepare(`SELECT e.type,e.payload FROM events e WHERE e.scope_id=? AND EXISTS(
      SELECT 1 FROM json_tree(e.payload) j WHERE j.type='text' AND j.atom=?) ORDER BY e.sequence LIMIT 1025`)
      .all(projectId, task.id) as Array<{ type: string; payload: string }>;
    let state: TaskState | undefined, revision = 0, linked = false;
    const invalid = () => ({ ...review, eligible: false, reason: 'unexpected-history' as const });
    if (events.length > 1024) return invalid();
    for (const event of events) {
      let payload: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(event.payload);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return invalid();
        payload = parsed as Record<string, unknown>;
      } catch { return invalid(); }
      const keys = Object.keys(payload).sort().join(',');
      if (event.type === 'task.created' && keys === 'id,state' && payload.id === task.id && payload.state === 'queued' && !state) {
        state = 'queued';
      } else if (event.type === 'conversation.task-linked' && keys === 'conversationId,messageId,taskId' &&
          payload.taskId === task.id && payload.conversationId === id && !linked &&
          this.db.prepare('SELECT 1 FROM conversation_tasks WHERE task_id=? AND conversation_id=? AND message_id=?').get(task.id, id, String(payload.messageId))) {
        linked = true;
      } else if (event.type === 'task.transitioned' && keys === 'from,id,revision,to' && payload.id === task.id && state &&
          payload.from === state && payload.revision === revision + 1 && typeof payload.to === 'string' &&
          transitions[state].includes(payload.to as TaskState)) {
        state = payload.to as TaskState;
        revision++;
      } else return invalid();
    }
    // Moving to Trash scrubs conversation.task-linked events; the durable link is
    // still verified by the scoped conversation_tasks query above.
    return state === task.state && revision === task.revision ? review : invalid();
  }

  permanentlyDeleteConversation(projectId: string, id: string, confirmId: string,
    linkedTask?: { id: string; revision: number }): 'purged' | 'already-purged' | 'not-found' | 'not-in-trash' | 'linked-tasks' | 'review-conflict' {
    if (confirmId !== id) throw new Error('INVALID_PURGE_CONFIRMATION');
    const result = this.transaction(() => {
      const conversation = this.getConversation(projectId, id);
      if (!conversation) {
        const prior = this.db.prepare("SELECT 1 FROM events WHERE scope_id=? AND type='conversation.purged' AND json_extract(payload,'$.id')=? LIMIT 1")
          .get(projectId, id);
        return prior ? 'already-purged' as const : 'not-found' as const;
      }
      if (conversation.isTemporary || conversation.deletedAt === null) return 'not-in-trash' as const;
      if (this.hasConversationTasks(projectId, id)) {
        if (!linkedTask) return 'linked-tasks' as const;
        const review = this.conversationPurgeReview(projectId, id);
        if (!review?.eligible || !review.task || review.task.id !== linkedTask.id || review.task.revision !== linkedTask.revision) return 'review-conflict' as const;
        this.db.prepare(`DELETE FROM events WHERE scope_id=? AND type IN ('task.created','task.transitioned')
          AND json_extract(payload,'$.id')=?`).run(projectId, linkedTask.id);
        this.db.prepare("DELETE FROM tasks WHERE project_id=? AND id=? AND revision=? AND state IN ('cancelled','completed','failed')")
          .run(projectId, linkedTask.id, linkedTask.revision);
      } else if (linkedTask) return 'review-conflict' as const;
      this.purgeConversationData(projectId, id);
      return 'purged' as const;
    });
    if (result === 'purged') this.checkpointAfterPurge();
    return result;
  }

  cleanupConversationRetention(limit = CONVERSATION_CLEANUP_BATCH_SIZE): number {
    const boundedLimit = Math.min(Math.max(Number.isSafeInteger(limit) ? limit : 0, 1), CONVERSATION_CLEANUP_BATCH_SIZE);
    const now = new Date().toISOString();
    const trashCutoff = new Date(Date.now() - CONVERSATION_TRASH_RETENTION_MS).toISOString();
    let expiredUnboundAttachments = 0;
    const purged = this.transaction(() => {
      const rows = this.db.prepare(`SELECT c.project_id AS projectId,c.id FROM conversations c WHERE
        ((c.is_temporary=1 AND c.expires_at IS NOT NULL AND c.expires_at<=?) OR (c.is_temporary=0 AND c.deleted_at IS NOT NULL AND c.deleted_at<=?))
        AND NOT EXISTS(SELECT 1 FROM conversation_tasks ct WHERE ct.conversation_id=c.id)
        ORDER BY COALESCE(c.expires_at,c.deleted_at),c.id LIMIT ?`)
        .all(now, trashCutoff, boundedLimit) as Array<{ projectId: string; id: string }>;
      for (const row of rows) this.purgeConversationData(row.projectId, row.id);
      const unboundCutoff = new Date(Date.now() - UNBOUND_ATTACHMENT_RETENTION_MS).toISOString();
      expiredUnboundAttachments = Number(this.db.prepare(`DELETE FROM conversation_attachments WHERE created_at<=? AND NOT EXISTS(
        SELECT 1 FROM message_attachments WHERE message_attachments.attachment_id=conversation_attachments.id)`).run(unboundCutoff).changes);
      return rows.length;
    });
    if (purged > 0 || expiredUnboundAttachments > 0) this.checkpointAfterPurge();
    return purged;
  }

  private hasConversationTasks(projectId: string, id: string): boolean {
    return Boolean(this.db.prepare(`SELECT 1 FROM conversation_tasks ct JOIN conversations c ON c.id=ct.conversation_id
      WHERE c.project_id=? AND c.id=? LIMIT 1`).get(projectId, id));
  }

  private purgeConversationData(projectId: string, id: string): void {
    // Deleting the conversation would cascade the link while retaining the task's copied objective.
    if (this.hasConversationTasks(projectId, id)) throw new Error('CONVERSATION_HAS_LINKED_TASKS');
    detachPurgedArtifactSources(this.db, projectId, id);
    this.scrubConversationEvents(projectId, id);
    this.removeAutomaticMemoriesForConversation(id);
    this.db.prepare('DELETE FROM memory_capture_jobs WHERE project_id=? AND conversation_id=?').run(projectId, id);
    const ownedAttachments = this.db.prepare('SELECT id FROM conversation_attachments WHERE project_id=? AND conversation_id=?')
      .all(projectId, id) as Array<{ id: string }>;
    this.db.prepare('DELETE FROM messages WHERE conversation_id=?').run(id);
    this.db.prepare('DELETE FROM conversations WHERE project_id=? AND id=?').run(projectId, id);
    const survivor = this.db.prepare(`SELECT m.conversation_id AS conversationId FROM message_attachments ma JOIN messages m ON m.id=ma.message_id
      JOIN conversations c ON c.id=m.conversation_id WHERE ma.attachment_id=? AND c.project_id=? ORDER BY c.created_at,c.id LIMIT 1`);
    const reassign = this.db.prepare('UPDATE conversation_attachments SET conversation_id=? WHERE id=? AND project_id=?');
    const remove = this.db.prepare('DELETE FROM conversation_attachments WHERE id=? AND project_id=?');
    for (const attachment of ownedAttachments) {
      const remaining = survivor.get(attachment.id, projectId) as { conversationId: string } | undefined;
      if (remaining) reassign.run(remaining.conversationId, attachment.id, projectId);
      else remove.run(attachment.id, projectId);
    }
    this.event(projectId, 'conversation.purged', { id });
  }

  private scrubConversationEvents(projectId: string, id: string): void {
    this.db.prepare("UPDATE events SET payload=json_set(payload,'$.parentId',NULL) WHERE scope_id=? AND type='conversation.created' AND json_extract(payload,'$.parentId')=?")
      .run(projectId, id);
    this.db.prepare("UPDATE events SET payload=json_remove(payload,'$.sourceConversationId','$.sourceMessageId') WHERE scope_id=? AND type='conversation.message-edited' AND json_extract(payload,'$.sourceConversationId')=?")
      .run(projectId, id);
    this.db.prepare("DELETE FROM events WHERE scope_id=? AND ((type IN ('conversation.created','conversation.renamed','conversation.archived','conversation.restored','conversation.deleted','conversation.undeleted','conversation.purged') AND json_extract(payload,'$.id')=?) OR (type IN ('message.created','memory.capture-queued','conversation.mode-changed','conversation.task-linked') AND json_extract(payload,'$.conversationId')=?) OR (type='conversation.message-edited' AND json_extract(payload,'$.conversationId')=?) OR (type='memory.capture-failed' AND json_extract(payload,'$.jobId') IN (SELECT id FROM memory_capture_jobs WHERE conversation_id=?)) OR (type IN ('memory.capture-processing','memory.capture-finished') AND json_extract(payload,'$.messageId') IN (SELECT id FROM messages WHERE conversation_id=?)) OR (type='message.created' AND json_extract(payload,'$.id') IN (SELECT id FROM messages WHERE conversation_id=?)) OR (type IN ('memory.created','memory.deleted','memory.corrected') AND json_extract(payload,'$.id') IN (SELECT id FROM memories WHERE source LIKE 'automatic:%' AND source_message_id IN (SELECT id FROM messages WHERE conversation_id=?))) OR (type='memory.superseded' AND (json_extract(payload,'$.id') IN (SELECT id FROM memories WHERE source LIKE 'automatic:%' AND source_message_id IN (SELECT id FROM messages WHERE conversation_id=?)) OR json_extract(payload,'$.supersededBy') IN (SELECT id FROM memories WHERE source LIKE 'automatic:%' AND source_message_id IN (SELECT id FROM messages WHERE conversation_id=?)))))")
      .run(projectId, id, id, id, id, id, id, id, id, id);
  }

  private removeAutomaticMemoriesForConversation(conversationId: string): void {
    const rows = this.db.prepare("SELECT id,supersedes_id AS supersedesId,superseded_by AS supersededBy FROM memories WHERE source LIKE 'automatic:%' AND source_message_id IN (SELECT id FROM messages WHERE conversation_id=?)")
      .all(conversationId) as Array<{ id: string; supersedesId: string | null; supersededBy: string | null }>;
    if (rows.length === 0) return;
    const byId = new Map(rows.map(row => [row.id, row]));
    for (const row of rows) {
      let predecessor = row.supersedesId;
      while (predecessor && byId.has(predecessor)) predecessor = byId.get(predecessor)!.supersedesId;
      let successor = row.supersededBy;
      while (successor && byId.has(successor)) successor = byId.get(successor)!.supersededBy;
      if (predecessor) this.db.prepare('UPDATE memories SET superseded_by=? WHERE id=?').run(successor, predecessor);
      if (successor) this.db.prepare('UPDATE memories SET supersedes_id=? WHERE id=?').run(predecessor, successor);
    }
    this.db.prepare("DELETE FROM memories WHERE source LIKE 'automatic:%' AND source_message_id IN (SELECT id FROM messages WHERE conversation_id=?)")
      .run(conversationId);
  }

  private checkpointAfterPurge(): void {
    try { this.db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get(); } catch { /* Best effort; SQLite readers or backups can retain older pages. */ }
  }

  addMessage(projectId: string, conversationId: string, role: Message['role'], content: string, idempotencyKey?: string,
    citations?: readonly MessageCitation[], attachmentIds?: readonly string[], provenance?: ModelProvenance): Message {
    return this.transaction(() => {
      const conversation = this.getConversation(projectId, conversationId);
      if (!conversation) throw new Error('CONVERSATION_NOT_FOUND');
      if (conversation.archivedAt !== null) throw new Error('CONVERSATION_ARCHIVED');
      if (conversation.deletedAt !== null) throw new Error('CONVERSATION_DELETED');
      if (conversation.expiresAt && Date.parse(conversation.expiresAt) <= Date.now()) throw new Error('CONVERSATION_EXPIRED');
      const result = this.insertMessage(projectId, conversationId, role, content, idempotencyKey, citations, attachmentIds);
      if (provenance) {
        if (role !== 'assistant') throw new Error('INVALID_MESSAGE_PROVENANCE');
        if (!result.created && JSON.stringify(result.message.modelProvenance) !== JSON.stringify(provenance)) throw new Error('IDEMPOTENCY_CONFLICT');
        if (result.created) {
          this.db.prepare('INSERT INTO message_model_provenance VALUES(?,?,?,?)').run(result.message.id, provenance.providerId, provenance.model, provenance.kind);
          result.message.modelProvenance = provenance;
        }
      } else if (!result.created && result.message.modelProvenance) throw new Error('IDEMPOTENCY_CONFLICT');
      return result.message;
    });
  }

  createAuthoredProjectArtifact(projectId: string, kind: 'chart' | 'diagram' | 'document', input: unknown, idempotencyKey: string):
    { artifact: ProjectArtifact; created: boolean } | undefined {
    if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim() || idempotencyKey.length > 128) throw new Error('INVALID_IDEMPOTENCY_KEY');
    if (!this.getProject(projectId)) return undefined;
    const content = authoredArtifactMarkdown(kind, input);
    const bytes = encodeProjectArtifactContent(content);
    if (!bytes) throw new Error('PROJECT_ARTIFACT_CONTENT_INVALID');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    return this.transaction(() => {
      const prior = this.db.prepare(`SELECT id,conversation_id AS conversationId,source_message_id AS sourceMessageId,
        name FROM project_artifacts WHERE project_id=? AND idempotency_key=?`).get(projectId, idempotencyKey) as
        { id: string; conversationId: string | null; sourceMessageId: string | null; name: string } | undefined;
      if (prior) {
        const initial = this.getProjectArtifactVersion(projectId, prior.id, 1);
        if (prior.conversationId !== null || prior.sourceMessageId !== null || !prior.name.startsWith(`echa-${kind}-`) ||
            !initial || initial.sha256 !== sha256) throw new Error('IDEMPOTENCY_CONFLICT');
        const artifact = this.getProjectArtifact(projectId, prior.id);
        return artifact ? { artifact, created: false } : undefined;
      }
      const id = randomUUID(), createdAt = new Date().toISOString(), name = `echa-${kind}-${id.slice(0, 8)}.md`;
      this.db.prepare(`INSERT INTO project_artifacts(id,project_id,conversation_id,source_message_id,name,format,
        media_type,byte_length,sha256,content,idempotency_key,created_at,current_version,updated_at)
        VALUES(?,?,NULL,NULL,?,'markdown','text/markdown',?,?,?,?,?,1,?)`)
        .run(id, projectId, name, bytes.byteLength, sha256, bytes, idempotencyKey, createdAt, createdAt);
      this.db.prepare(`INSERT INTO project_artifact_versions(project_id,artifact_id,version,base_version,base_sha256,
        byte_length,sha256,content,idempotency_key,created_at) VALUES(?,?,1,0,?,?,?,?,?,?)`)
        .run(projectId, id, sha256, bytes.byteLength, sha256, bytes, 'initial', createdAt);
      this.event(projectId, 'artifact.created', { id, name, format: 'markdown', mediaType: 'text/markdown',
        byteLength: bytes.byteLength, sha256, createdAt });
      const artifact = this.getProjectArtifact(projectId, id);
      if (!artifact) throw new Error('PROJECT_ARTIFACT_NOT_FOUND');
      return { artifact, created: true };
    });
  }

  createProjectArtifactFromMessage(projectId: string, conversationId: string, messageId: string, idempotencyKey: string):
    { artifact: ProjectArtifact; created: boolean } | undefined {
    if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim() || idempotencyKey.length > 128) throw new Error('INVALID_IDEMPOTENCY_KEY');
    if (!this.getProject(projectId)) return undefined;
    return this.transaction(() => {
      const conversation = this.getConversation(projectId, conversationId);
      if (!conversation) return undefined;
      if (conversation.isTemporary) throw new Error('ARTIFACT_TEMPORARY_CONVERSATION_FORBIDDEN');
      if (conversation.deletedAt !== null) throw new Error('ARTIFACT_SOURCE_CONVERSATION_DELETED');
      if (conversation.expiresAt && Date.parse(conversation.expiresAt) <= Date.now()) throw new Error('ARTIFACT_SOURCE_CONVERSATION_EXPIRED');
      const source = this.db.prepare('SELECT role,content FROM messages WHERE id=? AND conversation_id=?')
        .get(messageId, conversationId) as { role: string; content: string } | undefined;
      if (!source) return undefined;
      if (source.role !== 'assistant') throw new Error('ARTIFACT_SOURCE_MUST_BE_ASSISTANT');
      const bytes = encodeProjectArtifactContent(source.content);
      if (!bytes) throw new Error('PROJECT_ARTIFACT_CONTENT_INVALID');
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const selectFull = `SELECT id,project_id AS projectId,conversation_id AS conversationId,
        source_message_id AS sourceMessageId,name,format,media_type AS mediaType,byte_length AS byteLength,
        sha256,current_version AS version,created_at AS createdAt,updated_at AS updatedAt,
        content AS contentBytes FROM project_artifacts`;
      const byKey = this.db.prepare(`${selectFull} WHERE project_id=? AND idempotency_key=?`)
        .get(projectId, idempotencyKey) as ProjectArtifactStorageRow | undefined;
      if (byKey) {
        if (byKey.conversationId !== conversationId || byKey.sourceMessageId !== messageId || byKey.sha256 !== sha256) {
          throw new Error('IDEMPOTENCY_CONFLICT');
        }
        return { artifact: mapProjectArtifactRow(byKey), created: false };
      }
      const bySource = this.db.prepare(`${selectFull} WHERE project_id=? AND source_message_id=?`)
        .get(projectId, messageId) as ProjectArtifactStorageRow | undefined;
      if (bySource) {
        if (bySource.conversationId !== conversationId || bySource.sha256 !== sha256) throw new Error('PROJECT_ARTIFACT_SOURCE_CONFLICT');
        return { artifact: mapProjectArtifactRow(bySource), created: false };
      }
      const id = randomUUID();
      const createdAt = new Date().toISOString();
      const metadata: ProjectArtifactListItem = {
        id, projectId, conversationId, sourceMessageId: messageId,
        name: `echa-response-${id.slice(0, 8)}.md`, format: 'markdown', mediaType: 'text/markdown',
        byteLength: bytes.byteLength, sha256, version: 1, createdAt, updatedAt: createdAt
      };
      this.db.prepare(`INSERT INTO project_artifacts(id,project_id,conversation_id,source_message_id,name,format,
        media_type,byte_length,sha256,content,idempotency_key,created_at,current_version,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(id, projectId, conversationId, messageId, metadata.name, metadata.format, metadata.mediaType,
          metadata.byteLength, metadata.sha256, bytes, idempotencyKey, createdAt, 1, createdAt);
      this.db.prepare(`INSERT INTO project_artifact_versions(project_id,artifact_id,version,base_version,base_sha256,
        byte_length,sha256,content,idempotency_key,created_at) VALUES(?,?,1,0,?,?,?,?,?,?)`)
        .run(projectId, id, sha256, bytes.byteLength, sha256, bytes, 'initial', createdAt);
      this.event(projectId, 'artifact.created', {
        id, conversationId, sourceMessageId: messageId, name: metadata.name, format: metadata.format,
        mediaType: metadata.mediaType, byteLength: metadata.byteLength, sha256: metadata.sha256, createdAt
      });
      return { artifact: mapProjectArtifactRow({ ...metadata, contentBytes: bytes }), created: true };
    });
  }

  listProjectArtifacts(projectId: string, limit = 50): { artifacts: ProjectArtifactListItem[]; truncated: boolean } | undefined {
    if (!this.getProject(projectId)) return undefined;
    const boundedLimit = Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : 50, 100));
    const artifacts = this.db.prepare(`SELECT id,project_id AS projectId,conversation_id AS conversationId,
      source_message_id AS sourceMessageId,name,format,media_type AS mediaType,byte_length AS byteLength,
      sha256,current_version AS version,created_at AS createdAt,updated_at AS updatedAt FROM project_artifacts WHERE project_id=? AND ${visibleArtifactSource('project_artifacts')}
      ORDER BY updated_at DESC,id DESC LIMIT ?`).all(projectId, boundedLimit + 1) as ProjectArtifactListItem[];
    return { artifacts: artifacts.slice(0, boundedLimit), truncated: artifacts.length > boundedLimit };
  }

  getProjectArtifact(projectId: string, artifactId: string): ProjectArtifact | undefined {
    const row = this.db.prepare(`SELECT id,project_id AS projectId,conversation_id AS conversationId,
      source_message_id AS sourceMessageId,name,format,media_type AS mediaType,byte_length AS byteLength,
      sha256,current_version AS version,created_at AS createdAt,updated_at AS updatedAt,content AS contentBytes FROM project_artifacts
      WHERE project_id=? AND id=? AND ${visibleArtifactSource('project_artifacts')}`).get(projectId, artifactId) as ProjectArtifactStorageRow | undefined;
    return row ? mapProjectArtifactRow(row) : undefined;
  }

  listProjectArtifactVersions(projectId: string, artifactId: string, limit = 50):
    { versions: ProjectArtifactVersionMetadata[]; truncated: boolean } | undefined {
    if (!this.db.prepare(`SELECT 1 FROM project_artifacts WHERE project_id=? AND id=? AND ${visibleArtifactSource('project_artifacts')}`).get(projectId, artifactId)) return undefined;
    const boundedLimit = Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : 50, 100));
    const versions = this.db.prepare(`SELECT version,byte_length AS byteLength,sha256,created_at AS createdAt
      FROM project_artifact_versions WHERE project_id=? AND artifact_id=? ORDER BY version DESC LIMIT ?`)
      .all(projectId, artifactId, boundedLimit + 1) as ProjectArtifactVersionMetadata[];
    return { versions: versions.slice(0, boundedLimit), truncated: versions.length > boundedLimit };
  }

  getProjectArtifactVersion(projectId: string, artifactId: string, version: number): ProjectArtifact | undefined {
    const row = this.db.prepare(`SELECT a.id,a.project_id AS projectId,a.conversation_id AS conversationId,
      a.source_message_id AS sourceMessageId,a.name,a.format,a.media_type AS mediaType,
      v.byte_length AS byteLength,v.sha256,v.version,a.created_at AS createdAt,v.created_at AS updatedAt,
      v.content AS contentBytes FROM project_artifact_versions v JOIN project_artifacts a
      ON a.project_id=v.project_id AND a.id=v.artifact_id
      WHERE v.project_id=? AND v.artifact_id=? AND v.version=? AND ${visibleArtifactSource('a')}`)
      .get(projectId, artifactId, version) as ProjectArtifactStorageRow | undefined;
    return row ? mapProjectArtifactRow(row) : undefined;
  }

  verifyProjectArtifactVersion(projectId: string, artifactId: string, version: number): ArtifactVerification | undefined {
    if (!Number.isSafeInteger(version) || version < 1 || version > 1_000_000) throw new Error('INVALID_PROJECT_ARTIFACT_VERSION');
    return this.transaction(() => {
      const row = this.db.prepare(`SELECT v.byte_length AS expectedBytes,v.sha256 AS expectedSha256,
        CASE WHEN length(v.content)<=${MAX_PROJECT_ARTIFACT_BYTES} THEN v.content ELSE NULL END AS bytes,
        v.base_version AS baseVersion,v.base_sha256 AS baseSha256,a.current_version AS currentVersion,
        a.sha256 AS headSha256,a.byte_length AS headBytes,
        CASE WHEN length(a.content)<=${MAX_PROJECT_ARTIFACT_BYTES} THEN a.content ELSE NULL END AS headContent,
        h.sha256 AS currentSha256,h.byte_length AS currentBytes FROM project_artifact_versions v JOIN project_artifacts a
        ON a.project_id=v.project_id AND a.id=v.artifact_id
        LEFT JOIN project_artifact_versions h ON h.project_id=a.project_id AND h.artifact_id=a.id AND h.version=a.current_version
        WHERE v.project_id=? AND v.artifact_id=? AND v.version=? AND ${visibleArtifactSource('a')}`).get(projectId, artifactId, version) as {
          expectedBytes: number; expectedSha256: string; bytes: Uint8Array | null; baseVersion: number; baseSha256: string;
          currentVersion: number; headSha256: string; headBytes: number; headContent: Uint8Array | null;
          currentSha256: string | null; currentBytes: number | null;
        } | undefined;
      if (!row) return undefined;
      const actualBytes = row.bytes?.byteLength ?? null;
      const actualSha256 = row.bytes ? createHash('sha256').update(row.bytes).digest('hex') : null;
      let encoding = false;
      if (row.bytes) { try { decodeProjectArtifactContent(row.bytes); encoding = true; } catch { /* Invalid stored UTF-8. */ } }
      const checks = {
        content: actualBytes === row.expectedBytes && actualSha256 === row.expectedSha256,
        encoding,
        ancestry: verifyArtifactAncestry(this.db, projectId, artifactId, version),
        current: row.currentVersion >= version && row.currentSha256 !== null && row.headSha256 === row.currentSha256 &&
          row.headBytes === row.currentBytes && row.headContent !== null && row.headContent.byteLength === row.headBytes &&
          createHash('sha256').update(row.headContent).digest('hex') === row.currentSha256
      };
      const receipt: ArtifactVerification = { id: randomUUID(), projectId, artifactId, version, checkedAt: new Date().toISOString(),
        method: 'sha256-metadata-v1', outcome: Object.values(checks).every(Boolean) ? 'passed' : 'failed',
        expectedSha256: row.expectedSha256, actualSha256, expectedBytes: row.expectedBytes, actualBytes, checks };
      if (!validArtifactVerification(receipt, receipt)) throw new Error('ARTIFACT_VERIFICATION_CORRUPT');
      this.db.prepare('INSERT INTO artifact_verifications(id,project_id,artifact_id,version,receipt,checked_at) VALUES(?,?,?,?,?,?)')
        .run(receipt.id, projectId, artifactId, version, JSON.stringify(receipt), receipt.checkedAt);
      this.db.prepare(`DELETE FROM artifact_verifications WHERE project_id=? AND artifact_id=? AND version=? AND id NOT IN
        (SELECT id FROM artifact_verifications WHERE project_id=? AND artifact_id=? AND version=? ORDER BY rowid DESC LIMIT 20)`)
        .run(projectId, artifactId, version, projectId, artifactId, version);
      return receipt;
    });
  }

  getLatestArtifactVerification(projectId: string, artifactId: string, version: number): ArtifactVerification | undefined {
    const row = this.db.prepare(`SELECT v.id,v.project_id AS projectId,v.artifact_id AS artifactId,v.version,v.checked_at AS checkedAt,
      CASE WHEN length(v.receipt)<=4096 THEN v.receipt ELSE NULL END AS receipt
      FROM artifact_verifications v JOIN project_artifacts a ON a.project_id=v.project_id AND a.id=v.artifact_id
      WHERE v.project_id=? AND v.artifact_id=? AND v.version=? AND ${visibleArtifactSource('a')}
      ORDER BY v.checked_at DESC,v.rowid DESC LIMIT 1`).get(projectId, artifactId, version) as {
        id: string; projectId: string; artifactId: string; version: number; checkedAt: string; receipt: string | null;
      } | undefined;
    if (!row) return undefined;
    let receipt: unknown;
    try { receipt = row.receipt === null ? null : JSON.parse(row.receipt); } catch { throw new Error('ARTIFACT_VERIFICATION_CORRUPT'); }
    if (!validArtifactVerification(receipt, row)) throw new Error('ARTIFACT_VERIFICATION_CORRUPT');
    return receipt;
  }

  saveProjectArtifactVersion(projectId: string, artifactId: string,
    input: { content: string; expectedVersion: number; expectedSha256: string }, idempotencyKey: string):
    { artifact: ProjectArtifact; created: boolean; replayed: boolean } | undefined {
    if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim() || idempotencyKey.length > 128) {
      throw new Error('INVALID_IDEMPOTENCY_KEY');
    }
    const bytes = encodeProjectArtifactContent(input.content);
    if (!bytes) throw new Error('PROJECT_ARTIFACT_CONTENT_INVALID');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    return this.transaction(() => {
      const prior = this.db.prepare(`SELECT version,base_version AS baseVersion,base_sha256 AS baseSha256,sha256
        FROM project_artifact_versions WHERE project_id=? AND artifact_id=? AND idempotency_key=?`)
        .get(projectId, artifactId, idempotencyKey) as { version: number; baseVersion: number; baseSha256: string; sha256: string } | undefined;
      if (prior) {
        if (prior.baseVersion !== input.expectedVersion || prior.baseSha256 !== input.expectedSha256 || prior.sha256 !== sha256) {
          throw new Error('IDEMPOTENCY_CONFLICT');
        }
        const savedVersion = this.getProjectArtifactVersion(projectId, artifactId, prior.version);
        return savedVersion ? { artifact: savedVersion, created: false, replayed: true } : undefined;
      }
      const current = this.getProjectArtifact(projectId, artifactId);
      if (!current) return undefined;
      if (current.version !== input.expectedVersion || current.sha256 !== input.expectedSha256) {
        throw new Error('PROJECT_ARTIFACT_VERSION_CONFLICT');
      }
      if (current.version >= 1_000_000) throw new Error('PROJECT_ARTIFACT_VERSION_LIMIT');
      const version = current.version + 1;
      const createdAt = new Date().toISOString();
      this.db.prepare(`INSERT INTO project_artifact_versions(project_id,artifact_id,version,base_version,base_sha256,
        byte_length,sha256,content,idempotency_key,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)`)
        .run(projectId, artifactId, version, current.version, current.sha256, bytes.byteLength, sha256, bytes, idempotencyKey, createdAt);
      const updated = this.db.prepare(`UPDATE project_artifacts SET current_version=?,byte_length=?,sha256=?,content=?,updated_at=?
        WHERE project_id=? AND id=? AND current_version=? AND sha256=?`)
        .run(version, bytes.byteLength, sha256, bytes, createdAt, projectId, artifactId, current.version, current.sha256);
      if (Number(updated.changes) !== 1) throw new Error('PROJECT_ARTIFACT_VERSION_CONFLICT');
      this.event(projectId, 'artifact.updated', { id: artifactId, version, byteLength: bytes.byteLength, sha256, updatedAt: createdAt });
      const artifact = this.getProjectArtifact(projectId, artifactId);
      if (!artifact) throw new Error('PROJECT_ARTIFACT_NOT_FOUND');
      return { artifact, created: true, replayed: false };
    });
  }

  deleteProjectArtifact(projectId: string, artifactId: string): ProjectArtifactListItem | undefined {
    return this.transaction(() => {
      const row = this.db.prepare(`SELECT id,project_id AS projectId,conversation_id AS conversationId,
        source_message_id AS sourceMessageId,name,format,media_type AS mediaType,byte_length AS byteLength,
        sha256,current_version AS version,created_at AS createdAt,updated_at AS updatedAt FROM project_artifacts
        WHERE project_id=? AND id=? AND ${visibleArtifactSource('project_artifacts')}`)
        .get(projectId, artifactId) as ProjectArtifactListItem | undefined;
      if (!row) return undefined;
      this.db.prepare('DELETE FROM project_artifacts WHERE project_id=? AND id=?').run(projectId, artifactId);
      this.event(projectId, 'artifact.deleted', {
        id: row.id, conversationId: row.conversationId, sourceMessageId: row.sourceMessageId,
        name: row.name, format: row.format, createdAt: new Date().toISOString()
      });
      return row;
    });
  }

  setMessageFeedback(projectId: string, conversationId: string, messageId: string, rating: MessageFeedback['rating'], idempotencyKey: string):
    { feedback: MessageFeedback | null; replayed: boolean } {
    if (rating !== 'positive' && rating !== 'negative') throw new Error('INVALID_MESSAGE_FEEDBACK');
    return this.mutateMessageFeedback(projectId, conversationId, messageId, 'put', rating, idempotencyKey);
  }

  clearMessageFeedback(projectId: string, conversationId: string, messageId: string, idempotencyKey: string):
    { feedback: MessageFeedback | null; replayed: boolean } {
    return this.mutateMessageFeedback(projectId, conversationId, messageId, 'delete', null, idempotencyKey);
  }

  private mutateMessageFeedback(projectId: string, conversationId: string, messageId: string,
    operation: 'put' | 'delete', rating: MessageFeedback['rating'] | null, idempotencyKey: string):
    { feedback: MessageFeedback | null; replayed: boolean } {
    if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim() || idempotencyKey.length > 128) {
      throw new Error('INVALID_IDEMPOTENCY_KEY');
    }
    return this.transaction(() => {
      const conversation = this.getConversation(projectId, conversationId);
      if (!conversation) throw new Error('CONVERSATION_NOT_FOUND');
      const message = this.db.prepare('SELECT role FROM messages WHERE id=? AND conversation_id=?')
        .get(messageId, conversationId) as { role: Message['role'] } | undefined;
      if (!message) throw new Error('MESSAGE_NOT_FOUND');
      if (message.role !== 'assistant') throw new Error('MESSAGE_FEEDBACK_NOT_ALLOWED');

      const previous = this.db.prepare(`SELECT message_id AS messageId,operation,request_rating AS requestRating,result_json AS resultJson
        FROM message_feedback_operations WHERE conversation_id=? AND idempotency_key=?`)
        .get(conversationId, idempotencyKey) as { messageId: string; operation: 'put' | 'delete'; requestRating: MessageFeedback['rating'] | null; resultJson: string } | undefined;
      if (previous) {
        if (previous.messageId !== messageId || previous.operation !== operation || previous.requestRating !== rating) {
          throw new Error('MESSAGE_FEEDBACK_IDEMPOTENCY_CONFLICT');
        }
        let result: unknown;
        try { result = JSON.parse(previous.resultJson) as unknown; }
        catch { throw new Error('MESSAGE_FEEDBACK_STORE_CORRUPT'); }
        if (!result || typeof result !== 'object' || Array.isArray(result) || !Object.hasOwn(result, 'feedback') || Object.keys(result).length !== 1) {
          throw new Error('MESSAGE_FEEDBACK_STORE_CORRUPT');
        }
        const storedFeedback = (result as { feedback?: unknown }).feedback;
        if (storedFeedback !== null && (!storedFeedback || typeof storedFeedback !== 'object' || Array.isArray(storedFeedback) ||
            Object.keys(storedFeedback).length !== 2 ||
            ((storedFeedback as { rating?: unknown }).rating !== 'positive' && (storedFeedback as { rating?: unknown }).rating !== 'negative') ||
            typeof (storedFeedback as { updatedAt?: unknown }).updatedAt !== 'string' ||
            !Number.isFinite(Date.parse((storedFeedback as { updatedAt: string }).updatedAt)))) {
          throw new Error('MESSAGE_FEEDBACK_STORE_CORRUPT');
        }
        return { feedback: storedFeedback as MessageFeedback | null, replayed: true };
      }

      if (conversation.archivedAt !== null || conversation.deletedAt !== null) throw new Error('CONVERSATION_READONLY');
      if (conversation.expiresAt !== null && Date.parse(conversation.expiresAt) <= Date.now()) throw new Error('CONVERSATION_EXPIRED');

      let feedback: MessageFeedback | null = null;
      if (operation === 'put') {
        if (rating === null) throw new Error('INVALID_MESSAGE_FEEDBACK');
        feedback = { rating, updatedAt: new Date().toISOString() };
        this.db.prepare(`INSERT INTO message_feedback(message_id,rating,updated_at) VALUES(?,?,?)
          ON CONFLICT(message_id) DO UPDATE SET rating=excluded.rating,updated_at=excluded.updated_at`)
          .run(messageId, feedback.rating, feedback.updatedAt);
      } else {
        this.db.prepare('DELETE FROM message_feedback WHERE message_id=?').run(messageId);
      }
      this.db.prepare(`INSERT INTO message_feedback_operations(conversation_id,idempotency_key,message_id,operation,request_rating,result_json,created_at)
        VALUES(?,?,?,?,?,?,?)`).run(conversationId, idempotencyKey, messageId, operation, rating, JSON.stringify({ feedback }), new Date().toISOString());
      return { feedback, replayed: false };
    });
  }

  private attachmentSummaries(ids: readonly string[]): MessageAttachmentSummary[] {
    const select = this.db.prepare(`SELECT id,name,format,byte_length AS byteLength,sha256,created_at AS createdAt
      FROM conversation_attachments WHERE id=?`);
    return ids.map(id => {
      const row = select.get(id) as MessageAttachmentSummary | undefined;
      if (!row) throw new Error('ATTACHMENT_NOT_FOUND');
      return row;
    });
  }

  private insertMessage(projectId: string, conversationId: string, role: Message['role'], content: string, idempotencyKey?: string,
    citations?: readonly MessageCitation[], attachmentIds?: readonly string[], allowInheritedAttachmentOwners = false): { message: Message; created: boolean } {
    const normalizedCitations = normalizeMessageCitations(role, citations);
    const normalizedAttachmentIds = normalizeMessageAttachmentIds(role, attachmentIds);
    for (const attachmentId of normalizedAttachmentIds) {
      const attachment = this.db.prepare('SELECT project_id AS projectId,conversation_id AS conversationId FROM conversation_attachments WHERE id=?')
        .get(attachmentId) as { projectId: string; conversationId: string } | undefined;
      if (!attachment || attachment.projectId !== projectId || (!allowInheritedAttachmentOwners && attachment.conversationId !== conversationId)) {
        throw new Error('ATTACHMENT_NOT_FOUND');
      }
    }
    if (idempotencyKey) {
      const existingRow = this.db.prepare('SELECT id,conversation_id AS conversationId,role,content,created_at AS createdAt FROM messages WHERE conversation_id=? AND idempotency_key=?')
        .get(conversationId, idempotencyKey) as MessageRow | undefined;
      if (existingRow) {
        const existing = this.hydrateMessages([existingRow])[0]!;
        if (existing.role !== role || existing.content !== content || JSON.stringify(existing.citations) !== JSON.stringify(normalizedCitations) ||
            JSON.stringify((existing.attachments ?? []).map(item => item.id)) !== JSON.stringify(normalizedAttachmentIds)) {
          throw new Error('IDEMPOTENCY_CONFLICT');
        }
        return { message: existing, created: false };
      }
    }
    const message: Message = { id: randomUUID(), conversationId, role, content, createdAt: new Date().toISOString(), citations: normalizedCitations };
    this.db.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?)')
      .run(message.id, conversationId, role, content, idempotencyKey ?? null, message.createdAt);
    const insertCitation = this.db.prepare('INSERT INTO message_citations(message_id,ordinal,source_id,source_hash,start_line,end_line) VALUES(?,?,?,?,?,?)');
    for (let ordinal = 0; ordinal < message.citations.length; ordinal += 1) {
      const citation = message.citations[ordinal]!;
      insertCitation.run(message.id, ordinal, citation.sourceId, citation.sha256, citation.startLine, citation.endLine);
    }
    const insertAttachment = this.db.prepare('INSERT INTO message_attachments(message_id,ordinal,attachment_id) VALUES(?,?,?)');
    for (let ordinal = 0; ordinal < normalizedAttachmentIds.length; ordinal += 1) {
      insertAttachment.run(message.id, ordinal, normalizedAttachmentIds[ordinal]!);
    }
    if (normalizedAttachmentIds.length) message.attachments = this.attachmentSummaries(normalizedAttachmentIds);
    this.event(projectId, 'message.created', { id: message.id, conversationId, role });
    const conversation = this.getConversation(projectId, conversationId);
    const eligibleForMemory = conversation && !conversation.isTemporary && conversation.deletedAt === null &&
      (!conversation.expiresAt || Date.parse(conversation.expiresAt) > Date.now());
    if (role === 'user' && eligibleForMemory && this.getMemorySettings(projectId)?.autoCaptureEnabled) {
      const queued = this.db.prepare(`INSERT OR IGNORE INTO memory_capture_jobs(id,project_id,conversation_id,message_id,status,attempts,reason,created_at,updated_at,source_sequence)
        VALUES(?,?,?,?,'queued',0,NULL,?,?,?)`).run(randomUUID(), projectId, conversationId, message.id, message.createdAt, message.createdAt, memoryEventSequence(this.db));
      if (Number(queued.changes) === 1) this.event(projectId, 'memory.capture-queued', { conversationId, messageId: message.id });
    }
    return { message, created: true };
  }

  editUserMessage(projectId: string, conversationId: string, messageId: string, content: string, idempotencyKey: string): { conversation: Conversation; message: Message; replayed: boolean } {
    if (typeof content !== 'string' || !content.trim() || content.length > 100_000) throw new Error('INVALID_MESSAGE');
    if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim() || idempotencyKey.length > 128) throw new Error('INVALID_IDEMPOTENCY_KEY');
    return this.transaction(() => {
      const source = this.getConversation(projectId, conversationId);
      if (!source) throw new Error('CONVERSATION_NOT_FOUND');
      if (source.archivedAt !== null) throw new Error('CONVERSATION_ARCHIVED');
      if (source.deletedAt !== null) throw new Error('CONVERSATION_DELETED');
      if (source.isTemporary) throw new Error('TEMPORARY_BRANCH_FORBIDDEN');
      if (source.expiresAt && Date.parse(source.expiresAt) <= Date.now()) throw new Error('CONVERSATION_EXPIRED');
      const targetRow = this.db.prepare(`SELECT id,conversation_id AS conversationId,role,content,created_at AS createdAt
        FROM messages WHERE conversation_id=? AND id=?`).get(conversationId, messageId) as MessageRow | undefined;
      const target = targetRow ? this.hydrateMessages([targetRow])[0] : undefined;
      if (!target) throw new Error('MESSAGE_NOT_FOUND');
      if (target.role !== 'user') throw new Error('MESSAGE_NOT_EDITABLE');

      const keyHash = createHash('sha256').update(idempotencyKey).digest('hex');
      const requestHash = createHash('sha256').update(JSON.stringify([projectId, conversationId, messageId, content])).digest('hex');
      const previous = this.db.prepare(`SELECT payload FROM events
        WHERE scope_id=? AND type='conversation.message-edited'
          AND json_extract(payload,'$.idempotencyKeyHash')=? ORDER BY sequence LIMIT 1`).get(projectId, keyHash) as { payload: string } | undefined;
      if (previous) {
        const record = JSON.parse(previous.payload) as { requestHash: string; conversationId: string; messageId: string };
        if (record.requestHash !== requestHash) throw new Error('IDEMPOTENCY_CONFLICT');
        const branch = this.getConversation(projectId, record.conversationId);
        const messageRow = branch && this.db.prepare(`SELECT id,conversation_id AS conversationId,role,content,created_at AS createdAt
          FROM messages WHERE conversation_id=? AND id=? AND role='user'`).get(branch.id, record.messageId) as MessageRow | undefined;
        const message = messageRow ? this.hydrateMessages([messageRow])[0] : undefined;
        if (!branch || !message) throw new Error('IDEMPOTENCY_RESULT_GONE');
        return { conversation: branch, message, replayed: true };
      }

      const editSuffix = ' · edit';
      const baseTitle = source.title.trimEnd().replace(/(?:\s*·\s*edit)+$/iu, '').trimEnd();
      const branch: Conversation = {
        id: randomUUID(), projectId, title: `${baseTitle.slice(0, 200 - editSuffix.length)}${editSuffix}`,
        parentId: source.id, createdAt: new Date().toISOString(), archivedAt: null, deletedAt: null,
        isTemporary: false, expiresAt: null, mode: source.mode
      };
      this.db.prepare('INSERT INTO conversations(id,project_id,title,parent_id,created_at,archived_at,deleted_at,is_temporary,expires_at,mode) VALUES(?,?,?,?,?,NULL,NULL,0,NULL,?)')
        .run(branch.id, projectId, branch.title, branch.parentId, branch.createdAt, branch.mode);
      this.event(projectId, 'conversation.created', branch);
      const prefixRows = this.db.prepare(`SELECT id,conversation_id AS conversationId,role,content,created_at AS createdAt
        FROM messages WHERE conversation_id=? AND (created_at,id)<(?,?) ORDER BY created_at,id`).all(conversationId, target.createdAt, target.id) as MessageRow[];
      const prefix = this.hydrateMessages(prefixRows);
      this.copyMessageRows(prefix, branch.id);
      const inheritedAttachments = target.attachments?.map(attachment => attachment.id);
      const inserted = this.insertMessage(projectId, branch.id, 'user', content, idempotencyKey, undefined, inheritedAttachments, true);
      this.event(projectId, 'conversation.message-edited', {
        idempotencyKeyHash: keyHash, requestHash, sourceConversationId: source.id, sourceMessageId: messageId,
        conversationId: branch.id, messageId: inserted.message.id
      });
      return { conversation: branch, message: inserted.message, replayed: false };
    });
  }

  listMessages(projectId: string, conversationId: string): Message[] | undefined {
    const conversation = this.getConversation(projectId, conversationId);
    if (!conversation || conversation.deletedAt !== null || (conversation.expiresAt !== null && Date.parse(conversation.expiresAt) <= Date.now())) {
      this.cleanupConversationRetention();
      return undefined;
    }
    const rows = this.db.prepare('SELECT id,conversation_id AS conversationId,role,content,created_at AS createdAt FROM messages WHERE conversation_id=? ORDER BY created_at,id')
      .all(conversationId) as MessageRow[];
    return this.hydrateMessages(rows);
  }

  pageMessages(projectId: string, conversationId: string, limit: number, before?: string) {
    const conversation = this.getConversation(projectId, conversationId);
    if (!conversation || conversation.deletedAt !== null || (conversation.expiresAt !== null && Date.parse(conversation.expiresAt) <= Date.now())) {
      this.cleanupConversationRetention();
      return undefined;
    }
    const cursor = before === undefined ? undefined : this.db.prepare(
      'SELECT created_at FROM messages WHERE conversation_id=? AND id=?'
    ).get(conversationId, before);
    if (before !== undefined && !cursor) throw new Error('INVALID_MESSAGE_CURSOR');
    const fields = 'SELECT id,conversation_id AS conversationId,role,content,created_at AS createdAt FROM messages WHERE conversation_id=?';
    const order = ' ORDER BY created_at DESC,id DESC LIMIT ?';
    const rows = (cursor
      ? this.db.prepare(fields + ' AND (created_at,id)<(?,?)' + order).all(conversationId, cursor.created_at!, before!, limit + 1)
      : this.db.prepare(fields + order).all(conversationId, limit + 1)) as MessageRow[];
    const messages = this.hydrateMessages(rows.slice(0, limit).reverse());
    return { messages, nextBefore: rows.length > limit ? messages[0]!.id : null };
  }

  conversationMessageWindow(projectId: string, conversationId: string, messageId: string, view: MessageNavigationView = 'active') {
    const window = readConversationMessageWindow(this.db, projectId, conversationId, messageId, view);
    if (!window) return undefined;
    return { messages: this.hydrateMessages(window.rows), nextBefore: window.nextBefore, nextAfter: window.nextAfter };
  }

  conversationMessagesAfter(projectId: string, conversationId: string, after: string, view: MessageNavigationView = 'active') {
    const page = readConversationMessagesAfter(this.db, projectId, conversationId, after, view);
    if (!page) return undefined;
    return { messages: this.hydrateMessages(page.rows), nextAfter: page.nextAfter };
  }

  searchConversationMessages(projectId: string, query: string, requestedView: ConversationView | boolean = 'active') {
    if (!this.getProject(projectId)) return undefined;
    this.cleanupConversationRetention();
    const view: ConversationView = typeof requestedView === 'boolean' ? (requestedView ? 'archived' : 'active') : requestedView;
    if (view === 'active') {
      // Trigram MATCH accelerates literal substrings of at least three Unicode characters.
      // Short queries still search all active project messages through the scoped document index.
      if (!query || query.length > 200 || query.includes('\0')) return { matches: [], truncated: false };
      const useTrigram = Array.from(query).length >= 3;
      const from = useTrigram
        ? `active_message_search_fts JOIN active_message_search_documents d ON d.id=active_message_search_fts.rowid`
        : `active_message_search_documents d`;
      const match = useTrigram ? 'AND active_message_search_fts MATCH ?' : '';
      const phrase = `"${query.replaceAll('"', '""')}"`;
      const hits = this.db.prepare(`WITH matches AS (
        SELECT m.id AS messageId,c.id AS conversationId,c.title,m.created_at AS createdAt,m.content,
          instr(lower(m.content),lower(?)) AS position
        FROM ${from} JOIN messages m ON m.id=d.message_id JOIN conversations c ON c.id=m.conversation_id
        WHERE d.project_id=? AND c.project_id=d.project_id AND c.archived_at IS NULL
          AND c.deleted_at IS NULL AND c.is_temporary=0 ${match}
      ) SELECT messageId,conversationId,title,createdAt,substr(content,max(1,position-60),240) AS excerpt
        FROM matches WHERE position>0 ORDER BY createdAt DESC,messageId DESC LIMIT 31`)
        .all(...(useTrigram ? [query, projectId, phrase] : [query, projectId])) as Array<{
          messageId: string; conversationId: string; title: string; createdAt: string; excerpt: string;
        }>;
      return { matches: hits.slice(0, 30), truncated: hits.length > 30 };
    }
    const predicates: Record<ConversationView, string> = {
      active: 'c.archived_at IS NULL AND c.deleted_at IS NULL AND c.is_temporary=0',
      archived: 'c.archived_at IS NOT NULL AND c.deleted_at IS NULL AND c.is_temporary=0',
      trash: 'c.deleted_at IS NOT NULL AND c.is_temporary=0',
      temporary: 'c.is_temporary=1 AND c.deleted_at IS NULL AND c.expires_at>?'
    };
    const now = new Date().toISOString();
    const hits = this.db.prepare(`
      WITH recent AS MATERIALIZED (
        SELECT m.id AS messageId, c.id AS conversationId, c.title, m.created_at AS createdAt
        FROM conversations c JOIN messages m ON m.conversation_id=c.id
        WHERE c.project_id=? AND ${predicates[view]}
        ORDER BY m.created_at DESC,m.id DESC LIMIT 2000
      ), matches AS (
        SELECT recent.*,m.content,instr(lower(m.content),lower(?)) AS position
        FROM recent JOIN messages m ON m.id=recent.messageId
      )
      SELECT messageId,conversationId,title,createdAt,
        substr(content,max(1,position-60),240) AS excerpt
      FROM matches WHERE position>0 ORDER BY createdAt DESC,messageId DESC LIMIT 31
    `).all(...(view === 'temporary' ? [projectId, now, query] : [projectId, query])) as Array<{
      messageId: string; conversationId: string; title: string; createdAt: string; excerpt: string;
    }>;
    return { matches: hits.slice(0, 30), truncated: hits.length > 30 };
  }

  events(scopeId: string, after = 0, limit = 100): Event[] {
    const rows = this.db.prepare('SELECT sequence,id,scope_id AS scopeId,type,payload,created_at AS createdAt FROM events WHERE scope_id=? AND sequence>? ORDER BY sequence LIMIT ?')
      .all(scopeId, after, limit) as EventStorageRow[];
    return rows.map(mapEventStorageRow);
  }

  recentEvents(projectId: string, limit = 50): Event[] | undefined {
    if (!this.getProject(projectId)) return undefined;
    const boundedLimit = Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : 50, 100));
    const rows = this.db.prepare(`SELECT sequence,id,scope_id AS scopeId,type,payload,created_at AS createdAt
      FROM events WHERE scope_id=? ORDER BY sequence DESC LIMIT ?`).all(projectId, boundedLimit) as EventStorageRow[];
    return rows.map(mapEventStorageRow).reverse();
  }

  eventHistory(projectId: string, limit = 50, beforeSequence?: number): EventHistoryPage | undefined {
    if (!this.getProject(projectId)) return undefined;
    if (beforeSequence !== undefined && (!Number.isSafeInteger(beforeSequence) || beforeSequence < 1)) {
      throw new Error('INVALID_EVENT_CURSOR');
    }
    const boundedLimit = Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : 50, 100));
    const rows = (beforeSequence === undefined
      ? this.db.prepare(`SELECT sequence,id,scope_id AS scopeId,type,payload,created_at AS createdAt
          FROM events WHERE scope_id=? ORDER BY sequence DESC LIMIT ?`).all(projectId, boundedLimit + 1)
      : this.db.prepare(`SELECT sequence,id,scope_id AS scopeId,type,payload,created_at AS createdAt
          FROM events WHERE scope_id=? AND sequence<? ORDER BY sequence DESC LIMIT ?`).all(projectId, beforeSequence, boundedLimit + 1)) as EventStorageRow[];
    const hasMore = rows.length > boundedLimit;
    const events = rows.slice(0, boundedLimit).map(mapEventStorageRow).reverse();
    return { events, hasMore, nextCursor: hasMore ? events[0]?.sequence ?? null : null };
  }

  createTaskQuestion(projectId: string, taskId: string, runRevision: number, question: string, leaseId: string):
    { question: AgentQuestion; task: Task } {
    const normalized = question.trim();
    if (!normalized || countUnicodeCodePoints(normalized) > MAX_AGENT_QUESTION_LENGTH ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(normalized)) throw new Error('INVALID_AGENT_QUESTION');
    return this.transaction(() => {
      const task = this.getTask(projectId, taskId);
      if (!task) throw new Error('TASK_NOT_FOUND');
      if (task.state !== 'running' || task.revision !== runRevision) throw new Error('TASK_QUESTION_RUN_STALE');
      const now = new Date().toISOString();
      const liveLease = this.db.prepare("SELECT 1 FROM task_run_leases WHERE project_id=? AND task_id=? AND owner_id=? AND lease_id=? AND expires_at>?")
        .get(projectId, taskId, this.terminalSessionOwnerId, leaseId, now);
      if (!liveLease) throw new Error('TASK_QUESTION_RUN_LEASE_LOST');
      const prior = this.db.prepare("SELECT id FROM agent_questions WHERE project_id=? AND task_id=? AND run_revision=?")
        .get(projectId, taskId, runRevision);
      if (prior) throw new Error('TASK_QUESTION_ALREADY_CREATED');
      const id = randomUUID();
      this.db.prepare("INSERT INTO agent_questions(id,project_id,task_id,run_revision,question,state,revision,created_at,updated_at) VALUES(?,?,?,?,?,'open',1,?,?)")
        .run(id, projectId, taskId, runRevision, normalized, now, now);
      const waiting = this.transitionTaskInTransaction(projectId, taskId, runRevision, 'waiting');
      this.event(projectId, 'task.question-created', { questionId: id, taskId, revision: 1 });
      return { question: this.getAgentQuestion(projectId, id)!, task: waiting };
    });
  }

  listAnsweredTaskQuestions(projectId: string, taskId: string, limit = 4): Array<Pick<AgentQuestion, 'question' | 'answer'>> {
    if (!this.getTask(projectId, taskId)) return [];
    const boundedLimit = Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : 4, 8));
    const rows = this.db.prepare("SELECT question,answer FROM agent_questions WHERE project_id=? AND task_id=? AND state='answered' ORDER BY run_revision DESC LIMIT ?")
      .all(projectId, taskId, boundedLimit) as Array<{ question: string; answer: string }>;
    return rows.reverse();
  }

  answerTaskQuestion(projectId: string, taskId: string, questionId: string, expectedRevision: number, answer: string, idempotencyKey: string):
    { question: ProjectInboxAgentQuestion; task: Task; replayed: boolean } {
    const normalized = answer.trim();
    if (!normalized || countUnicodeCodePoints(normalized) > MAX_AGENT_ANSWER_LENGTH ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(normalized)) throw new Error('INVALID_AGENT_ANSWER');
    if (!/^[A-Za-z0-9._:-]{1,128}$/u.test(idempotencyKey)) throw new Error('INVALID_IDEMPOTENCY_KEY');
    const answerHash = createHash('sha256').update(normalized, 'utf8').digest('hex');
    return this.transaction(() => {
      const question = this.getAgentQuestion(projectId, questionId);
      if (!question || question.taskId !== taskId) throw new Error('TASK_QUESTION_NOT_FOUND');
      if (question.state === 'answered') {
        if (question.idempotencyKey === idempotencyKey && question.answerHash === answerHash) {
          const task = this.getTask(projectId, taskId);
          if (!task) throw new Error('TASK_NOT_FOUND');
          return { question: this.getInboxAgentQuestion(projectId, questionId)!, task, replayed: true };
        }
        throw new Error('IDEMPOTENCY_CONFLICT');
      }
      if (question.state !== 'open') throw new Error('TASK_QUESTION_CLOSED');
      if (question.revision !== expectedRevision) throw new Error('REVISION_CONFLICT');
      const task = this.getTask(projectId, taskId);
      if (!task) throw new Error('TASK_NOT_FOUND');
      if (task.state !== 'waiting') throw new Error('TASK_QUESTION_TASK_NOT_WAITING');
      const keyOwner = this.db.prepare("SELECT id FROM agent_questions WHERE project_id=? AND idempotency_key=?").get(projectId, idempotencyKey);
      if (keyOwner) throw new Error('IDEMPOTENCY_CONFLICT');
      const now = new Date().toISOString();
      const changedQuestion = this.db.prepare("UPDATE agent_questions SET state='answered',revision=revision+1,answer=?,idempotency_key=?,answer_hash=?,updated_at=?,answered_at=? WHERE id=? AND project_id=? AND task_id=? AND state='open' AND revision=?")
        .run(normalized, idempotencyKey, answerHash, now, now, questionId, projectId, taskId, expectedRevision);
      if (changedQuestion.changes !== 1) throw new Error('REVISION_CONFLICT');
      const changedTask = this.db.prepare("UPDATE tasks SET state='queued',revision=revision+1,updated_at=? WHERE project_id=? AND id=? AND state='waiting' AND revision=?")
        .run(now, projectId, taskId, task.revision);
      if (changedTask.changes !== 1) throw new Error('REVISION_CONFLICT');
      this.event(projectId, 'task.transitioned', { id: taskId, from: 'waiting', to: 'queued', revision: task.revision + 1 });
      this.event(projectId, 'task.question-answered', { questionId, taskId, revision: question.revision + 1 });
      return { question: this.getInboxAgentQuestion(projectId, questionId)!, task: this.getTask(projectId, taskId)!, replayed: false };
    });
  }

  dismissTaskQuestion(projectId: string, taskId: string, questionId: string, expectedRevision: number):
    { question: ProjectInboxAgentQuestion; task: Task; replayed: boolean } {
    return this.transaction(() => {
      const question = this.getAgentQuestion(projectId, questionId);
      if (!question || question.taskId !== taskId) throw new Error('TASK_QUESTION_NOT_FOUND');
      const task = this.getTask(projectId, taskId);
      if (!task) throw new Error('TASK_NOT_FOUND');
      if (question.state === 'dismissed') return { question: this.getInboxAgentQuestion(projectId, questionId)!, task, replayed: true };
      if (question.state !== 'open') throw new Error('TASK_QUESTION_CLOSED');
      if (question.revision !== expectedRevision) throw new Error('REVISION_CONFLICT');
      if (task.state !== 'waiting') throw new Error('TASK_QUESTION_TASK_NOT_WAITING');
      const now = new Date().toISOString();
      const changed = this.db.prepare("UPDATE agent_questions SET state='dismissed',revision=revision+1,updated_at=? WHERE id=? AND project_id=? AND task_id=? AND state='open' AND revision=?")
        .run(now, questionId, projectId, taskId, expectedRevision);
      if (changed.changes !== 1) throw new Error('REVISION_CONFLICT');
      const blocked = this.transitionTaskInTransaction(projectId, taskId, task.revision, 'blocked',
        'The user dismissed ECHA’s clarification question.');
      this.event(projectId, 'task.question-dismissed', { questionId, taskId, revision: question.revision + 1 });
      return { question: this.getInboxAgentQuestion(projectId, questionId)!, task: blocked, replayed: false };
    });
  }

  private getAgentQuestion(projectId: string, questionId: string): AgentQuestion | undefined {
    return this.db.prepare("SELECT id,project_id AS projectId,task_id AS taskId,run_revision AS runRevision,question,state,revision,answer,idempotency_key AS idempotencyKey,answer_hash AS answerHash,created_at AS createdAt,updated_at AS updatedAt,answered_at AS answeredAt FROM agent_questions WHERE project_id=? AND id=?")
      .get(projectId, questionId) as AgentQuestion | undefined;
  }

  private getInboxAgentQuestion(projectId: string, questionId: string): ProjectInboxAgentQuestion | undefined {
    const question = this.getAgentQuestion(projectId, questionId);
    if (!question) return undefined;
    const task = this.getTask(projectId, question.taskId);
    if (!task) return undefined;
    return { id: question.id, kind: 'agent-question', taskId: question.taskId, title: task.objective.slice(0, 300),
      question: question.question, state: question.state, revision: question.revision, createdAt: question.createdAt,
      updatedAt: question.updatedAt, ...(question.answer !== null ? { answer: question.answer } : {}),
      ...(question.answeredAt !== null ? { answeredAt: question.answeredAt } : {}) };
  }

  listProjectInbox(projectId: string): { items: ProjectInboxItem[]; truncated: boolean } | undefined {
    if (!this.getProject(projectId)) return undefined;
    const queryLimit = 101;
    const taskRows = this.db.prepare(`SELECT id AS taskId,objective AS title,created_at AS createdAt,updated_at AS updatedAt
      FROM tasks WHERE project_id=? AND state='verifying' ORDER BY updated_at DESC,id DESC LIMIT ?`)
      .all(projectId, queryLimit) as Array<{ taskId: string; title: string; createdAt: string; updatedAt: string }>;
    const reportRows = this.db.prepare(`SELECT id AS taskId,objective AS title,evidence,created_at AS createdAt,updated_at AS updatedAt
      FROM tasks WHERE project_id=? AND state='completed' AND evidence IS NOT NULL AND length(evidence) BETWEEN 10 AND ${MAX_HUMAN_REVIEWED_REPORT_LENGTH}
        AND substr(evidence,1,9)='verified:'
      ORDER BY updated_at DESC,id DESC LIMIT ?`)
      .all(projectId, queryLimit) as Array<{ taskId: string; title: string; evidence: string; createdAt: string; updatedAt: string }>;
    const effectRows = this.db.prepare(`SELECT e.id AS effectId,e.task_id AS taskId,t.objective AS title,e.tool_id AS toolId,
        e.created_at AS createdAt,e.updated_at AS updatedAt,o.state AS deliveryState,
        COALESCE(o.delivery_attempts,0) AS deliveryAttempts,
        json_extract(review.payload,'$.disposition') AS disposition
      FROM tool_effects e
      JOIN tasks t ON t.id=e.task_id AND t.project_id=e.project_id
      LEFT JOIN tool_effect_outbox o ON o.effect_id=e.id
      LEFT JOIN (
        SELECT json_extract(payload,'$.effectId') AS effectId,MAX(sequence) AS sequence
        FROM events WHERE scope_id=? AND type='tool.reviewed'
        GROUP BY json_extract(payload,'$.effectId')
      ) latest ON latest.effectId=e.id
      LEFT JOIN events review ON review.sequence=latest.sequence AND review.scope_id=e.project_id
      WHERE e.project_id=? AND e.state='uncertain'
        AND COALESCE(json_extract(review.payload,'$.disposition'),'inconclusive')='inconclusive'
      ORDER BY e.updated_at DESC,e.id DESC LIMIT ?`).all(projectId, projectId, queryLimit) as Array<{
        effectId: string; taskId: string; title: string; toolId: string; createdAt: string; updatedAt: string;
        deliveryState: ToolEffectOutbox['state'] | null; deliveryAttempts: number;
        disposition: 'inconclusive' | null;
      }>;
    const notificationRows = this.db.prepare(`SELECT e.id AS eventId,f.trigger_id AS triggerId,tr.agent_id AS agentId,
        a.name AS agentName,f.source_event_type AS eventType,f.source_task_id AS sourceTaskId,
        source_task.objective AS title,f.task_id AS taskId,e.created_at AS createdAt,
        CASE cleanup.state WHEN 'cleaned' THEN 'cleaned' WHEN 'conflict' THEN 'cleanup-conflict' WHEN 'pending' THEN 'cleanup-pending'
          ELSE COALESCE(receipt.state,'available') END AS localReceiptState
      FROM events e
      JOIN personal_agent_trigger_fires f ON f.project_id=e.scope_id AND f.notification_state='delivered'
        AND f.trigger_id=json_extract(e.payload,'$.triggerId')
        AND f.source_event_type=json_extract(e.payload,'$.eventType')
        AND f.source_task_id=json_extract(e.payload,'$.sourceTaskId')
        AND f.task_id=json_extract(e.payload,'$.taskId')
      JOIN personal_agent_event_triggers tr ON tr.project_id=f.project_id AND tr.id=f.trigger_id
      JOIN personal_agents a ON a.project_id=tr.project_id AND a.id=tr.agent_id
      JOIN tasks source_task ON source_task.project_id=f.project_id AND source_task.id=f.source_task_id
      JOIN tasks followup_task ON followup_task.project_id=f.project_id AND followup_task.id=f.task_id
      LEFT JOIN notification_local_receipts receipt ON receipt.project_id=e.scope_id AND receipt.event_id=e.id
      LEFT JOIN notification_receipt_cleanup cleanup ON cleanup.project_id=e.scope_id AND cleanup.event_id=e.id
      WHERE e.scope_id=? AND e.type='personal-agent.trigger-notification'
      ORDER BY e.sequence DESC LIMIT ?`).all(projectId, queryLimit) as Array<{
        eventId: string; triggerId: string; agentId: string; agentName: string; eventType: PersonalAgentEventTriggerType;
        sourceTaskId: string; title: string; taskId: string; createdAt: string; localReceiptState: ProjectInboxPersonalAgentNotification['localReceiptState'];
      }>;
    const patchRows = this.db.prepare(`SELECT p.id AS proposalId,p.task_id AS taskId,t.objective AS title,p.path,p.state,
        (SELECT MAX(a.expires_at) FROM approvals a WHERE a.project_id=p.project_id AND a.patch_proposal_id=p.id
          AND a.scope='workspace.write' AND a.revoked_at IS NULL AND a.expires_at>?) AS grantExpiresAt,
        p.original_sha256 AS originalSha256,p.updated_sha256 AS updatedSha256,p.created_at AS createdAt,p.expires_at AS expiresAt
      FROM patch_proposals p
      JOIN tasks t ON t.id=p.task_id AND t.project_id=p.project_id
      WHERE p.project_id=? AND p.state IN ('pending','approved','applying','rolling-back')
      ORDER BY p.created_at DESC,p.id DESC LIMIT ?`).all(new Date().toISOString(), projectId, queryLimit) as Array<{
        proposalId: string; taskId: string; title: string; path: string; originalSha256: string; updatedSha256: string;
        createdAt: string; expiresAt: string; state: 'pending' | 'approved' | 'applying' | 'rolling-back'; grantExpiresAt: string | null;
      }>;
    const questionRows = this.db.prepare("SELECT q.id,q.task_id AS taskId,t.objective AS title,q.question,q.state,q.revision,q.answer,q.created_at AS createdAt,q.updated_at AS updatedAt,q.answered_at AS answeredAt FROM agent_questions q JOIN tasks t ON t.project_id=q.project_id AND t.id=q.task_id WHERE q.project_id=? ORDER BY q.created_at DESC,q.id DESC LIMIT ?")
      .all(projectId, queryLimit) as Array<{ id: string; taskId: string; title: string; question: string;
        state: TaskQuestionState; revision: number; answer: string | null; createdAt: string; updatedAt: string; answeredAt: string | null }>;
    const items: ProjectInboxItem[] = [
      ...taskRows.map(row => ({ id: `task:${row.taskId}`, kind: 'task-review' as const,
        taskId: row.taskId, title: row.title.slice(0, 300), state: 'verifying' as const,
        reviewMode: this.getTaskReviewMode(projectId, row.taskId),
        createdAt: row.createdAt, updatedAt: row.updatedAt })),
      ...reportRows.map(row => ({ id: `report:${row.taskId}`, kind: 'verified-report' as const,
        taskId: row.taskId, title: row.title.slice(0, 300), state: 'completed' as const, evidence: row.evidence,
        createdAt: row.createdAt, updatedAt: row.updatedAt })),
      ...effectRows.map(row => ({ id: `effect:${row.effectId}`, kind: 'tool-effect-review' as const,
        taskId: row.taskId, title: row.title.slice(0, 300), effectId: row.effectId, toolId: row.toolId,
        state: 'uncertain' as const, disposition: row.disposition, deliveryState: row.deliveryState,
        deliveryAttempts: row.deliveryAttempts, createdAt: row.createdAt, updatedAt: row.updatedAt })),
      ...patchRows.map(row => ({ id: `patch:${row.proposalId}`, kind: 'patch-review' as const,
        taskId: row.taskId, title: row.title.slice(0, 300), proposalId: row.proposalId, path: row.path,
        originalSha256: row.originalSha256, updatedSha256: row.updatedSha256, createdAt: row.createdAt, expiresAt: row.expiresAt, state: row.state, grantExpiresAt: row.grantExpiresAt })),
      ...notificationRows.map(row => ({ id: `notification:${row.eventId}`, eventId: row.eventId,
        kind: 'personal-agent-notification' as const, triggerId: row.triggerId, agentId: row.agentId,
        agentName: row.agentName, eventType: row.eventType, sourceTaskId: row.sourceTaskId,
        title: row.title.slice(0, 300), taskId: row.taskId, createdAt: row.createdAt, localReceiptState: row.localReceiptState })),
      ...questionRows.map(row => ({ id: row.id, kind: 'agent-question' as const, taskId: row.taskId,
        title: row.title.slice(0, 300), question: row.question, state: row.state, revision: row.revision,
        createdAt: row.createdAt, updatedAt: row.updatedAt,
        ...(row.answer !== null ? { answer: row.answer } : {}),
        ...(row.answeredAt !== null ? { answeredAt: row.answeredAt } : {}) }))
    ].sort((left, right) => {
      const leftTime = left.kind === 'patch-review' || left.kind === 'personal-agent-notification' ? left.createdAt : left.updatedAt;
      const rightTime = right.kind === 'patch-review' || right.kind === 'personal-agent-notification' ? right.createdAt : right.updatedAt;
      return rightTime.localeCompare(leftTime) || left.id.localeCompare(right.id);
    });
    return { items: items.slice(0, 100), truncated: items.length > 100 };
  }

  createTask(projectId: string, objective: string, idempotencyKey?: string): Task {
    if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    return this.transaction(() => {
      if (idempotencyKey) {
        const existing = this.db.prepare('SELECT id,project_id AS projectId,objective,state,revision,evidence,created_at AS createdAt,updated_at AS updatedAt FROM tasks WHERE project_id=? AND idempotency_key=?')
          .get(projectId, idempotencyKey) as Task | undefined;
        if (existing) {
          if (existing.objective !== objective) throw new Error('IDEMPOTENCY_CONFLICT');
          return this.getTask(projectId, existing.id)!;
        }
      }
      const now = new Date().toISOString();
      const task: Task = { id: randomUUID(), projectId, objective, state: 'queued', revision: 0, evidence: null, createdAt: now, updatedAt: now };
      this.db.prepare('INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?,?)')
        .run(task.id, projectId, objective, task.state, task.revision, null, idempotencyKey ?? null, now, now);
      this.event(projectId, 'task.created', { id: task.id, state: task.state });
      return task;
    });
  }

  taskFollowUpEligibility(projectId: string, taskId: string): FollowUpEligibility {
    const task = this.getTask(projectId, taskId);
    if (!task) throw new Error('TASK_NOT_FOUND');
    if (this.db.prepare("SELECT 1 FROM events WHERE scope_id=? AND type='task.follow-up-superseded' AND json_extract(payload,'$.parentTaskId')=? LIMIT 1")
      .get(projectId, taskId)) return { eligible: false, reason: 'superseded' };
    if (this.isAgentAssignmentChildTask(projectId, taskId) || this.isAgentSupervisorChildReserved(projectId, taskId) ||
        this.getPersonalAgentForTask(projectId, taskId)) return { eligible: false, reason: 'managed-task' };
    const workspaceReview = task.state === 'verifying' && !!this.getTaskWorkspaceIdentity(projectId, taskId);
    if (!['completed', 'blocked', 'failed', 'cancelled'].includes(task.state) && !workspaceReview) return { eligible: false, reason: 'task-state' };
    if (this.db.prepare("SELECT 1 FROM tool_effects WHERE project_id=? AND task_id=? AND state IN ('pending','uncertain') LIMIT 1")
      .get(projectId, taskId)) return { eligible: false, reason: 'unresolved-effects' };
    if (this.hasUnresolvedWorkspacePatches(projectId, taskId)) return { eligible: false, reason: 'unresolved-patches' };
    return { eligible: true, reason: null };
  }

  createTaskFollowUp(projectId: string, parentId: string, instruction: string, key: string): Task {
    if (!instruction.trim() || instruction.length > 4000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(instruction) ||
        !/^[a-zA-Z0-9._:-]{1,128}$/u.test(key)) throw new Error('INVALID_TASK_FOLLOW_UP');
    return this.transaction(() => {
      const parent = this.getTask(projectId, parentId);
      if (!parent) throw new Error('TASK_NOT_FOUND');
      const prior = this.db.prepare('SELECT id,objective FROM tasks WHERE project_id=? AND idempotency_key=?')
        .get(projectId, key) as { id: string; objective: string } | undefined;
      if (prior) {
        const link = this.db.prepare("SELECT 1 FROM events WHERE scope_id=? AND type='task.follow-up-created' AND json_extract(payload,'$.taskId')=? AND json_extract(payload,'$.parentTaskId')=?")
          .get(projectId, prior.id, parentId);
        if (!link || prior.objective !== instruction.trim()) throw new Error('IDEMPOTENCY_CONFLICT');
        return this.getTask(projectId, prior.id)!;
      }
      const eligibility = this.taskFollowUpEligibility(projectId, parentId);
      if (!eligibility.eligible) {
        throw new Error(eligibility.reason === 'unresolved-effects' ? 'TASK_FOLLOW_UP_UNRESOLVED_EFFECTS' :
          eligibility.reason === 'unresolved-patches' ? 'TASK_FOLLOW_UP_UNRESOLVED_PATCHES' : 'TASK_FOLLOW_UP_UNAVAILABLE');
      }
      const workspaceReview = parent.state === 'verifying';
      const id = randomUUID(), now = new Date().toISOString();
      this.db.prepare('INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?,?)').run(id, projectId, instruction.trim(), 'queued', 0, null, key, now, now);
      this.event(projectId, 'task.created', { id, state: 'queued' });
      if (workspaceReview) {
        // The original stays visible as blocked, with its evidence retained for
        // the follow-up. Do not leave a second actionable verification request.
        this.transitionTaskInTransaction(projectId, parentId, parent.revision, 'blocked',
          `Superseded by follow-up ${id}. Previous verification evidence:\n${parent.evidence ?? '(none)'}`);
        this.event(projectId, 'task.follow-up-superseded', { parentTaskId: parentId, taskId: id, parentRevision: parent.revision });
      }
      const inherited = this.getTaskWorkspaceRequirement(projectId, parentId);
      if (inherited) this.db.prepare(`INSERT INTO task_workspace_requirements
        (task_id,project_id,workspace_path,device_id,inode_id,parent_task_id) VALUES(?,?,?,?,?,?)`)
        .run(id, projectId, inherited.path, inherited.device, inherited.inode, parentId);
      this.event(projectId, 'task.follow-up-created', { taskId: id, parentTaskId: parentId, parentRevision: workspaceReview ? parent.revision + 1 : parent.revision });
      return this.getTask(projectId, id)!;
    });
  }

  taskFollowUpContext(projectId: string, taskId: string): { parentTaskId: string; objective: string; state: TaskState; evidence: string | null } | undefined {
    const row = this.db.prepare("SELECT payload FROM events WHERE scope_id=? AND type='task.follow-up-created' AND json_extract(payload,'$.taskId')=? ORDER BY sequence DESC LIMIT 1")
      .get(projectId, taskId) as { payload: string } | undefined;
    if (!row) return undefined;
    const { parentTaskId, parentRevision } = JSON.parse(row.payload) as { parentTaskId: string; parentRevision: number };
    const parent = this.getTask(projectId, parentTaskId);
    if (!parent || parent.revision !== parentRevision) return undefined;
    return { parentTaskId, objective: parent.objective.slice(0, 4000), state: parent.state, evidence: parent.evidence?.slice(0, 4000) ?? null };
  }

  canCreateAgentAssignment(projectId: string, parentTaskId: string): boolean {
    const parent = this.getTask(projectId, parentTaskId);
    if (!parent || ['completed', 'cancelled'].includes(parent.state)) return false;
    if (this.db.prepare('SELECT 1 FROM agent_assignments WHERE project_id=? AND child_task_id=?')
      .get(projectId, parentTaskId)) return false;
    const count = Number((this.db.prepare('SELECT COUNT(*) AS count FROM agent_assignments WHERE project_id=? AND parent_task_id=?')
      .get(projectId, parentTaskId) as { count: number }).count);
    return count < MAX_AGENT_ASSIGNMENTS_PER_TASK;
  }

  createAgentAssignment(projectId: string, parentTaskId: string, input: AgentAssignmentCreate, idempotencyKey: string): AgentAssignment {
    if (!Value.Check(agentAssignmentCreateSchema, input) || typeof idempotencyKey !== 'string' ||
        !/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey)) throw new Error('INVALID_AGENT_ASSIGNMENT');
    if (input.objective.length > MAX_TASK_OBJECTIVE_LENGTH) throw new Error('TASK_OBJECTIVE_TOO_LONG');
    // Store an effective budget so partial input can never loosen the runner's defaults.
    const budget: AgentAssignmentBudget = { ...DEFAULT_AGENT_ASSIGNMENT_BUDGET, ...input.budget };
    const budgetJson = JSON.stringify(budget);
    return this.transaction(() => {
      const parent = this.getTask(projectId, parentTaskId);
      if (!parent) throw new Error('TASK_NOT_FOUND');
      const existing = this.db.prepare(`SELECT id FROM agent_assignments
        WHERE project_id=? AND parent_task_id=? AND idempotency_key=?`).get(projectId, parentTaskId, idempotencyKey) as { id: string } | undefined;
      if (existing) {
        const assignment = this.getAgentAssignment(projectId, parentTaskId, existing.id)!;
        if (assignment.specialist !== input.specialist || assignment.objective !== input.objective ||
            assignment.acceptance !== input.acceptance || assignment.budget.maxModelCalls !== budget.maxModelCalls ||
            assignment.budget.maxToolCalls !== budget.maxToolCalls || assignment.budget.timeoutMs !== budget.timeoutMs) {
          throw new Error('IDEMPOTENCY_CONFLICT');
        }
        return assignment;
      }
      if (['completed', 'cancelled'].includes(parent.state)) throw new Error('AGENT_ASSIGNMENT_PARENT_TERMINAL');
      if (this.db.prepare('SELECT 1 FROM agent_assignments WHERE project_id=? AND child_task_id=?')
        .get(projectId, parentTaskId)) throw new Error('AGENT_ASSIGNMENT_DEPTH_LIMIT');
      const count = Number((this.db.prepare('SELECT COUNT(*) AS count FROM agent_assignments WHERE project_id=? AND parent_task_id=?')
        .get(projectId, parentTaskId) as { count: number }).count);
      if (count >= MAX_AGENT_ASSIGNMENTS_PER_TASK) throw new Error('AGENT_ASSIGNMENT_LIMIT');

      const assignmentId = randomUUID();
      const childTaskId = randomUUID();
      const now = new Date().toISOString();
      const childTask: Task = { id: childTaskId, projectId, objective: input.objective, state: 'queued', revision: 0,
        evidence: null, createdAt: now, updatedAt: now };
      this.db.prepare('INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?,?)')
        .run(childTask.id, projectId, childTask.objective, childTask.state, childTask.revision, null,
          `assignment-${assignmentId}`, now, now);
      const childPlan = validateTaskPlan({ steps: [{ id: 'assignment', objective: input.objective, acceptance: input.acceptance,
        specialist: input.specialist, dependsOn: [], budget }] });
      this.db.prepare('INSERT INTO task_plan_revisions(task_id,revision,steps_json,created_at) VALUES(?,1,?,?)')
        .run(childTaskId, JSON.stringify(childPlan), now);
      this.db.prepare(`INSERT INTO agent_assignments(id,project_id,parent_task_id,child_task_id,specialist,objective,acceptance,
        budget_json,idempotency_key,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)`)
        .run(assignmentId, projectId, parentTaskId, childTaskId, input.specialist, input.objective, input.acceptance,
          budgetJson, idempotencyKey, now);
      this.db.prepare('INSERT INTO agent_assignment_attempt_counters(assignment_id,attempt_count) VALUES(?,0)')
        .run(assignmentId);
      this.event(projectId, 'task.created', { id: childTaskId, state: 'queued' });
      this.event(projectId, 'agent.assignment-created', { id: assignmentId, parentTaskId, childTaskId, specialist: input.specialist });
      return this.getAgentAssignment(projectId, parentTaskId, assignmentId)!;
    });
  }

  getAgentAssignment(projectId: string, parentTaskId: string, assignmentId: string): AgentAssignment | undefined {
    const row = this.db.prepare(`SELECT id,project_id AS projectId,parent_task_id AS parentTaskId,child_task_id AS childTaskId,
      specialist,objective,acceptance,budget_json AS budgetJson,created_at AS createdAt FROM agent_assignments
      WHERE project_id=? AND parent_task_id=? AND id=?`).get(projectId, parentTaskId, assignmentId) as
      Omit<AgentAssignment, 'budget' | 'childTask'> & { budgetJson: string } | undefined;
    if (!row) return undefined;
    const { budgetJson, ...assignment } = row;
    const childTask = this.getTask(projectId, assignment.childTaskId);
    if (!childTask) return undefined;
    const workspaceClaims = this.getTaskWorkspaceCompletionClaims(projectId, assignment.childTaskId);
    const results = this.listAgentAssignmentResults(projectId, assignmentId);
    const attemptCount = this.db.prepare('SELECT attempt_count AS attemptCount FROM agent_assignment_attempt_counters WHERE assignment_id=?')
      .get(assignmentId) as { attemptCount: number } | undefined;
    if (!attemptCount) throw new Error('AGENT_ASSIGNMENT_ATTEMPT_COUNTER_CORRUPT');
    return { ...assignment, budget: JSON.parse(budgetJson) as AgentAssignmentBudget, childTask,
      workspaceBound: this.getTaskWorkspaceIdentity(projectId, assignment.childTaskId) !== undefined,
      workspaceClaims,
      results, attemptsRemaining: Math.max(0, MAX_AGENT_ASSIGNMENT_ATTEMPTS - attemptCount.attemptCount) };
  }

  listAgentAssignments(projectId: string, parentTaskId: string): AgentAssignment[] {
    if (!this.getTask(projectId, parentTaskId)) throw new Error('TASK_NOT_FOUND');
    const rows = this.db.prepare(`SELECT id FROM agent_assignments WHERE project_id=? AND parent_task_id=?
      ORDER BY created_at,id LIMIT ?`).all(projectId, parentTaskId, MAX_AGENT_ASSIGNMENTS_PER_TASK) as Array<{ id: string }>;
    return rows.flatMap(row => {
      const assignment = this.getAgentAssignment(projectId, parentTaskId, row.id);
      return assignment ? [assignment] : [];
    });
  }

  isAgentAssignmentChildTask(projectId: string, taskId: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM agent_assignments WHERE project_id=? AND child_task_id=?').get(projectId, taskId);
  }

  retryRejectedAgentAssignment(projectId: string, parentTaskId: string, assignmentId: string): AgentAssignment {
    return this.transaction(() => {
      const assignment = this.getAgentAssignment(projectId, parentTaskId, assignmentId);
      if (!assignment) throw new Error('AGENT_ASSIGNMENT_NOT_FOUND');
      const parent = this.getTask(projectId, parentTaskId);
      if (!parent) throw new Error('TASK_NOT_FOUND');
      if (parent.state === 'completed' || parent.state === 'cancelled') throw new Error('AGENT_ASSIGNMENT_PARENT_TERMINAL');
      const task = this.getTask(projectId, assignment.childTaskId);
      if (!task) throw new Error('TASK_NOT_FOUND');
      const latest = assignment.results.at(-1);
      if (task.state !== 'blocked' || task.evidence?.startsWith('Independent verification failed:') !== true || !latest) {
        throw new Error('AGENT_ASSIGNMENT_NOT_RETRYABLE');
      }
      const attemptCounter = this.db.prepare('SELECT attempt_count AS attemptCount FROM agent_assignment_attempt_counters WHERE assignment_id=?')
        .get(assignment.id) as { attemptCount: number } | undefined;
      if (!attemptCounter) throw new Error('AGENT_ASSIGNMENT_ATTEMPT_COUNTER_CORRUPT');
      if (attemptCounter.attemptCount >= MAX_AGENT_ASSIGNMENT_ATTEMPTS) throw new Error('AGENT_RESULT_LIMIT');
      const plan = this.getTaskPlan(projectId, assignment.childTaskId);
      if (!plan || plan.steps.length !== 1 || plan.steps[0]?.specialist !== assignment.specialist) {
        throw new Error('AGENT_ASSIGNMENT_PLAN_INVALID');
      }
      const revision = plan.revision + 1;
      const now = new Date().toISOString();
      this.db.prepare('INSERT INTO task_plan_revisions(task_id,revision,steps_json,created_at) VALUES(?,?,?,?)')
        .run(task.id, revision, JSON.stringify(validateTaskPlan({ steps: plan.steps })), now);
      const workspaceReset = this.db.prepare(`UPDATE task_workspace_bindings SET completion_evidence=NULL,completion_claims_json='[]'
        WHERE project_id=? AND task_id=?`).run(projectId, task.id);
      if (Number(workspaceReset.changes) > 1) throw new Error('TASK_WORKSPACE_BINDING_CORRUPT');
      const recovering = this.transitionTaskInTransaction(projectId, task.id, task.revision, 'recovering', null);
      this.transitionTaskInTransaction(projectId, task.id, recovering.revision, 'queued', null);
      this.event(projectId, 'agent.assignment-retried', { assignmentId, childTaskId: task.id, planRevision: revision,
        previousAttempt: latest.attempt });
      return this.getAgentAssignment(projectId, parentTaskId, assignmentId)!;
    });
  }

  getAgentAssignmentByIdempotencyKey(projectId: string, parentTaskId: string, idempotencyKey: string): AgentAssignment | undefined {
    const row = this.db.prepare(`SELECT id FROM agent_assignments
      WHERE project_id=? AND parent_task_id=? AND idempotency_key=?`).get(projectId, parentTaskId, idempotencyKey) as { id: string } | undefined;
    return row ? this.getAgentAssignment(projectId, parentTaskId, row.id) : undefined;
  }

  private listAgentAssignmentResults(projectId: string, assignmentId: string): AgentAssignmentResult[] {
    const rows = this.db.prepare(`SELECT id,attempt,evidence,review_state AS claimState,claims_json AS claimsJson,
      created_at AS reportedAt,updated_at AS updatedAt FROM agent_assignment_results
      WHERE project_id=? AND assignment_id=? ORDER BY attempt LIMIT ?`).all(projectId, assignmentId, MAX_AGENT_ASSIGNMENT_ATTEMPTS) as
      Array<{ id: string; attempt: number; evidence: string; claimState: AgentAssignmentResult['claimState']; claimsJson: string; reportedAt: string; updatedAt: string }>;
    return rows.map(row => {
      let rawClaims: unknown;
      try { rawClaims = JSON.parse(row.claimsJson); } catch { throw new Error('AGENT_RESULT_CORRUPT'); }
      if (!Array.isArray(rawClaims) || rawClaims.length > 8 || rawClaims.some(claim => !Value.Check(agentAssignmentClaimSchema, claim))) {
        throw new Error('AGENT_RESULT_CORRUPT');
      }
      if (row.claimState !== 'reported') throw new Error('AGENT_RESULT_CORRUPT');
      return { id: row.id, attempt: row.attempt, evidence: row.evidence, claimState: row.claimState, claims: rawClaims as AgentAssignmentClaim[],
        reportedAt: row.reportedAt, updatedAt: row.updatedAt };
    });
  }

  recordAgentAssignmentResult(projectId: string, childTaskId: string, reportKey: string, report: TaskCompletionReport): AgentAssignmentResult | undefined {
    if (!Value.Check(taskCompletionReportSchema, report) || typeof reportKey !== 'string' ||
        reportKey.length < 1 || reportKey.length > 256 || !/^[A-Za-z0-9._:-]+$/.test(reportKey)) {
      throw new Error('INVALID_AGENT_RESULT');
    }
    const claims = (report.claims ?? []).map(claim => ({ key: claim.key, value: claim.value, support: claim.support }));
    const claimKeys = new Set<string>();
    for (const claim of claims) {
      if (claimKeys.has(claim.key)) throw new Error('DUPLICATE_AGENT_CLAIM_KEY');
      claimKeys.add(claim.key);
    }
    const claimsJson = JSON.stringify(claims);
    if (claimsJson.length > 16_000) throw new Error('AGENT_RESULT_TOO_LARGE');
    return this.transaction(() => {
      const assignment = this.db.prepare(`SELECT id FROM agent_assignments WHERE project_id=? AND child_task_id=?`)
        .get(projectId, childTaskId) as { id: string } | undefined;
      if (!assignment) return undefined;
      const existing = this.db.prepare(`SELECT id,attempt,evidence,review_state AS claimState,claims_json AS claimsJson,
        created_at AS reportedAt,updated_at AS updatedAt FROM agent_assignment_results
        WHERE project_id=? AND assignment_id=? AND report_key=?`).get(projectId, assignment.id, reportKey) as
        { id: string; attempt: number; evidence: string; claimState: AgentAssignmentResult['claimState']; claimsJson: string; reportedAt: string; updatedAt: string } | undefined;
      if (existing) {
        if (existing.claimsJson !== claimsJson || existing.evidence !== report.evidence) throw new Error('AGENT_RESULT_IDEMPOTENCY_CONFLICT');
        const parsed = JSON.parse(existing.claimsJson) as unknown;
        if (!Array.isArray(parsed) || parsed.some(claim => !Value.Check(agentAssignmentClaimSchema, claim))) throw new Error('AGENT_RESULT_CORRUPT');
        if (existing.claimState !== 'reported') throw new Error('AGENT_RESULT_CORRUPT');
        return { id: existing.id, attempt: existing.attempt, evidence: existing.evidence, claimState: existing.claimState, claims: parsed as AgentAssignmentClaim[],
          reportedAt: existing.reportedAt, updatedAt: existing.updatedAt };
      }
      const childTask = this.getTask(projectId, childTaskId);
      if (!childTask) throw new Error('TASK_NOT_FOUND');
      if (childTask.state !== 'running') throw new Error('AGENT_RESULT_TASK_NOT_RUNNING');
      const priorResults = Number((this.db.prepare(`SELECT COUNT(*) AS count FROM agent_assignment_results WHERE assignment_id=?`)
        .get(assignment.id) as { count: number }).count);
      const attemptCounter = this.db.prepare('SELECT attempt_count AS attemptCount FROM agent_assignment_attempt_counters WHERE assignment_id=?')
        .get(assignment.id) as { attemptCount: number } | undefined;
      if (!attemptCounter) throw new Error('AGENT_ASSIGNMENT_ATTEMPT_COUNTER_CORRUPT');
      const attempt = Math.max(priorResults + 1, attemptCounter.attemptCount);
      if (attempt > MAX_AGENT_ASSIGNMENT_ATTEMPTS) throw new Error('AGENT_RESULT_LIMIT');
      const now = new Date().toISOString();
      const id = randomUUID();
      this.db.prepare(`INSERT INTO agent_assignment_results(id,assignment_id,project_id,child_task_id,attempt,report_key,claims_json,review_state,created_at,updated_at,evidence)
        VALUES(?,?,?,?,?,?,?,'reported',?,?,?)`).run(id, assignment.id, projectId, childTaskId, attempt, reportKey, claimsJson, now, now, report.evidence);
      this.db.prepare('UPDATE agent_assignment_attempt_counters SET attempt_count=MAX(attempt_count,?) WHERE assignment_id=?')
        .run(attempt, assignment.id);
      this.event(projectId, 'agent.assignment-result-reported', { assignmentId: assignment.id, childTaskId, resultId: id,
        attempt, claimKeys: [...claimKeys].sort() });
      return { id, attempt, evidence: report.evidence, claimState: 'reported', claims, reportedAt: now, updatedAt: now };
    });
  }

  listAgentAssignmentConflicts(projectId: string, parentTaskId: string): AgentAssignmentConflict[] {
    return this.agentAssignmentConflictsForAssignments(projectId, parentTaskId, this.listAgentAssignments(projectId, parentTaskId));
  }

  private agentAssignmentConflictsForAssignments(projectId: string, parentTaskId: string,
    assignments: ReturnType<Store['listAgentAssignments']>): AgentAssignmentConflict[] {
    const conflicts = detectAgentAssignmentConflicts(assignments);
    const review = this.db.prepare(`SELECT decision,selected_result_id AS selectedResultId,note,created_at AS reviewedAt
      FROM agent_assignment_conflict_reviews WHERE project_id=? AND parent_task_id=? AND claim_key=? AND observation_fingerprint=?
      ORDER BY rowid DESC LIMIT 1`);
    return conflicts.map(conflict => {
      const row = review.get(projectId, parentTaskId, conflict.key, conflict.fingerprint) as
        { decision: 'select' | 'keep-unresolved'; selectedResultId: string | null; note: string; reviewedAt: string } | undefined;
      if (!row) return conflict;
      if ((row.decision === 'select' && (!row.selectedResultId || !conflict.observations.some(item => item.resultId === row.selectedResultId))) ||
          (row.decision === 'keep-unresolved' && row.selectedResultId !== null)) throw new Error('AGENT_CONFLICT_REVIEW_CORRUPT');
      const disposition = { decision: row.decision, selectedResultId: row.selectedResultId, note: row.note, reviewedAt: row.reviewedAt };
      return { ...conflict, status: row.decision === 'select' ? 'human-selected' as const : 'unresolved' as const, disposition };
    });
  }

  reviewAgentAssignmentConflict(projectId: string, parentTaskId: string, claimKey: string, idempotencyKey: string,
    review: AgentAssignmentConflictReview): AgentAssignmentConflict {
    if (!Value.Check(agentAssignmentConflictReviewSchema, review) || !/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey)) {
      throw new Error('INVALID_AGENT_CONFLICT_REVIEW');
    }
    return this.transaction(() => {
      if (!this.getTask(projectId, parentTaskId)) throw new Error('TASK_NOT_FOUND');
      const current = detectAgentAssignmentConflicts(this.listAgentAssignments(projectId, parentTaskId))
        .find(conflict => conflict.key === claimKey);
      if (!current) throw new Error('AGENT_CONFLICT_NOT_FOUND');
      if (current.fingerprint !== review.fingerprint) throw new Error('AGENT_CONFLICT_CHANGED');
      const selectedResultId = review.decision === 'select' ? review.selectedResultId : null;
      if (review.decision === 'select' && !current.observations.some(item => item.resultId === selectedResultId)) {
        throw new Error('AGENT_CONFLICT_SELECTION_INVALID');
      }
      const existing = this.db.prepare(`SELECT id,observation_fingerprint AS fingerprint,decision,
        selected_result_id AS selectedResultId,note FROM agent_assignment_conflict_reviews
        WHERE project_id=? AND parent_task_id=? AND claim_key=? AND observation_fingerprint=? AND idempotency_key=?`)
        .get(projectId, parentTaskId, claimKey, review.fingerprint, idempotencyKey) as
        { id: string; fingerprint: string; decision: 'select' | 'keep-unresolved'; selectedResultId: string | null; note: string } | undefined;
      if (existing) {
        if (existing.fingerprint !== review.fingerprint || existing.decision !== review.decision ||
            existing.selectedResultId !== selectedResultId || existing.note !== review.note) {
          throw new Error('AGENT_CONFLICT_REVIEW_IDEMPOTENCY_CONFLICT');
        }
        return this.listAgentAssignmentConflicts(projectId, parentTaskId).find(conflict => conflict.key === claimKey)!;
      }
      const now = new Date().toISOString();
      this.db.prepare(`INSERT INTO agent_assignment_conflict_reviews(id,project_id,parent_task_id,claim_key,observation_fingerprint,
        decision,selected_result_id,note,idempotency_key,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)`)
        .run(randomUUID(), projectId, parentTaskId, claimKey, review.fingerprint, review.decision, selectedResultId, review.note, idempotencyKey, now);
      this.event(projectId, 'agent.assignment-conflict-reviewed', { parentTaskId, claimKey,
        fingerprint: review.fingerprint, decision: review.decision, selectedResultId });
      return this.listAgentAssignmentConflicts(projectId, parentTaskId).find(conflict => conflict.key === claimKey)!;
    });
  }

  refreshAgentSupervisorRunsForParent(projectId: string, parentTaskId: string): number {
    const rows = this.db.prepare(`SELECT id FROM agent_supervisor_runs WHERE project_id=? AND parent_task_id=?
      AND state IN ('needs-review','running','cancelling')`).all(projectId, parentTaskId) as Array<{ id: string }>;
    for (const run of rows) this.finalizeAgentSupervisorRun(projectId, parentTaskId, run.id);
    return rows.length;
  }

  createAgentSupervisorRun(projectId: string, parentTaskId: string, idempotencyKey: string,
    concurrencyLimit = MAX_AGENT_SUPERVISOR_CONCURRENCY): { run: AgentSupervisorRun; created: boolean } {
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey) || !Number.isInteger(concurrencyLimit) ||
        concurrencyLimit < 1 || concurrencyLimit > MAX_AGENT_SUPERVISOR_CONCURRENCY) throw new Error('INVALID_AGENT_SUPERVISOR_RUN');
    return this.transaction(() => this.createAgentSupervisorRunInTransaction(projectId, parentTaskId, idempotencyKey, concurrencyLimit));
  }

  private createAgentSupervisorRunInTransaction(projectId: string, parentTaskId: string, idempotencyKey: string,
    concurrencyLimit: number, selectedAssignmentIds?: readonly string[]): { run: AgentSupervisorRun; created: boolean } {
      if (selectedAssignmentIds && (!selectedAssignmentIds.length || selectedAssignmentIds.length > MAX_AGENT_SUPERVISOR_CHILDREN ||
          new Set(selectedAssignmentIds).size !== selectedAssignmentIds.length ||
          selectedAssignmentIds.some(id => typeof id !== 'string' || !id.length || id.length > 64))) {
        throw new Error('INVALID_AGENT_SUPERVISOR_RUN');
      }
      const parent = this.getTask(projectId, parentTaskId);
      if (!parent) throw new Error('TASK_NOT_FOUND');
      if (parent.state === 'paused') throw new Error('AGENT_SUPERVISOR_PARENT_PAUSED');
      if (this.isAgentAssignmentChildTask(projectId, parentTaskId)) throw new Error('AGENT_SUPERVISOR_DEPTH_LIMIT');
      const existing = this.db.prepare(`SELECT id FROM agent_supervisor_runs
        WHERE project_id=? AND parent_task_id=? AND idempotency_key=?`).get(projectId, parentTaskId, idempotencyKey) as { id: string } | undefined;
      if (existing) return { run: this.getAgentSupervisorRun(projectId, parentTaskId, existing.id)!, created: false };
      if (parent.state === 'completed' || parent.state === 'cancelled') throw new Error('AGENT_SUPERVISOR_PARENT_TERMINAL');
      if (this.db.prepare(`SELECT 1 FROM agent_supervisor_runs WHERE project_id=? AND parent_task_id=?
        AND state IN ('queued','running','cancelling') LIMIT 1`).get(projectId, parentTaskId)) throw new Error('AGENT_SUPERVISOR_RUN_ACTIVE');
      const selectionClause = selectedAssignmentIds ? `AND a.id IN (${selectedAssignmentIds.map(() => '?').join(',')})` : '';
      const assignments = this.db.prepare(`SELECT a.id,a.child_task_id AS childTaskId,COALESCE((
          SELECT MAX(revision) FROM task_plan_revisions p WHERE p.task_id=a.child_task_id
        ),1) AS planRevision FROM agent_assignments a
        JOIN tasks child ON child.id=a.child_task_id AND child.project_id=a.project_id
        WHERE a.project_id=? AND a.parent_task_id=? AND child.state='queued' ${selectionClause}
          AND NOT EXISTS (SELECT 1 FROM task_workspace_bindings b WHERE b.project_id=a.project_id AND b.task_id=a.child_task_id)
          AND NOT EXISTS (SELECT 1 FROM tool_effects e WHERE e.project_id=a.project_id AND e.task_id=a.child_task_id
            AND e.state IN ('pending','uncertain'))
        ORDER BY a.created_at,a.id LIMIT ?`).all(projectId, parentTaskId, ...(selectedAssignmentIds ?? []), MAX_AGENT_SUPERVISOR_CHILDREN) as
        Array<{ id: string; childTaskId: string; planRevision: number }>;
      if (!assignments.length || (selectedAssignmentIds && assignments.length !== selectedAssignmentIds.length)) {
        throw new Error('NO_SAFE_QUEUED_AGENT_ASSIGNMENTS');
      }
      const now = new Date().toISOString();
      const runId = randomUUID();
      const deadlineAt = new Date(Date.now() + MAX_AGENT_SUPERVISOR_DURATION_MS).toISOString();
      this.db.prepare(`INSERT INTO agent_supervisor_runs(id,project_id,parent_task_id,idempotency_key,state,concurrency_limit,
        owner_id,lease_expires_at,started_at,deadline_at,created_at,updated_at) VALUES(?,?,?,?,'queued',?,NULL,NULL,NULL,?,?,?)`)
        .run(runId, projectId, parentTaskId, idempotencyKey, concurrencyLimit, deadlineAt, now, now);
      const insertChild = this.db.prepare(`INSERT INTO agent_supervisor_run_children(run_id,project_id,parent_task_id,
        assignment_id,child_task_id,ordinal,plan_revision,dispatch_state,updated_at) VALUES(?,?,?,?,?,?,?,'queued',?)`);
      assignments.forEach((assignment, ordinal) => insertChild.run(runId, projectId, parentTaskId,
        assignment.id, assignment.childTaskId, ordinal, assignment.planRevision, now));
      this.event(projectId, 'agent.supervisor-run-queued', { runId, parentTaskId,
        assignmentIds: assignments.map(item => item.id), concurrencyLimit });
      return { run: this.getAgentSupervisorRun(projectId, parentTaskId, runId)!, created: true };
  }

  getAgentSupervisorRun(projectId: string, parentTaskId: string, runId: string): AgentSupervisorRun | undefined {
    const row = this.db.prepare(`SELECT id,project_id AS projectId,parent_task_id AS parentTaskId,state,
      concurrency_limit AS concurrencyLimit,created_at AS createdAt,updated_at AS updatedAt,started_at AS startedAt,
      deadline_at AS deadlineAt
      FROM agent_supervisor_runs WHERE id=? AND project_id=? AND parent_task_id=?`).get(runId, projectId, parentTaskId) as
      Omit<AgentSupervisorRun, 'children'> | undefined;
    if (!row) return undefined;
    const children = this.db.prepare(`SELECT c.assignment_id AS assignmentId,c.child_task_id AS childTaskId,
      c.plan_revision AS planRevision,a.specialist,CASE WHEN EXISTS (
        SELECT 1 FROM agent_supervisor_child_retries r WHERE r.project_id=c.project_id AND r.prior_run_id=c.run_id
      ) THEN COALESCE(s.task_state,t.state) ELSE t.state END AS taskState,c.ordinal FROM agent_supervisor_run_children c
      JOIN agent_assignments a ON a.id=c.assignment_id AND a.project_id=c.project_id AND a.child_task_id=c.child_task_id
      JOIN tasks t ON t.id=c.child_task_id AND t.project_id=c.project_id
      LEFT JOIN agent_supervisor_run_child_snapshots s ON s.run_id=c.run_id AND s.assignment_id=c.assignment_id
      WHERE c.run_id=? AND c.project_id=? AND c.parent_task_id=? ORDER BY c.ordinal`).all(runId, projectId, parentTaskId) as
      AgentSupervisorRunChild[];
    if (!children.length || children.some(child => typeof child.taskState !== 'string')) throw new Error('AGENT_SUPERVISOR_RUN_CORRUPT');
    return { ...row, children };
  }

  getAgentSupervisorRunByIdempotencyKey(projectId: string, parentTaskId: string, idempotencyKey: string): AgentSupervisorRun | undefined {
    const row = this.db.prepare(`SELECT id FROM agent_supervisor_runs
      WHERE project_id=? AND parent_task_id=? AND idempotency_key=?`).get(projectId, parentTaskId, idempotencyKey) as
      { id: string } | undefined;
    return row ? this.getAgentSupervisorRun(projectId, parentTaskId, row.id) : undefined;
  }

  getAgentSupervisorChildRetryByIdempotencyKey(projectId: string, parentTaskId: string, idempotencyKey: string) {
    return this.db.prepare(`SELECT prior_run_id AS priorRunId,assignment_id AS assignmentId,new_run_id AS newRunId
      FROM agent_supervisor_child_retries WHERE project_id=? AND parent_task_id=? AND idempotency_key=?`)
      .get(projectId, parentTaskId, idempotencyKey) as { priorRunId: string; assignmentId: string; newRunId: string } | undefined;
  }

  createAgentSupervisorChildRetryRun(projectId: string, parentTaskId: string, priorRunId: string,
    assignmentId: string, idempotencyKey: string): { run: AgentSupervisorRun; created: boolean } {
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey)) throw new Error('INVALID_AGENT_SUPERVISOR_RUN');
    return this.transaction(() => {
      const keyReplay = this.getAgentSupervisorChildRetryByIdempotencyKey(projectId, parentTaskId, idempotencyKey);
      if (keyReplay) {
        if (keyReplay.priorRunId !== priorRunId || keyReplay.assignmentId !== assignmentId) throw new Error('IDEMPOTENCY_CONFLICT');
        const run = this.getAgentSupervisorRun(projectId, parentTaskId, keyReplay.newRunId);
        if (!run) throw new Error('AGENT_SUPERVISOR_RUN_CORRUPT');
        return { run, created: false };
      }
      const alreadyRetried = this.db.prepare(`SELECT 1 FROM agent_supervisor_child_retries
        WHERE project_id=? AND parent_task_id=? AND prior_run_id=? AND assignment_id=?`)
        .get(projectId, parentTaskId, priorRunId, assignmentId);
      if (alreadyRetried) throw new Error('AGENT_SUPERVISOR_CHILD_ALREADY_RETRIED');

      const parent = this.getTask(projectId, parentTaskId);
      if (!parent) throw new Error('TASK_NOT_FOUND');
      if (parent.state === 'completed' || parent.state === 'cancelled') throw new Error('AGENT_SUPERVISOR_PARENT_TERMINAL');
      if (this.isAgentAssignmentChildTask(projectId, parentTaskId)) throw new Error('AGENT_SUPERVISOR_DEPTH_LIMIT');
      const priorRun = this.getAgentSupervisorRun(projectId, parentTaskId, priorRunId);
      if (!priorRun) throw new Error('AGENT_SUPERVISOR_RUN_NOT_FOUND');
      if (priorRun.state !== 'needs-review') throw new Error('AGENT_SUPERVISOR_CHILD_RETRY_NOT_AVAILABLE');
      if (this.db.prepare(`SELECT 1 FROM agent_supervisor_runs WHERE project_id=? AND parent_task_id=?
        AND state IN ('queued','running','cancelling') LIMIT 1`).get(projectId, parentTaskId)) {
        throw new Error('AGENT_SUPERVISOR_RUN_ACTIVE');
      }
      const priorChild = this.db.prepare(`SELECT child_task_id AS childTaskId,plan_revision AS planRevision,dispatch_state AS dispatchState
        FROM agent_supervisor_run_children WHERE run_id=? AND project_id=? AND parent_task_id=? AND assignment_id=?`)
        .get(priorRunId, projectId, parentTaskId, assignmentId) as
        { childTaskId: string; planRevision: number; dispatchState: string } | undefined;
      if (!priorChild || priorChild.dispatchState !== 'finished') throw new Error('AGENT_SUPERVISOR_CHILD_RETRY_NOT_AVAILABLE');
      const assignment = this.getAgentAssignment(projectId, parentTaskId, assignmentId);
      if (!assignment || assignment.childTaskId !== priorChild.childTaskId) throw new Error('AGENT_ASSIGNMENT_NOT_FOUND');
      const task = this.getTask(projectId, assignment.childTaskId);
      if (!task || (task.state !== 'failed' && task.state !== 'blocked')) throw new Error('AGENT_SUPERVISOR_CHILD_RETRY_NOT_AVAILABLE');
      const now = new Date().toISOString();
      if (this.db.prepare('SELECT 1 FROM task_run_leases WHERE project_id=? AND task_id=? AND expires_at>? LIMIT 1')
        .get(projectId, task.id, now)) throw new Error('AGENT_SUPERVISOR_CHILD_RETRY_UNSAFE');
      if (this.db.prepare(`SELECT 1 FROM tool_effects WHERE project_id=? AND task_id=?
        AND state IN ('pending','uncertain') LIMIT 1`).get(projectId, task.id)) throw new Error('AGENT_SUPERVISOR_CHILD_RETRY_UNSAFE');
      if (this.db.prepare('SELECT 1 FROM task_workspace_bindings WHERE project_id=? AND task_id=? LIMIT 1').get(projectId, task.id)) {
        throw new Error('AGENT_SUPERVISOR_CHILD_RETRY_UNSAFE');
      }
      const plan = this.getTaskPlan(projectId, task.id);
      if (!plan || plan.steps.length !== 1 || plan.steps[0]?.specialist !== assignment.specialist) {
        throw new Error('AGENT_ASSIGNMENT_PLAN_INVALID');
      }
      if (plan.revision !== priorChild.planRevision) throw new Error('AGENT_SUPERVISOR_CHILD_PLAN_STALE');
      const attemptCount = MAX_AGENT_ASSIGNMENT_ATTEMPTS - assignment.attemptsRemaining;
      if (attemptCount >= MAX_AGENT_ASSIGNMENT_ATTEMPTS) {
        throw new Error('AGENT_SUPERVISOR_CHILD_RETRY_LIMIT');
      }

      const planRevision = plan.revision + 1;
      this.db.prepare(`INSERT OR IGNORE INTO agent_supervisor_run_child_snapshots(run_id,assignment_id,task_state,snapshot_at)
        SELECT c.run_id,c.assignment_id,t.state,? FROM agent_supervisor_run_children c
        JOIN tasks t ON t.id=c.child_task_id AND t.project_id=c.project_id
        WHERE c.run_id=? AND c.project_id=? AND c.parent_task_id=?`).run(now, priorRunId, projectId, parentTaskId);
      this.db.prepare('INSERT INTO task_plan_revisions(task_id,revision,steps_json,created_at) VALUES(?,?,?,?)')
        .run(task.id, planRevision, JSON.stringify(validateTaskPlan({ steps: plan.steps })), now);
      const workspaceReset = this.db.prepare(`UPDATE task_workspace_bindings SET completion_evidence=NULL,completion_claims_json='[]'
        WHERE project_id=? AND task_id=?`).run(projectId, task.id);
      if (Number(workspaceReset.changes) > 1) throw new Error('TASK_WORKSPACE_BINDING_CORRUPT');
      const recovering = this.transitionTaskInTransaction(projectId, task.id, task.revision, 'recovering', null);
      this.transitionTaskInTransaction(projectId, task.id, recovering.revision, 'queued', null);
      const runIdempotencyKey = `child-retry:${createHash('sha256').update(idempotencyKey).digest('hex')}`;
      const created = this.createAgentSupervisorRunInTransaction(projectId, parentTaskId, runIdempotencyKey, 1, [assignment.id]);
      if (!created.created || created.run.children.length !== 1 || created.run.children[0]?.assignmentId !== assignment.id) {
        throw new Error('AGENT_SUPERVISOR_RUN_CORRUPT');
      }
      this.db.prepare(`INSERT INTO agent_supervisor_child_retries(id,project_id,parent_task_id,prior_run_id,
        assignment_id,child_task_id,new_run_id,idempotency_key,plan_revision,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)`)
        .run(randomUUID(), projectId, parentTaskId, priorRunId, assignment.id, task.id, created.run.id,
          idempotencyKey, planRevision, now);
      this.event(projectId, 'agent.supervisor-child-retry-created', { priorRunId, newRunId: created.run.id,
        parentTaskId, assignmentId: assignment.id, childTaskId: task.id, planRevision, priorAttemptCount: attemptCount });
      return { run: this.getAgentSupervisorRun(projectId, parentTaskId, created.run.id)!, created: true };
    });
  }

  private buildAgentSupervisorRecoveryCandidate(projectId: string, parentTaskId: string, sourceRunId: string,
    parentState: 'queued' | 'running'):
    { eligible: false; reason: NonNullable<AgentSupervisorRecoveryPreview['reason']>; childCount: number; conflictCount: number } |
    { eligible: true; reason: null; childCount: number; conflictCount: number; fingerprint: string; packet: AgentSupervisorRecoveryPacket; packetJson: string } {
    const parent = this.getTask(projectId, parentTaskId);
    if (!parent) throw new Error('TASK_NOT_FOUND');
    const run = this.getAgentSupervisorRun(projectId, parentTaskId, sourceRunId);
    if (!run) throw new Error('AGENT_SUPERVISOR_RUN_NOT_FOUND');
    if (run.state !== 'needs-review') return { eligible: false, reason: 'RUN_NOT_REVIEWABLE', childCount: run.children.length, conflictCount: 0 };
    if (parent.state !== parentState) return { eligible: false, reason: 'PARENT_NOT_QUEUED', childCount: run.children.length, conflictCount: 0 };
    if (this.isAgentAssignmentChildTask(projectId, parentTaskId)) {
      return { eligible: false, reason: 'RUN_NOT_REVIEWABLE', childCount: run.children.length, conflictCount: 0 };
    }
    const activeRun = this.db.prepare(`SELECT 1 FROM agent_supervisor_runs WHERE project_id=? AND parent_task_id=?
      AND state IN ('queued','running','cancelling') LIMIT 1`).get(projectId, parentTaskId);
    const now = new Date().toISOString();
    const activeLease = parentState === 'queued'
      ? this.db.prepare(`SELECT 1 FROM task_run_leases WHERE project_id=? AND task_id=? AND expires_at>? LIMIT 1`)
        .get(projectId, parentTaskId, now)
      : undefined;
    if (activeRun || activeLease) return { eligible: false, reason: 'PARENT_ALREADY_ACTIVE', childCount: run.children.length, conflictCount: 0 };
    const assignments = this.listAgentAssignments(projectId, parentTaskId);
    const byId = new Map(assignments.map(assignment => [assignment.id, assignment]));
    const children: AgentSupervisorRecoveryPacket['children'] = [];
    let hasFailedChild = false;
    for (const child of run.children) {
      const assignment = byId.get(child.assignmentId);
      if (!assignment || assignment.childTaskId !== child.childTaskId) throw new Error('AGENT_SUPERVISOR_RUN_CORRUPT');
      const currentTask = this.getTask(projectId, child.childTaskId);
      if (!currentTask) throw new Error('AGENT_SUPERVISOR_RUN_CORRUPT');
      if (!['completed', 'failed', 'blocked', 'cancelled'].includes(currentTask.state)) {
        return { eligible: false, reason: 'CHILDREN_NOT_SETTLED', childCount: run.children.length, conflictCount: 0 };
      }
      if (child.taskState === 'failed' || child.taskState === 'blocked' || currentTask.state === 'failed' || currentTask.state === 'blocked') {
        hasFailedChild = true;
      }
      const plan = this.getTaskPlan(projectId, child.childTaskId);
      if (!plan) {
        return { eligible: false, reason: 'CHILD_PLAN_STALE', childCount: run.children.length, conflictCount: 0 };
      }
      if (plan.revision !== child.planRevision) {
        const authorizedRetry = this.db.prepare(`SELECT 1 FROM agent_supervisor_child_retries r
          JOIN agent_supervisor_runs retry ON retry.id=r.new_run_id AND retry.project_id=r.project_id
            AND retry.parent_task_id=r.parent_task_id
          JOIN agent_supervisor_run_children retriedChild ON retriedChild.run_id=retry.id
            AND retriedChild.project_id=retry.project_id AND retriedChild.parent_task_id=retry.parent_task_id
            AND retriedChild.assignment_id=r.assignment_id AND retriedChild.child_task_id=r.child_task_id
          WHERE r.project_id=? AND r.parent_task_id=? AND r.prior_run_id=? AND r.assignment_id=? AND r.child_task_id=?
            AND r.plan_revision=? AND retriedChild.plan_revision=? AND retry.state IN ('completed','needs-review') LIMIT 1`)
          .get(projectId, parentTaskId, sourceRunId, child.assignmentId, child.childTaskId, plan.revision, plan.revision);
        if (!authorizedRetry) return { eligible: false, reason: 'CHILD_PLAN_STALE', childCount: run.children.length, conflictCount: 0 };
      }
      const unresolvedEffect = this.db.prepare(`SELECT 1 FROM tool_effects WHERE project_id=? AND task_id=?
        AND state IN ('pending','uncertain') LIMIT 1`).get(projectId, child.childTaskId);
      if (unresolvedEffect) {
        return { eligible: false, reason: 'CHILD_EFFECTS_UNREVIEWED', childCount: run.children.length, conflictCount: 0 };
      }
      const results = assignment.results;
      const latest = results.at(-1) ?? null;
      children.push({ assignmentId: assignment.id, childTaskId: assignment.childTaskId, specialist: assignment.specialist,
        taskState: currentTask.state as AgentSupervisorRecoveryPacket['children'][number]['taskState'], planRevision: plan.revision,
        previousReportIds: results.slice(0, -1).map(result => result.id),
        latestReport: latest ? { id: latest.id, attempt: latest.attempt, evidence: latest.evidence, claimState: latest.claimState,
          claims: latest.claims, reportedAt: latest.reportedAt, updatedAt: latest.updatedAt } : null });
    }
    if (!hasFailedChild) return { eligible: false, reason: 'NO_FAILED_CHILD', childCount: children.length, conflictCount: 0 };
    const sourceAssignmentIds = new Set(run.children.map(child => child.assignmentId));
    const sourceAssignments = assignments.filter(assignment => sourceAssignmentIds.has(assignment.id));
    const conflicts = this.agentAssignmentConflictsForAssignments(projectId, parentTaskId, sourceAssignments);
    const parentPlanRevision = this.getTaskPlan(projectId, parentTaskId)?.revision ?? 0;
    const packet: AgentSupervisorRecoveryPacket = {
      version: 1,
      sourceRunId,
      parentTaskId,
      parentObjectiveSha256: createHash('sha256').update(parent.objective).digest('hex'),
      parentPlanRevision,
      children,
      conflicts
    };
    if (!Value.Check(agentSupervisorRecoveryPacketSchema, packet)) throw new Error('AGENT_SUPERVISOR_RECOVERY_PACKET_CORRUPT');
    const packetJson = JSON.stringify(packet);
    if (Buffer.byteLength(packetJson, 'utf8') > MAX_AGENT_SUPERVISOR_RECOVERY_BYTES) {
      return { eligible: false, reason: 'RECOVERY_PACKET_TOO_LARGE', childCount: children.length, conflictCount: conflicts.length };
    }
    return { eligible: true, reason: null, childCount: children.length, conflictCount: conflicts.length,
      fingerprint: fingerprintAgentSupervisorRecoveryPacket(packet), packet, packetJson };
  }

  getAgentSupervisorRecoveryPreview(projectId: string, parentTaskId: string, sourceRunId: string): AgentSupervisorRecoveryPreview {
    const candidate = this.buildAgentSupervisorRecoveryCandidate(projectId, parentTaskId, sourceRunId, 'queued');
    return { sourceRunId, parentTaskId, eligible: candidate.eligible, reason: candidate.reason,
      fingerprint: candidate.eligible ? candidate.fingerprint : null,
      childCount: candidate.childCount, conflictCount: candidate.conflictCount };
  }

  createAgentSupervisorParentRecovery(projectId: string, parentTaskId: string, sourceRunId: string,
    fingerprint: string, idempotencyKey: string): AgentSupervisorRecoveryPrepared {
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey) || !/^[a-f0-9]{64}$/.test(fingerprint)) {
      throw new Error('INVALID_AGENT_SUPERVISOR_RECOVERY');
    }
    return this.transaction(() => {
      const replay = this.db.prepare(`SELECT id,source_run_id AS sourceRunId,fingerprint FROM agent_supervisor_parent_recoveries
        WHERE project_id=? AND parent_task_id=? AND idempotency_key=?`).get(projectId, parentTaskId, idempotencyKey) as
        { id: string; sourceRunId: string; fingerprint: string } | undefined;
      if (replay) {
        if (replay.sourceRunId !== sourceRunId || replay.fingerprint !== fingerprint) throw new Error('IDEMPOTENCY_CONFLICT');
        return { packetId: replay.id, sourceRunId, fingerprint, created: false };
      }
      const candidate = this.buildAgentSupervisorRecoveryCandidate(projectId, parentTaskId, sourceRunId, 'queued');
      if (!candidate.eligible) throw new Error(`AGENT_SUPERVISOR_RECOVERY_${candidate.reason}`);
      if (candidate.fingerprint !== fingerprint) throw new Error('AGENT_SUPERVISOR_RECOVERY_CHANGED');
      const now = new Date().toISOString();
      this.db.prepare(`UPDATE agent_supervisor_parent_recoveries SET state='stale'
        WHERE project_id=? AND parent_task_id=? AND state='approved'`).run(projectId, parentTaskId);
      const packetId = randomUUID();
      this.db.prepare(`INSERT INTO agent_supervisor_parent_recoveries(id,project_id,parent_task_id,source_run_id,fingerprint,
        packet_json,state,idempotency_key,created_at) VALUES(?,?,?,?,?,?,'approved',?,?)`)
        .run(packetId, projectId, parentTaskId, sourceRunId, fingerprint, candidate.packetJson, idempotencyKey, now);
      this.event(projectId, 'agent.supervisor-parent-recovery-approved', { packetId, parentTaskId, sourceRunId,
        fingerprint, childCount: candidate.childCount, conflictCount: candidate.conflictCount });
      return { packetId, sourceRunId, fingerprint, created: true };
    });
  }

  consumeAgentSupervisorParentRecovery(projectId: string, parentTaskId: string, packetId: string, leaseId: string): AgentSupervisorRecoveryPacket {
    return this.transaction(() => {
      const row = this.db.prepare(`SELECT source_run_id AS sourceRunId,fingerprint,packet_json AS packetJson,state
        FROM agent_supervisor_parent_recoveries WHERE id=? AND project_id=? AND parent_task_id=?`)
        .get(packetId, projectId, parentTaskId) as { sourceRunId: string; fingerprint: string; packetJson: string; state: string } | undefined;
      if (!row || row.state !== 'approved') throw new Error('AGENT_SUPERVISOR_RECOVERY_NOT_AVAILABLE');
      const parent = this.getTask(projectId, parentTaskId);
      if (!parent || parent.state !== 'running') throw new Error('AGENT_SUPERVISOR_RECOVERY_TASK_NOT_RUNNING');
      const lease = this.db.prepare(`SELECT 1 FROM task_run_leases WHERE project_id=? AND task_id=? AND owner_id=? AND lease_id=? AND expires_at>?`)
        .get(projectId, parentTaskId, this.terminalSessionOwnerId, leaseId, new Date().toISOString());
      if (!lease) throw new Error('TASK_LEASE_LOST');
      const candidate = this.buildAgentSupervisorRecoveryCandidate(projectId, parentTaskId, row.sourceRunId, 'running');
      let packet: unknown;
      try { packet = JSON.parse(row.packetJson); } catch { throw new Error('AGENT_SUPERVISOR_RECOVERY_CORRUPT'); }
      if (!candidate.eligible || candidate.fingerprint !== row.fingerprint ||
          !Value.Check(agentSupervisorRecoveryPacketSchema, packet) ||
          row.fingerprint !== fingerprintAgentSupervisorRecoveryPacket(packet)) {
        throw new Error('AGENT_SUPERVISOR_RECOVERY_CHANGED');
      }
      const consumedAt = new Date().toISOString();
      const changed = this.db.prepare(`UPDATE agent_supervisor_parent_recoveries SET state='consumed',consumed_at=?,consumed_task_run_lease_id=?
        WHERE id=? AND project_id=? AND parent_task_id=? AND state='approved'`).run(consumedAt, leaseId, packetId, projectId, parentTaskId);
      if (changed.changes !== 1) throw new Error('AGENT_SUPERVISOR_RECOVERY_NOT_AVAILABLE');
      this.event(projectId, 'agent.supervisor-parent-recovery-consumed', { packetId, parentTaskId, sourceRunId: row.sourceRunId,
        fingerprint: row.fingerprint });
      return packet;
    });
  }

  private buildAgentSupervisorSynthesisCandidate(projectId: string, parentTaskId: string, sourceRunId: string,
    parentState: 'queued' | 'running'):
    { eligible: false; reason: NonNullable<AgentSupervisorSynthesisPreview['reason']>; childCount: number; conflictCount: number } |
    { eligible: true; reason: null; childCount: number; conflictCount: number; fingerprint: string;
      packet: AgentSupervisorSynthesisPacket; packetJson: string } {
    const parent = this.getTask(projectId, parentTaskId);
    if (!parent) throw new Error('TASK_NOT_FOUND');
    const run = this.getAgentSupervisorRun(projectId, parentTaskId, sourceRunId);
    if (!run) throw new Error('AGENT_SUPERVISOR_RUN_NOT_FOUND');
    if (!['completed', 'needs-review'].includes(run.state)) {
      return { eligible: false, reason: 'RUN_NOT_COMPLETED', childCount: run.children.length, conflictCount: 0 };
    }
    if (parent.state !== parentState) return { eligible: false, reason: 'PARENT_NOT_QUEUED', childCount: run.children.length, conflictCount: 0 };
    if (this.isAgentAssignmentChildTask(projectId, parentTaskId)) {
      return { eligible: false, reason: 'RUN_NOT_COMPLETED', childCount: run.children.length, conflictCount: 0 };
    }
    const activeRun = this.db.prepare(`SELECT 1 FROM agent_supervisor_runs WHERE project_id=? AND parent_task_id=?
      AND state IN ('queued','running','cancelling') LIMIT 1`).get(projectId, parentTaskId);
    const now = new Date().toISOString();
    const activeLease = parentState === 'queued'
      ? this.db.prepare(`SELECT 1 FROM task_run_leases WHERE project_id=? AND task_id=? AND expires_at>? LIMIT 1`)
        .get(projectId, parentTaskId, now)
      : undefined;
    if (activeRun || activeLease) return { eligible: false, reason: 'PARENT_ALREADY_ACTIVE', childCount: run.children.length, conflictCount: 0 };
    const assignments = this.listAgentAssignments(projectId, parentTaskId);
    const byId = new Map(assignments.map(assignment => [assignment.id, assignment]));
    const children: AgentSupervisorSynthesisPacket['children'] = [];
    for (const child of run.children) {
      const assignment = byId.get(child.assignmentId);
      if (!assignment || assignment.childTaskId !== child.childTaskId) throw new Error('AGENT_SUPERVISOR_RUN_CORRUPT');
      const currentTask = this.getTask(projectId, child.childTaskId);
      if (!currentTask) throw new Error('AGENT_SUPERVISOR_RUN_CORRUPT');
      if (currentTask.state !== 'completed' || child.taskState !== 'completed') {
        return { eligible: false, reason: 'CHILDREN_NOT_COMPLETED', childCount: run.children.length, conflictCount: 0 };
      }
      const plan = this.getTaskPlan(projectId, child.childTaskId);
      if (!plan || plan.revision !== child.planRevision) {
        return { eligible: false, reason: 'CHILD_PLAN_STALE', childCount: run.children.length, conflictCount: 0 };
      }
      const unresolvedEffect = this.db.prepare(`SELECT 1 FROM tool_effects WHERE project_id=? AND task_id=?
        AND state IN ('pending','uncertain') LIMIT 1`).get(projectId, child.childTaskId);
      if (unresolvedEffect) return { eligible: false, reason: 'CHILD_EFFECTS_UNREVIEWED', childCount: run.children.length, conflictCount: 0 };
      const latest = assignment.results.at(-1) ?? null;
      if (!latest) return { eligible: false, reason: 'CHILD_REPORT_MISSING', childCount: run.children.length, conflictCount: 0 };
      children.push({ assignmentId: assignment.id, childTaskId: assignment.childTaskId, specialist: assignment.specialist,
        objective: assignment.objective, acceptance: assignment.acceptance, taskState: 'completed', planRevision: plan.revision,
        previousReportIds: assignment.results.slice(0, -1).map(result => result.id),
        latestReport: { id: latest.id, attempt: latest.attempt, evidence: latest.evidence, claimState: latest.claimState,
          claims: latest.claims, reportedAt: latest.reportedAt, updatedAt: latest.updatedAt } });
    }
    const sourceAssignmentIds = new Set(run.children.map(child => child.assignmentId));
    const sourceAssignments = assignments.filter(assignment => sourceAssignmentIds.has(assignment.id));
    const conflicts = this.agentAssignmentConflictsForAssignments(projectId, parentTaskId, sourceAssignments);
    const parentPlanRevision = this.getTaskPlan(projectId, parentTaskId)?.revision ?? 0;
    const packet: AgentSupervisorSynthesisPacket = { version: 1, sourceRunId, parentTaskId,
      parentObjectiveSha256: createHash('sha256').update(parent.objective).digest('hex'), parentPlanRevision, children, conflicts };
    if (!Value.Check(agentSupervisorSynthesisPacketSchema, packet)) throw new Error('AGENT_SUPERVISOR_SYNTHESIS_PACKET_CORRUPT');
    const packetJson = JSON.stringify(packet);
    if (Buffer.byteLength(packetJson, 'utf8') > MAX_AGENT_SUPERVISOR_SYNTHESIS_BYTES) {
      return { eligible: false, reason: 'SYNTHESIS_PACKET_TOO_LARGE', childCount: children.length, conflictCount: conflicts.length };
    }
    return { eligible: true, reason: null, childCount: children.length, conflictCount: conflicts.length,
      fingerprint: fingerprintAgentSupervisorSynthesisPacket(packet), packet, packetJson };
  }

  getAgentSupervisorSynthesisPreview(projectId: string, parentTaskId: string,
    sourceRunId: string): AgentSupervisorSynthesisPreview {
    const candidate = this.buildAgentSupervisorSynthesisCandidate(projectId, parentTaskId, sourceRunId, 'queued');
    return { sourceRunId, parentTaskId, eligible: candidate.eligible, reason: candidate.reason,
      fingerprint: candidate.eligible ? candidate.fingerprint : null,
      childCount: candidate.childCount, conflictCount: candidate.conflictCount };
  }

  createAgentSupervisorSynthesis(projectId: string, parentTaskId: string, sourceRunId: string,
    fingerprint: string, idempotencyKey: string): AgentSupervisorSynthesisPrepared {
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey) || !/^[a-f0-9]{64}$/.test(fingerprint)) {
      throw new Error('INVALID_AGENT_SUPERVISOR_SYNTHESIS');
    }
    return this.transaction(() => {
      const replay = this.db.prepare(`SELECT id,source_run_id AS sourceRunId,fingerprint FROM agent_supervisor_syntheses
        WHERE project_id=? AND parent_task_id=? AND idempotency_key=?`).get(projectId, parentTaskId, idempotencyKey) as
        { id: string; sourceRunId: string; fingerprint: string } | undefined;
      if (replay) {
        if (replay.sourceRunId !== sourceRunId || replay.fingerprint !== fingerprint) throw new Error('IDEMPOTENCY_CONFLICT');
        return { packetId: replay.id, sourceRunId, fingerprint, created: false };
      }
      const candidate = this.buildAgentSupervisorSynthesisCandidate(projectId, parentTaskId, sourceRunId, 'queued');
      if (!candidate.eligible) throw new Error(`AGENT_SUPERVISOR_SYNTHESIS_${candidate.reason}`);
      if (candidate.fingerprint !== fingerprint) throw new Error('AGENT_SUPERVISOR_SYNTHESIS_CHANGED');
      const now = new Date().toISOString();
      this.db.prepare(`UPDATE agent_supervisor_syntheses SET state='stale',generation_owner_id=NULL,generation_lease_expires_at=NULL
        WHERE project_id=? AND parent_task_id=? AND state IN ('prepared','generating')`).run(projectId, parentTaskId);
      const packetId = randomUUID();
      this.db.prepare(`INSERT INTO agent_supervisor_syntheses(id,project_id,parent_task_id,source_run_id,fingerprint,packet_json,
        state,idempotency_key,created_at) VALUES(?,?,?,?,?,?,'prepared',?,?)`)
        .run(packetId, projectId, parentTaskId, sourceRunId, fingerprint, candidate.packetJson, idempotencyKey, now);
      this.event(projectId, 'agent.supervisor-synthesis-prepared', { packetId, parentTaskId, sourceRunId,
        fingerprint, childCount: candidate.childCount, conflictCount: candidate.conflictCount });
      return { packetId, sourceRunId, fingerprint, created: true };
    });
  }

  claimAgentSupervisorSynthesis(projectId: string, parentTaskId: string, packetId: string):
    { kind: 'claimed'; ownerId: string; packet: AgentSupervisorSynthesisPacket } |
    { kind: 'existing'; record: AgentSupervisorSynthesisRecord } {
    return this.transaction(() => {
      const row = this.db.prepare(`SELECT id,source_run_id AS sourceRunId,fingerprint,packet_json AS packetJson,
        draft_json AS draftJson,model_id AS modelId,state,idempotency_key AS idempotencyKey,created_at AS createdAt,
        completed_at AS completedAt,generation_lease_expires_at AS generationLeaseExpiresAt
        FROM agent_supervisor_syntheses WHERE id=? AND project_id=? AND parent_task_id=?`)
        .get(packetId, projectId, parentTaskId) as { id: string; sourceRunId: string; fingerprint: string; packetJson: string;
          draftJson: string | null; modelId: string | null; state: AgentSupervisorSynthesisRecord['state'];
          idempotencyKey: string; createdAt: string; completedAt: string | null; generationLeaseExpiresAt: string | null } | undefined;
      if (!row || row.state === 'stale') throw new Error('AGENT_SUPERVISOR_SYNTHESIS_NOT_AVAILABLE');
      if (row.state === 'ready' || row.state === 'consumed') {
        return { kind: 'existing', record: this.parseAgentSupervisorSynthesisRecord(projectId, parentTaskId, row) };
      }
      const now = new Date().toISOString();
      if (row.state === 'generating' && row.generationLeaseExpiresAt && row.generationLeaseExpiresAt > now) {
        throw new Error('AGENT_SUPERVISOR_SYNTHESIS_BUSY');
      }
      const candidate = this.buildAgentSupervisorSynthesisCandidate(projectId, parentTaskId, row.sourceRunId, 'queued');
      if (!candidate.eligible || candidate.fingerprint !== row.fingerprint || candidate.packetJson !== row.packetJson) {
        this.db.prepare(`UPDATE agent_supervisor_syntheses SET state='stale',generation_owner_id=NULL,generation_lease_expires_at=NULL
          WHERE id=? AND project_id=? AND parent_task_id=?`).run(packetId, projectId, parentTaskId);
        throw new Error('AGENT_SUPERVISOR_SYNTHESIS_CHANGED');
      }
      let packet: unknown;
      try { packet = JSON.parse(row.packetJson); } catch { throw new Error('AGENT_SUPERVISOR_SYNTHESIS_CORRUPT'); }
      if (!Value.Check(agentSupervisorSynthesisPacketSchema, packet) || row.fingerprint !== fingerprintAgentSupervisorSynthesisPacket(packet)) {
        throw new Error('AGENT_SUPERVISOR_SYNTHESIS_CORRUPT');
      }
      const ownerId = randomUUID();
      const leaseUntil = new Date(Date.now() + 360_000).toISOString();
      const changed = this.db.prepare(`UPDATE agent_supervisor_syntheses SET state='generating',generation_owner_id=?,generation_lease_expires_at=?
        WHERE id=? AND project_id=? AND parent_task_id=? AND state IN ('prepared','generating')`)
        .run(ownerId, leaseUntil, packetId, projectId, parentTaskId);
      if (changed.changes !== 1) throw new Error('AGENT_SUPERVISOR_SYNTHESIS_BUSY');
      return { kind: 'claimed', ownerId, packet };
    });
  }

  saveAgentSupervisorSynthesis(projectId: string, parentTaskId: string, packetId: string, ownerId: string,
    value: unknown, model: string): AgentSupervisorSynthesisRecord {
    return this.transaction(() => {
      const row = this.db.prepare(`SELECT source_run_id AS sourceRunId,fingerprint,packet_json AS packetJson,state,
        generation_owner_id AS generationOwnerId FROM agent_supervisor_syntheses WHERE id=? AND project_id=? AND parent_task_id=?`)
        .get(packetId, projectId, parentTaskId) as { sourceRunId: string; fingerprint: string; packetJson: string;
          state: string; generationOwnerId: string | null } | undefined;
      if (!row || row.state !== 'generating' || row.generationOwnerId !== ownerId) throw new Error('AGENT_SUPERVISOR_SYNTHESIS_NOT_AVAILABLE');
      const candidate = this.buildAgentSupervisorSynthesisCandidate(projectId, parentTaskId, row.sourceRunId, 'queued');
      let packet: unknown;
      try { packet = JSON.parse(row.packetJson); } catch { throw new Error('AGENT_SUPERVISOR_SYNTHESIS_CORRUPT'); }
      if (!candidate.eligible || candidate.fingerprint !== row.fingerprint || candidate.packetJson !== row.packetJson ||
          !Value.Check(agentSupervisorSynthesisPacketSchema, packet) || !validateAgentSupervisorSynthesisDraft(packet, value)) {
        this.db.prepare(`UPDATE agent_supervisor_syntheses SET state='stale',generation_owner_id=NULL,generation_lease_expires_at=NULL
          WHERE id=? AND project_id=? AND parent_task_id=? AND generation_owner_id=?`)
          .run(packetId, projectId, parentTaskId, ownerId);
        throw new Error('INVALID_AGENT_SUPERVISOR_SYNTHESIS_OUTPUT');
      }
      const draftJson = JSON.stringify(value);
      if (Buffer.byteLength(draftJson, 'utf8') > 32_768) throw new Error('AGENT_SUPERVISOR_SYNTHESIS_OUTPUT_TOO_LARGE');
      const completedAt = new Date().toISOString();
      const updated = this.db.prepare(`UPDATE agent_supervisor_syntheses SET state='ready',draft_json=?,model_id=?,completed_at=?,
        generation_owner_id=NULL,generation_lease_expires_at=NULL WHERE id=? AND project_id=? AND parent_task_id=? AND state='generating' AND generation_owner_id=?`)
        .run(draftJson, model.slice(0, 256), completedAt, packetId, projectId, parentTaskId, ownerId);
      if (updated.changes !== 1) throw new Error('AGENT_SUPERVISOR_SYNTHESIS_NOT_AVAILABLE');
      this.event(projectId, 'agent.supervisor-synthesis-ready', { packetId, parentTaskId, sourceRunId: row.sourceRunId,
        fingerprint: row.fingerprint, findingCount: (value as AgentSupervisorSynthesisDraft).findings.length });
      const record = this.getAgentSupervisorSynthesisRecord(projectId, parentTaskId, row.sourceRunId);
      if (!record) throw new Error('AGENT_SUPERVISOR_SYNTHESIS_NOT_AVAILABLE');
      return record;
    });
  }

  releaseAgentSupervisorSynthesis(projectId: string, parentTaskId: string, packetId: string, ownerId: string): void {
    this.db.prepare(`UPDATE agent_supervisor_syntheses SET state='prepared',generation_owner_id=NULL,generation_lease_expires_at=NULL
      WHERE id=? AND project_id=? AND parent_task_id=? AND state='generating' AND generation_owner_id=?`)
      .run(packetId, projectId, parentTaskId, ownerId);
  }

  getAgentSupervisorSynthesisRecord(projectId: string, parentTaskId: string,
    sourceRunId: string): AgentSupervisorSynthesisRecord | null {
    const row = this.db.prepare(`SELECT id,source_run_id AS sourceRunId,fingerprint,packet_json AS packetJson,
      draft_json AS draftJson,model_id AS modelId,state,idempotency_key AS idempotencyKey,created_at AS createdAt,
      completed_at AS completedAt,generation_lease_expires_at AS generationLeaseExpiresAt
      FROM agent_supervisor_syntheses WHERE project_id=? AND parent_task_id=? AND source_run_id=?
      ORDER BY created_at DESC,id DESC LIMIT 1`).get(projectId, parentTaskId, sourceRunId) as
      { id: string; sourceRunId: string; fingerprint: string; packetJson: string; draftJson: string | null;
        modelId: string | null; state: AgentSupervisorSynthesisRecord['state']; idempotencyKey: string;
        createdAt: string; completedAt: string | null; generationLeaseExpiresAt: string | null } | undefined;
    if (!row) return null;
    if (row.state === 'ready' || row.state === 'prepared' || row.state === 'generating') {
      const candidate = this.buildAgentSupervisorSynthesisCandidate(projectId, parentTaskId, sourceRunId, 'queued');
      if (!candidate.eligible || candidate.fingerprint !== row.fingerprint || candidate.packetJson !== row.packetJson) {
        this.db.prepare(`UPDATE agent_supervisor_syntheses SET state='stale',generation_owner_id=NULL,generation_lease_expires_at=NULL
          WHERE id=? AND project_id=? AND parent_task_id=?`).run(row.id, projectId, parentTaskId);
        row.state = 'stale';
      }
    }
    return this.parseAgentSupervisorSynthesisRecord(projectId, parentTaskId, row);
  }

  private parseAgentSupervisorSynthesisRecord(projectId: string, parentTaskId: string, row: { id: string; sourceRunId: string; fingerprint: string; packetJson: string;
    draftJson: string | null; modelId: string | null; state: AgentSupervisorSynthesisRecord['state'];
    idempotencyKey: string; createdAt: string; completedAt: string | null }): AgentSupervisorSynthesisRecord {
    let packet: unknown;
    let draft: unknown = null;
    try { packet = JSON.parse(row.packetJson); if (row.draftJson !== null) draft = JSON.parse(row.draftJson); }
    catch { throw new Error('AGENT_SUPERVISOR_SYNTHESIS_CORRUPT'); }
    if (!Value.Check(agentSupervisorSynthesisPacketSchema, packet) ||
        row.fingerprint !== fingerprintAgentSupervisorSynthesisPacket(packet) ||
        (row.draftJson !== null && !Value.Check(agentSupervisorSynthesisDraftSchema, draft))) {
      throw new Error('AGENT_SUPERVISOR_SYNTHESIS_CORRUPT');
    }
    // Earlier releases accepted structurally valid drafts with empty or
    // duplicate evidence. Retain the original journal bytes for inspection,
    // but never expose or consume such a draft as a usable synthesis.
    if (draft !== null && !validateAgentSupervisorSynthesisDraft(packet, draft)) {
      const changed = this.db.prepare(`UPDATE agent_supervisor_syntheses SET state='stale',generation_owner_id=NULL,generation_lease_expires_at=NULL
        WHERE id=? AND project_id=? AND parent_task_id=? AND draft_json=? AND state=?`)
        .run(row.id, projectId, parentTaskId, row.draftJson, row.state);
      if (changed.changes !== 1) throw new Error('AGENT_SUPERVISOR_SYNTHESIS_CHANGED');
      row.state = 'stale';
      draft = null;
    }
    if ((row.state === 'ready' || row.state === 'consumed') && draft === null && row.draftJson === null) {
      throw new Error('AGENT_SUPERVISOR_SYNTHESIS_CORRUPT');
    }
    const record: AgentSupervisorSynthesisRecord = { packetId: row.id, sourceRunId: row.sourceRunId,
      parentTaskId, fingerprint: row.fingerprint, state: row.state, draft: draft as AgentSupervisorSynthesisDraft | null,
      model: row.modelId, createdAt: row.completedAt ?? row.createdAt };
    if (!Value.Check(agentSupervisorSynthesisRecordSchema, record)) throw new Error('AGENT_SUPERVISOR_SYNTHESIS_CORRUPT');
    return record;
  }

  consumeAgentSupervisorSynthesis(projectId: string, parentTaskId: string, packetId: string,
    leaseId: string): { packet: AgentSupervisorSynthesisPacket; draft: AgentSupervisorSynthesisDraft } {
    return this.transaction(() => {
      const row = this.db.prepare(`SELECT source_run_id AS sourceRunId,fingerprint,packet_json AS packetJson,draft_json AS draftJson,
        state FROM agent_supervisor_syntheses WHERE id=? AND project_id=? AND parent_task_id=?`)
        .get(packetId, projectId, parentTaskId) as { sourceRunId: string; fingerprint: string; packetJson: string;
          draftJson: string | null; state: string } | undefined;
      if (!row || row.state !== 'ready' || !row.draftJson) throw new Error('AGENT_SUPERVISOR_SYNTHESIS_NOT_AVAILABLE');
      const parent = this.getTask(projectId, parentTaskId);
      if (!parent || parent.state !== 'running') throw new Error('AGENT_SUPERVISOR_SYNTHESIS_TASK_NOT_RUNNING');
      const lease = this.db.prepare(`SELECT 1 FROM task_run_leases WHERE project_id=? AND task_id=? AND owner_id=? AND lease_id=? AND expires_at>?`)
        .get(projectId, parentTaskId, this.terminalSessionOwnerId, leaseId, new Date().toISOString());
      if (!lease) throw new Error('TASK_LEASE_LOST');
      const candidate = this.buildAgentSupervisorSynthesisCandidate(projectId, parentTaskId, row.sourceRunId, 'running');
      let packet: unknown;
      let draft: unknown;
      try { packet = JSON.parse(row.packetJson); draft = JSON.parse(row.draftJson); }
      catch { throw new Error('AGENT_SUPERVISOR_SYNTHESIS_CORRUPT'); }
      if (!candidate.eligible || candidate.fingerprint !== row.fingerprint || candidate.packetJson !== row.packetJson ||
          !Value.Check(agentSupervisorSynthesisPacketSchema, packet) || row.fingerprint !== fingerprintAgentSupervisorSynthesisPacket(packet) ||
          !validateAgentSupervisorSynthesisDraft(packet, draft)) throw new Error('AGENT_SUPERVISOR_SYNTHESIS_CHANGED');
      const consumedAt = new Date().toISOString();
      const changed = this.db.prepare(`UPDATE agent_supervisor_syntheses SET state='consumed',consumed_at=?,consumed_task_run_lease_id=?
        WHERE id=? AND project_id=? AND parent_task_id=? AND state='ready'`).run(consumedAt, leaseId, packetId, projectId, parentTaskId);
      if (changed.changes !== 1) throw new Error('AGENT_SUPERVISOR_SYNTHESIS_NOT_AVAILABLE');
      this.event(projectId, 'agent.supervisor-synthesis-consumed', { packetId, parentTaskId, sourceRunId: row.sourceRunId,
        fingerprint: row.fingerprint });
      return { packet, draft };
    });
  }

  listAgentSupervisorRuns(projectId: string, parentTaskId: string): AgentSupervisorRun[] {
    if (!this.getTask(projectId, parentTaskId)) throw new Error('TASK_NOT_FOUND');
    const rows = this.db.prepare(`SELECT id FROM agent_supervisor_runs WHERE project_id=? AND parent_task_id=?
      ORDER BY created_at DESC,id DESC LIMIT 10`).all(projectId, parentTaskId) as Array<{ id: string }>;
    return rows.flatMap(row => {
      const run = this.getAgentSupervisorRun(projectId, parentTaskId, row.id);
      return run ? [run] : [];
    });
  }

  isAgentSupervisorChildReserved(projectId: string, taskId: string): boolean {
    return !!this.db.prepare(`SELECT 1 FROM agent_supervisor_run_children c JOIN agent_supervisor_runs r
      ON r.id=c.run_id AND r.project_id=c.project_id AND r.parent_task_id=c.parent_task_id
      WHERE c.project_id=? AND c.child_task_id=? AND c.dispatch_state IN ('queued','running')
        AND r.state IN ('queued','running','cancelling') LIMIT 1`).get(projectId, taskId);
  }

  listQueuedAgentSupervisorRuns(): Array<{ projectId: string; parentTaskId: string; runId: string }> {
    return this.db.prepare(`SELECT project_id AS projectId,parent_task_id AS parentTaskId,id AS runId
      FROM agent_supervisor_runs WHERE state='queued' ORDER BY created_at,id LIMIT 100`).all() as
      Array<{ projectId: string; parentTaskId: string; runId: string }>;
  }

  claimAgentSupervisorRun(projectId: string, parentTaskId: string, runId: string): boolean {
    return this.transaction(() => {
      const now = new Date();
      const nowIso = now.toISOString();
      const expires = new Date(now.getTime() + SUPERVISOR_RUN_LEASE_MS).toISOString();
      const changed = this.db.prepare(`UPDATE agent_supervisor_runs SET state='running',owner_id=?,lease_expires_at=?,
        started_at=COALESCE(started_at,?),updated_at=? WHERE id=? AND project_id=? AND parent_task_id=?
          AND state='queued' AND deadline_at>?`)
        .run(this.terminalSessionOwnerId, expires, nowIso, nowIso, runId, projectId, parentTaskId, nowIso);
      if (changed.changes === 1) this.event(projectId, 'agent.supervisor-run-started', { runId, parentTaskId });
      return changed.changes === 1;
    });
  }

  claimNextAgentSupervisorChild(projectId: string, parentTaskId: string, runId: string): AgentSupervisorRunChild | undefined {
    return this.transaction(() => {
      const now = new Date().toISOString();
      const run = this.db.prepare(`SELECT concurrency_limit AS concurrencyLimit FROM agent_supervisor_runs
        WHERE id=? AND project_id=? AND parent_task_id=? AND state='running' AND owner_id=?
          AND lease_expires_at>? AND deadline_at>?`)
        .get(runId, projectId, parentTaskId, this.terminalSessionOwnerId, now, now) as { concurrencyLimit: number } | undefined;
      if (!run) return undefined;
      const active = Number((this.db.prepare(`SELECT COUNT(*) AS count FROM agent_supervisor_run_children
        WHERE run_id=? AND dispatch_state='running'`).get(runId) as { count: number }).count);
      if (active >= run.concurrencyLimit) return undefined;
      const child = this.db.prepare(`SELECT c.assignment_id AS assignmentId,c.child_task_id AS childTaskId,
        a.specialist,c.ordinal FROM agent_supervisor_run_children c
        JOIN agent_assignments a ON a.id=c.assignment_id AND a.project_id=c.project_id AND a.child_task_id=c.child_task_id
        JOIN tasks t ON t.id=c.child_task_id AND t.project_id=c.project_id
        WHERE c.run_id=? AND c.project_id=? AND c.parent_task_id=? AND c.dispatch_state='queued' AND t.state='queued'
        AND NOT EXISTS (SELECT 1 FROM tool_effects e WHERE e.project_id=c.project_id AND e.task_id=c.child_task_id
          AND e.state IN ('pending','uncertain')) ORDER BY c.ordinal LIMIT 1`).get(runId, projectId, parentTaskId) as
        Omit<AgentSupervisorRunChild, 'taskState'> | undefined;
      if (!child) return undefined;
      const changed = this.db.prepare(`UPDATE agent_supervisor_run_children SET dispatch_state='running',updated_at=?
        WHERE run_id=? AND assignment_id=? AND dispatch_state='queued'`).run(now, runId, child.assignmentId);
      if (changed.changes !== 1) return undefined;
      this.event(projectId, 'agent.supervisor-child-started', { runId, assignmentId: child.assignmentId,
        childTaskId: child.childTaskId, specialist: child.specialist, ordinal: child.ordinal });
      return { ...child, taskState: 'queued' };
    });
  }

  renewAgentSupervisorRunLease(projectId: string, parentTaskId: string, runId: string): boolean {
    const now = new Date();
    return this.db.prepare(`UPDATE agent_supervisor_runs SET lease_expires_at=?,updated_at=? WHERE id=? AND project_id=?
      AND parent_task_id=? AND state='running' AND owner_id=? AND lease_expires_at>? AND deadline_at>?`)
      .run(new Date(now.getTime() + SUPERVISOR_RUN_LEASE_MS).toISOString(), now.toISOString(), runId, projectId,
        parentTaskId, this.terminalSessionOwnerId, now.toISOString(), now.toISOString()).changes === 1;
  }

  finishAgentSupervisorChild(projectId: string, parentTaskId: string, runId: string, assignmentId: string): void {
    this.transaction(() => {
      const now = new Date().toISOString();
      const child = this.db.prepare(`SELECT c.child_task_id AS childTaskId FROM agent_supervisor_run_children c
        JOIN agent_supervisor_runs r ON r.id=c.run_id AND r.project_id=c.project_id AND r.parent_task_id=c.parent_task_id
        WHERE c.run_id=? AND c.project_id=? AND c.parent_task_id=? AND c.assignment_id=? AND c.dispatch_state='running'
          AND r.state IN ('running','cancelling') AND r.owner_id=? AND r.lease_expires_at>? AND r.deadline_at>?`)
        .get(runId, projectId, parentTaskId, assignmentId, this.terminalSessionOwnerId, now, now) as { childTaskId: string } | undefined;
      if (!child) return;
      const task = this.getTask(projectId, child.childTaskId);
      if (!task) throw new Error('TASK_NOT_FOUND');
      if (task.state === 'queued') return;
      const dispatchState = task.state === 'cancelled' ? 'cancelled' : 'finished';
      this.db.prepare(`UPDATE agent_supervisor_run_children SET dispatch_state=?,updated_at=?
        WHERE run_id=? AND assignment_id=? AND dispatch_state='running'`).run(dispatchState, now, runId, assignmentId);
      this.event(projectId, 'agent.supervisor-child-finished', { runId, assignmentId,
        childTaskId: child.childTaskId, taskState: task.state });
    });
  }

  blockUnclaimedAgentSupervisorChild(projectId: string, runId: string, taskId: string): void {
    this.transaction(() => {
      const now = new Date().toISOString();
      const owned = this.db.prepare(`SELECT 1 FROM agent_supervisor_run_children c
        JOIN agent_supervisor_runs r ON r.id=c.run_id AND r.project_id=c.project_id AND r.parent_task_id=c.parent_task_id
        WHERE c.run_id=? AND c.project_id=? AND c.child_task_id=? AND c.dispatch_state='running'
          AND r.state='running' AND r.owner_id=? AND r.lease_expires_at>? AND r.deadline_at>?`)
        .get(runId, projectId, taskId, this.terminalSessionOwnerId, now, now);
      if (!owned) return;
      const task = this.getTask(projectId, taskId);
      if (task?.state !== 'queued') return;
      this.transitionTaskInTransaction(projectId, task.id, task.revision, 'blocked',
        'The supervisor could not safely claim this child task. Review it before creating a new assignment.');
      this.db.prepare(`UPDATE agent_supervisor_run_children SET dispatch_state='finished',updated_at=?
        WHERE run_id=? AND child_task_id=? AND dispatch_state='running'`).run(now, runId, taskId);
      this.event(projectId, 'agent.supervisor-child-blocked', { runId, childTaskId: taskId, reason: 'claim-failed' });
    });
  }

  interruptOwnedAgentSupervisorRun(projectId: string, parentTaskId: string, runId: string): boolean {
    return this.transaction(() => {
      const now = new Date().toISOString();
      const changed = this.db.prepare(`UPDATE agent_supervisor_runs SET state='needs-review',owner_id=NULL,
        lease_expires_at=NULL,updated_at=? WHERE id=? AND project_id=? AND parent_task_id=? AND state='running'
          AND owner_id=? AND lease_expires_at>? AND deadline_at>?`)
        .run(now, runId, projectId, parentTaskId, this.terminalSessionOwnerId, now, now);
      if (changed.changes !== 1) return false;
      const unstarted = this.db.prepare(`SELECT c.child_task_id AS childTaskId FROM agent_supervisor_run_children c
        JOIN tasks t ON t.id=c.child_task_id AND t.project_id=c.project_id
        WHERE c.run_id=? AND c.project_id=? AND c.dispatch_state IN ('queued','running') AND t.state='queued'`)
        .all(runId, projectId) as Array<{ childTaskId: string }>;
      for (const child of unstarted) {
        const task = this.getTask(projectId, child.childTaskId);
        if (task?.state === 'queued') this.transitionTaskInTransaction(projectId, task.id, task.revision, 'cancelled',
          'Supervisor execution was interrupted. Review before creating a new assignment.');
        this.db.prepare(`UPDATE agent_supervisor_run_children SET dispatch_state='cancelled',updated_at=?
          WHERE run_id=? AND child_task_id=? AND dispatch_state IN ('queued','running')`).run(now, runId, child.childTaskId);
      }
      this.db.prepare(`UPDATE agent_supervisor_run_children SET dispatch_state='finished',updated_at=?
        WHERE run_id=? AND dispatch_state='running'`).run(now, runId);
      this.event(projectId, 'agent.supervisor-run-interrupted', { runId, parentTaskId, state: 'needs-review', replayed: false });
      return true;
    });
  }

  requestCancelAgentSupervisorRun(projectId: string, parentTaskId: string, runId: string): AgentSupervisorRun | undefined {
    return this.transaction(() => {
      const run = this.db.prepare(`SELECT state FROM agent_supervisor_runs WHERE id=? AND project_id=? AND parent_task_id=?`)
        .get(runId, projectId, parentTaskId) as { state: AgentSupervisorRunState } | undefined;
      if (!run) return undefined;
      if (run.state !== 'queued' && run.state !== 'running' && run.state !== 'cancelling') {
        return this.getAgentSupervisorRun(projectId, parentTaskId, runId);
      }
      if (run.state === 'queued') {
        const now = new Date().toISOString();
        this.db.prepare(`UPDATE agent_supervisor_runs SET state='cancelled',updated_at=? WHERE id=?`).run(now, runId);
      } else if (run.state === 'running') {
        this.db.prepare(`UPDATE agent_supervisor_runs SET state='cancelling',updated_at=? WHERE id=? AND state='running'`)
          .run(new Date().toISOString(), runId);
      }
      const queued = this.db.prepare(`SELECT c.child_task_id AS childTaskId FROM agent_supervisor_run_children c
        JOIN tasks t ON t.id=c.child_task_id AND t.project_id=c.project_id
        WHERE c.run_id=? AND c.dispatch_state IN ('queued','running') AND t.state='queued'`).all(runId) as Array<{ childTaskId: string }>;
      for (const child of queued) {
        const task = this.getTask(projectId, child.childTaskId);
        if (task?.state === 'queued') this.transitionTaskInTransaction(projectId, task.id, task.revision, 'cancelled');
      }
      const now = new Date().toISOString();
      this.db.prepare(`UPDATE agent_supervisor_run_children SET dispatch_state='cancelled',updated_at=?
        WHERE run_id=? AND (dispatch_state='queued' OR (dispatch_state='running' AND EXISTS (
          SELECT 1 FROM tasks t WHERE t.id=agent_supervisor_run_children.child_task_id
          AND t.project_id=agent_supervisor_run_children.project_id AND t.state='cancelled')))`).run(now, runId);
      this.event(projectId, 'agent.supervisor-run-cancel-requested', { runId, parentTaskId });
      return this.getAgentSupervisorRun(projectId, parentTaskId, runId)!;
    });
  }

  finalizeAgentSupervisorRun(projectId: string, parentTaskId: string, runId: string): AgentSupervisorRun | undefined {
    return this.transaction(() => {
      const run = this.getAgentSupervisorRun(projectId, parentTaskId, runId);
      if (!run || ['completed', 'cancelled'].includes(run.state)) return run;
      if (run.children.some(child => ['queued', 'running', 'waiting', 'recovering'].includes(child.taskState))) return run;
      const allCancelled = run.children.every(child => child.taskState === 'cancelled');
      const allCompleted = run.children.every(child => child.taskState === 'completed');
      // A run owns only its selected children. Older assignments can disagree
      // without changing the outcome of this independent run.
      const selectedIds = new Set(run.children.map(child => child.assignmentId));
      const selectedAssignments = this.listAgentAssignments(projectId, parentTaskId).filter(assignment => selectedIds.has(assignment.id));
      const unresolvedConflicts = this.agentAssignmentConflictsForAssignments(projectId, parentTaskId, selectedAssignments)
        .some(conflict => conflict.status === 'unresolved');
      const interrupted = !!this.db.prepare(`SELECT 1 FROM events WHERE scope_id=? AND type='agent.supervisor-run-interrupted'
        AND json_extract(payload,'$.runId')=? LIMIT 1`).get(projectId, runId);
      const state: AgentSupervisorRunState = run.state === 'cancelling' && allCancelled ? 'cancelled' :
        allCompleted && !unresolvedConflicts && !interrupted ? 'completed' : 'needs-review';
      if (state === run.state && !interrupted) return run;
      const now = new Date().toISOString();
      this.db.prepare(`INSERT OR IGNORE INTO agent_supervisor_run_child_snapshots(run_id,assignment_id,task_state,snapshot_at)
        SELECT c.run_id,c.assignment_id,t.state,? FROM agent_supervisor_run_children c
        JOIN tasks t ON t.id=c.child_task_id AND t.project_id=c.project_id
        WHERE c.run_id=? AND c.project_id=? AND c.parent_task_id=?`).run(now, runId, projectId, parentTaskId);
      if (state === run.state) return this.getAgentSupervisorRun(projectId, parentTaskId, runId)!;
      this.db.prepare(`UPDATE agent_supervisor_runs SET state=?,owner_id=NULL,lease_expires_at=NULL,updated_at=? WHERE id=?`)
        .run(state, now, runId);
      this.event(projectId, `agent.supervisor-run-${state}`, { runId, parentTaskId,
        childStates: run.children.map(child => ({ assignmentId: child.assignmentId, taskState: child.taskState })), unresolvedConflicts });
      return this.getAgentSupervisorRun(projectId, parentTaskId, runId)!;
    });
  }

  expireAgentSupervisorRun(projectId: string, parentTaskId: string, runId: string): AgentSupervisorRun | undefined {
    return this.transaction(() => {
      const run = this.db.prepare(`SELECT state,deadline_at AS deadlineAt FROM agent_supervisor_runs
        WHERE id=? AND project_id=? AND parent_task_id=?`).get(runId, projectId, parentTaskId) as
        { state: AgentSupervisorRunState; deadlineAt: string } | undefined;
      if (!run || ['completed', 'cancelled', 'cancelling'].includes(run.state)) return this.getAgentSupervisorRun(projectId, parentTaskId, runId);
      const now = new Date().toISOString();
      if (run.deadlineAt > now) return this.getAgentSupervisorRun(projectId, parentTaskId, runId);
      this.db.prepare(`UPDATE agent_supervisor_runs SET state='needs-review',updated_at=? WHERE id=?`).run(now, runId);
      const unstarted = this.db.prepare(`SELECT c.child_task_id AS childTaskId FROM agent_supervisor_run_children c
        JOIN tasks t ON t.id=c.child_task_id AND t.project_id=c.project_id
        WHERE c.run_id=? AND c.dispatch_state IN ('queued','running') AND t.state='queued'`).all(runId) as Array<{ childTaskId: string }>;
      for (const child of unstarted) {
        const task = this.getTask(projectId, child.childTaskId);
        if (task?.state === 'queued') this.transitionTaskInTransaction(projectId, task.id, task.revision, 'cancelled',
          'The supervisor run deadline expired before this child started. Review before retrying.');
        this.db.prepare(`UPDATE agent_supervisor_run_children SET dispatch_state='cancelled',updated_at=?
          WHERE run_id=? AND child_task_id=? AND dispatch_state IN ('queued','running')`).run(now, runId, child.childTaskId);
      }
      this.db.prepare(`UPDATE agent_supervisor_run_children SET dispatch_state='cancelled',updated_at=?
        WHERE run_id=? AND dispatch_state='queued'`).run(now, runId);
      this.event(projectId, 'agent.supervisor-run-deadline-exceeded', { runId, parentTaskId, state: 'needs-review' });
      return this.getAgentSupervisorRun(projectId, parentTaskId, runId)!;
    });
  }

  refreshAgentSupervisorRunsForTask(projectId: string, taskId: string): number {
    const rows = this.db.prepare(`SELECT r.id AS runId,r.parent_task_id AS parentTaskId FROM agent_supervisor_runs r
      JOIN agent_supervisor_run_children c ON c.run_id=r.id AND c.project_id=r.project_id AND c.parent_task_id=r.parent_task_id
      WHERE c.project_id=? AND c.child_task_id=? AND r.state IN ('needs-review','running','cancelling')`)
      .all(projectId, taskId) as Array<{ runId: string; parentTaskId: string }>;
    for (const run of rows) this.finalizeAgentSupervisorRun(projectId, run.parentTaskId, run.runId);
    return rows.length;
  }

  recoverExpiredAgentSupervisorRuns(): number {
    return this.transaction(() => {
      const now = new Date().toISOString();
      const stale = this.db.prepare(`SELECT id,project_id AS projectId,parent_task_id AS parentTaskId,state FROM agent_supervisor_runs
        WHERE (state='queued' AND deadline_at<=?) OR (state IN ('running','cancelling') AND (lease_expires_at<=? OR deadline_at<=?))`)
        .all(now, now, now) as Array<{ id: string; projectId: string; parentTaskId: string; state: AgentSupervisorRunState }>;
      for (const run of stale) {
        this.db.prepare(`UPDATE agent_supervisor_runs SET state='needs-review',owner_id=NULL,lease_expires_at=NULL,updated_at=?
          WHERE id=? AND state=?`).run(now, run.id, run.state);
        const unstarted = this.db.prepare(`SELECT c.child_task_id AS childTaskId FROM agent_supervisor_run_children c
          JOIN tasks t ON t.id=c.child_task_id AND t.project_id=c.project_id
          WHERE c.run_id=? AND c.dispatch_state IN ('queued','running') AND t.state='queued'`).all(run.id) as Array<{ childTaskId: string }>;
        for (const child of unstarted) {
          const task = this.getTask(run.projectId, child.childTaskId);
          if (task?.state === 'queued') this.transitionTaskInTransaction(run.projectId, task.id, task.revision, 'cancelled',
            'The supervisor run expired before this child started. Review before retrying.');
          this.db.prepare(`UPDATE agent_supervisor_run_children SET dispatch_state='cancelled',updated_at=?
            WHERE run_id=? AND child_task_id=? AND dispatch_state IN ('queued','running')`).run(now, run.id, child.childTaskId);
        }
        this.db.prepare(`UPDATE agent_supervisor_run_children SET dispatch_state='cancelled',updated_at=?
          WHERE run_id=? AND dispatch_state='queued'`).run(now, run.id);
        this.db.prepare(`UPDATE agent_supervisor_run_children SET dispatch_state='finished',updated_at=?
          WHERE run_id=? AND dispatch_state='running'`).run(now, run.id);
        this.event(run.projectId, 'agent.supervisor-run-recovered', { runId: run.id, parentTaskId: run.parentTaskId,
          state: 'needs-review', replayed: false, priorState: run.state });
      }
      return stale.length;
    });
  }

  createConversationTask(projectId: string, conversationId: string, messageId: string, idempotencyKey: string): Task {
    if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim() || idempotencyKey.length > 128) {
      throw new Error('INVALID_IDEMPOTENCY_KEY');
    }
    return this.transaction(() => {
      if (!this.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
      const conversation = this.getConversation(projectId, conversationId);
      if (!conversation) throw new Error('CONVERSATION_NOT_FOUND');
      const message = this.db.prepare(`SELECT m.role,m.content,
        EXISTS(SELECT 1 FROM message_attachments ma WHERE ma.message_id=m.id) AS hasAttachments
        FROM messages m WHERE m.id=? AND m.conversation_id=?`)
        .get(messageId, conversationId) as { role: Message['role']; content: string; hasAttachments: number } | undefined;
      if (!message) throw new Error('MESSAGE_NOT_FOUND');
      if (message.role !== 'user') throw new Error('MESSAGE_NOT_USER');
      if (message.hasAttachments) throw new Error('MESSAGE_HAS_ATTACHMENTS');

      const existing = this.db.prepare(`SELECT id,project_id AS projectId,objective,state,revision,evidence,
        created_at AS createdAt,updated_at AS updatedAt FROM tasks WHERE project_id=? AND idempotency_key=?`)
        .get(projectId, idempotencyKey) as Task | undefined;
      if (existing) {
        const link = this.db.prepare(`SELECT 1 FROM conversation_tasks
          WHERE task_id=? AND conversation_id=? AND message_id=?`).get(existing.id, conversationId, messageId);
        if (existing.objective !== message.content || !link) throw new Error('IDEMPOTENCY_CONFLICT');
        return this.getTask(projectId, existing.id)!;
      }

      const linked = this.db.prepare(`SELECT t.id FROM conversation_tasks ct
        JOIN tasks t ON t.id=ct.task_id WHERE ct.conversation_id=? AND ct.message_id=?`)
        .get(conversationId, messageId) as { id: string } | undefined;
      if (linked) throw new Error('IDEMPOTENCY_CONFLICT');
      if (conversation.archivedAt) throw new Error('CONVERSATION_ARCHIVED');
      if (conversation.deletedAt) throw new Error('CONVERSATION_DELETED');
      if (conversation.isTemporary) throw new Error('TEMPORARY_MODE_UNAVAILABLE');
      if (conversation.expiresAt && Date.parse(conversation.expiresAt) <= Date.now()) throw new Error('CONVERSATION_EXPIRED');
      if (conversation.mode !== 'engineering') throw new Error('CONVERSATION_NOT_ENGINEERING');
      if (message.content.length > MAX_TASK_OBJECTIVE_LENGTH) throw new Error('TASK_OBJECTIVE_TOO_LONG');

      const now = new Date().toISOString();
      const task: Task = {
        id: randomUUID(), projectId, objective: message.content, state: 'queued', revision: 0,
        evidence: null, createdAt: now, updatedAt: now
      };
      this.db.prepare('INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?,?)')
        .run(task.id, projectId, task.objective, task.state, task.revision, null, idempotencyKey, now, now);
      this.db.prepare(`INSERT INTO conversation_tasks(task_id,conversation_id,message_id,created_at)
        VALUES(?,?,?,?)`).run(task.id, conversationId, messageId, now);
      this.event(projectId, 'task.created', { id: task.id, state: task.state });
      this.event(projectId, 'conversation.task-linked', { conversationId, messageId, taskId: task.id });
      return this.getTask(projectId, task.id)!;
    });
  }

  claimNextTaskLease(projectId: string): { task: Task; leaseId: string } | undefined {
    return this.claimQueuedTaskLease(projectId);
  }

  claimTaskRunLease(projectId: string, taskId: string, options: { background?: boolean; backgroundInstanceId?: string; workspaceIdentity?: WorkspaceDirectoryIdentity } = {}): { task: Task; leaseId: string } | undefined {
    const required = this.getTaskWorkspaceRequirement(projectId, taskId);
    if (required?.inherited && (!options.workspaceIdentity || !sameWorkspaceDirectoryIdentity(required, options.workspaceIdentity))) {
      throw new Error('TASK_FOLLOW_UP_WORKSPACE_REQUIRED');
    }
    return this.claimQueuedTaskLease(projectId, taskId, false, options.background === true, options.backgroundInstanceId);
  }

  claimAgentSupervisorTaskLease(projectId: string, runId: string, taskId: string): { task: Task; leaseId: string } | undefined {
    return this.transaction(() => {
      const now = new Date();
      const supervisor = this.db.prepare(`SELECT 1 FROM agent_supervisor_runs r JOIN agent_supervisor_run_children c
        ON c.run_id=r.id AND c.project_id=r.project_id AND c.parent_task_id=r.parent_task_id
        WHERE r.id=? AND r.project_id=? AND r.state='running' AND r.owner_id=? AND r.lease_expires_at>?
          AND r.deadline_at>? AND c.child_task_id=? AND c.dispatch_state='running'
          AND NOT EXISTS (SELECT 1 FROM task_workspace_bindings b WHERE b.project_id=c.project_id AND b.task_id=c.child_task_id)
          AND NOT EXISTS (SELECT 1 FROM task_workspace_requirements w WHERE w.project_id=c.project_id AND w.task_id=c.child_task_id AND w.parent_task_id IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM tool_effects e WHERE e.project_id=c.project_id AND e.task_id=c.child_task_id
            AND e.state IN ('pending','uncertain'))`).get(runId, projectId, this.terminalSessionOwnerId,
              now.toISOString(), now.toISOString(), taskId);
      if (!supervisor) return undefined;
      return this.claimQueuedTaskLeaseInTransaction(projectId, taskId, true);
    });
  }

  private claimQueuedTaskLease(projectId: string, taskId?: string, supervisorClaim = false, backgroundClaim = false, backgroundInstanceId?: string): { task: Task; leaseId: string } | undefined {
    return this.transaction(() => this.claimQueuedTaskLeaseInTransaction(projectId, taskId, supervisorClaim, backgroundClaim, backgroundInstanceId));
  }

  private claimQueuedTaskLeaseInTransaction(projectId: string, taskId?: string, supervisorClaim = false, backgroundClaim = false, backgroundInstanceId?: string): { task: Task; leaseId: string } | undefined {
      if (backgroundClaim && !backgroundInstanceId) return undefined;
      let queued: { id: string; revision: number } | undefined;
      if (taskId) {
        queued = this.db.prepare(`SELECT t.id,t.revision FROM tasks t WHERE t.project_id=? AND t.id=? AND t.state='queued'
          AND NOT EXISTS (SELECT 1 FROM personal_agent_tasks pat JOIN personal_agents pa
            ON pa.project_id=pat.project_id AND pa.id=pat.agent_id
            WHERE pat.project_id=t.project_id AND pat.task_id=t.id AND pa.state<>'active')
          AND (?=0 OR EXISTS (SELECT 1 FROM personal_agent_tasks bg JOIN personal_agents ba
            ON ba.project_id=bg.project_id AND ba.id=bg.agent_id
            JOIN personal_agent_daemon_settings ds ON ds.id=1 AND ds.enabled=1
            WHERE bg.project_id=t.project_id AND bg.task_id=t.id AND bg.background_allowed=1
              AND ba.state='active' AND ba.privacy='local-only'
              AND json_extract(bg.profile_snapshot_json,'$.privacy')='local-only'))
          AND (?=0 OR EXISTS (SELECT 1 FROM personal_agent_daemon_runtime dr WHERE dr.id=1 AND dr.status='running'
            AND dr.lease_expires_at>? AND dr.active_task_id IS NULL AND dr.instance_id=?))
          AND (?=0 OR NOT EXISTS (SELECT 1 FROM task_workspace_bindings b WHERE b.project_id=t.project_id AND b.task_id=t.id))
          AND NOT EXISTS (SELECT 1 FROM tool_effects e WHERE e.project_id=t.project_id AND e.task_id=t.id
            AND e.state IN ('pending','uncertain'))
          AND (?=1 OR NOT EXISTS (SELECT 1 FROM agent_supervisor_run_children c JOIN agent_supervisor_runs r
            ON r.id=c.run_id AND r.project_id=c.project_id AND r.parent_task_id=c.parent_task_id
            WHERE c.project_id=t.project_id AND c.child_task_id=t.id AND c.dispatch_state IN ('queued','running')
              AND r.state IN ('queued','running','cancelling')))`)
          .get(projectId, taskId, backgroundClaim ? 1 : 0, backgroundClaim ? 1 : 0, new Date().toISOString(), backgroundInstanceId ?? null,
            backgroundClaim ? 1 : 0, supervisorClaim ? 1 : 0) as { id: string; revision: number } | undefined;
      } else {
        queued = this.db.prepare(`SELECT t.id,t.revision FROM tasks t WHERE t.project_id=? AND t.state='queued'
          AND NOT EXISTS (SELECT 1 FROM task_workspace_requirements r WHERE r.project_id=t.project_id AND r.task_id=t.id AND r.parent_task_id IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM personal_agent_tasks pat JOIN personal_agents pa
            ON pa.project_id=pat.project_id AND pa.id=pat.agent_id
            WHERE pat.project_id=t.project_id AND pat.task_id=t.id AND pa.state<>'active')
          AND NOT EXISTS (SELECT 1 FROM tool_effects e WHERE e.project_id=t.project_id AND e.task_id=t.id
            AND e.state IN ('pending','uncertain'))
          AND NOT EXISTS (SELECT 1 FROM agent_supervisor_run_children c JOIN agent_supervisor_runs r
            ON r.id=c.run_id AND r.project_id=c.project_id AND r.parent_task_id=c.parent_task_id
            WHERE c.project_id=t.project_id AND c.child_task_id=t.id AND c.dispatch_state IN ('queued','running')
              AND r.state IN ('queued','running','cancelling')) ORDER BY t.created_at,t.id LIMIT 1`)
          .get(projectId) as { id: string; revision: number } | undefined;
      }
      if (!queued) return undefined;
      const assignmentAttempt = this.db.prepare(`SELECT a.id,c.attempt_count AS attemptCount
        FROM agent_assignments a LEFT JOIN agent_assignment_attempt_counters c ON c.assignment_id=a.id
        WHERE a.project_id=? AND a.child_task_id=?`).get(projectId, queued.id) as
        { id: string; attemptCount: number | null } | undefined;
      if (assignmentAttempt && assignmentAttempt.attemptCount === null) throw new Error('AGENT_ASSIGNMENT_ATTEMPT_COUNTER_CORRUPT');
      if (assignmentAttempt && assignmentAttempt.attemptCount! >= MAX_AGENT_ASSIGNMENT_ATTEMPTS) return undefined;
      const now = new Date();
      const changed = this.db.prepare("UPDATE tasks SET state='running',revision=revision+1,updated_at=? WHERE id=? AND project_id=? AND state='queued' AND revision=?")
        .run(now.toISOString(), queued.id, projectId, queued.revision);
      if (changed.changes !== 1) return undefined;
      if (assignmentAttempt) {
        const attempt = this.db.prepare(`UPDATE agent_assignment_attempt_counters SET attempt_count=attempt_count+1
          WHERE assignment_id=? AND attempt_count=? AND attempt_count<?`)
          .run(assignmentAttempt.id, assignmentAttempt.attemptCount, MAX_AGENT_ASSIGNMENT_ATTEMPTS);
        if (attempt.changes !== 1) throw new Error('AGENT_ASSIGNMENT_ATTEMPTS_EXHAUSTED');
      }
      const leaseId = randomUUID();
      this.db.prepare('INSERT INTO task_run_leases(task_id,project_id,owner_id,lease_id,expires_at,updated_at) VALUES(?,?,?,?,?,?)')
        .run(queued.id, projectId, this.terminalSessionOwnerId, leaseId,
          new Date(now.getTime() + TASK_RUN_LEASE_MS).toISOString(), now.toISOString());
      if (backgroundClaim) {
        const active = this.db.prepare(`UPDATE personal_agent_daemon_runtime SET active_project_id=?,active_task_id=?,active_lease_id=?,updated_at=?
          WHERE id=1 AND status='running' AND lease_expires_at>? AND active_task_id IS NULL AND instance_id=?`)
          .run(projectId, queued.id, leaseId, now.toISOString(), now.toISOString(), backgroundInstanceId!);
        if (active.changes !== 1) throw new Error('BACKGROUND_DAEMON_OWNERSHIP_LOST');
      }
      this.event(projectId, 'task.transitioned', { id: queued.id, from: 'queued', to: 'running', revision: queued.revision + 1 });
      return { task: this.getTask(projectId, queued.id)!, leaseId };
  }

  claimNextTask(projectId: string): Task | undefined {
    return this.claimNextTaskLease(projectId)?.task;
  }

  renewTaskRunLease(projectId: string, taskId: string, leaseId: string): boolean {
    const now = new Date();
    return this.db.prepare(`UPDATE task_run_leases SET expires_at=?,updated_at=? WHERE project_id=? AND task_id=?
      AND owner_id=? AND lease_id=? AND expires_at>? AND EXISTS
      (SELECT 1 FROM tasks WHERE id=? AND project_id=? AND state='running')`)
      .run(new Date(now.getTime() + TASK_RUN_LEASE_MS).toISOString(), now.toISOString(), projectId, taskId,
        this.terminalSessionOwnerId, leaseId, now.toISOString(), taskId, projectId).changes === 1;
  }

  releaseTaskRunLease(projectId: string, taskId: string, leaseId: string): boolean {
    return this.transaction(() => {
      const released = this.db.prepare('DELETE FROM task_run_leases WHERE project_id=? AND task_id=? AND owner_id=? AND lease_id=?')
        .run(projectId, taskId, this.terminalSessionOwnerId, leaseId).changes === 1;
      if (released) this.db.prepare(`UPDATE personal_agent_daemon_runtime SET active_project_id=NULL,active_task_id=NULL,active_lease_id=NULL,updated_at=?
        WHERE id=1 AND active_project_id=? AND active_task_id=? AND active_lease_id=?`)
        .run(new Date().toISOString(), projectId, taskId, leaseId);
      return released;
    });
  }

  getTask(projectId: string, id: string): Task | undefined {
    const row = this.db.prepare(`SELECT t.id,t.project_id AS projectId,t.objective,t.state,t.revision,t.evidence,
      t.created_at AS createdAt,t.updated_at AS updatedAt,ct.conversation_id AS conversationId,ct.message_id AS sourceMessageId,
      EXISTS(SELECT 1 FROM task_workspace_requirements r WHERE r.project_id=t.project_id AND r.task_id=t.id AND r.parent_task_id IS NOT NULL) AS inheritedWorkspace
      FROM tasks t LEFT JOIN conversation_tasks ct ON ct.task_id=t.id WHERE t.project_id=? AND t.id=?`)
      .get(projectId, id) as TaskRow | undefined;
    return row ? this.attachTaskWorkspaceClaims(mapTaskRow(row)) : undefined;
  }

  getTaskReviewMode(projectId: string, taskId: string): TaskReviewMode {
    if (this.hasTaskWorkspaceBinding(projectId, taskId)) return 'workspace-evidence';
    if (this.isAgentAssignmentChildTask(projectId, taskId)) return 'specialist-assignment';
    if (this.isAgentSupervisorManagedTask(projectId, taskId)) return 'managed-review';
    if (this.isPersonalAgentTask(projectId, taskId)) return 'personal-agent-report';
    return 'workspace-evidence';
  }

  recordPersonalAgentReportReview(projectId: string, taskId: string, expectedRevision: number,
    decision: 'accept' | 'reject', evidence: string): Task {
    if ((decision !== 'accept' && decision !== 'reject') || typeof evidence !== 'string' || evidence.trim().length < 20 || evidence.length > 10_000) {
      throw new Error('INVALID_HUMAN_REVIEW');
    }
    return this.transaction(() => {
      const current = this.getTask(projectId, taskId);
      if (!current) throw new Error('TASK_NOT_FOUND');
      if (current.revision !== expectedRevision) throw new Error('REVISION_CONFLICT');
      if (current.reviewMode !== 'personal-agent-report') throw new Error('INVALID_HUMAN_REVIEW');
      if (current.state !== 'verifying') throw new Error('TASK_NOT_VERIFYING');
      const report = current.evidence?.trim();
      if (!report) throw new Error('PERSONAL_AGENT_REPORT_MISSING');
      if (report.length > 10_000) throw new Error('PERSONAL_AGENT_REPORT_INVALID');
      const reviewNote = evidence.trim();
      const reviewedEvidence = decision === 'accept'
        ? `verified: human-reviewed personal-agent report\n\nAgent report:\n${report}\n\nReviewer note:\n${reviewNote}`
        : `Independent human review requested\n\nAgent report:\n${report}\n\nReviewer note:\n${reviewNote}`;
      if (reviewedEvidence.length > MAX_HUMAN_REVIEWED_REPORT_LENGTH) throw new Error('INVALID_HUMAN_REVIEW');
      const reviewed = this.transitionTaskInTransaction(projectId, taskId, current.revision,
        decision === 'accept' ? 'completed' : 'blocked', reviewedEvidence, 'personal-agent-review');
      this.event(projectId, 'task.human-reviewed', {
        taskId, reviewMode: 'personal-agent-report', decision,
        evidenceSha256: createHash('sha256').update(evidence.trim()).digest('hex'), evidenceCharacters: evidence.trim().length
      });
      return reviewed;
    });
  }

  isPersonalAgentTask(projectId: string, taskId: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM personal_agent_tasks WHERE project_id=? AND task_id=?').get(projectId, taskId);
  }

  private hasTaskWorkspaceBinding(projectId: string, taskId: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM task_workspace_bindings WHERE project_id=? AND task_id=?').get(projectId, taskId);
  }

  private isAgentSupervisorManagedTask(projectId: string, taskId: string): boolean {
    return !!this.db.prepare(`SELECT 1 FROM agent_supervisor_runs r WHERE r.project_id=?
      AND r.state IN ('queued','running','cancelling','needs-review')
      AND (r.parent_task_id=? OR EXISTS (SELECT 1 FROM agent_supervisor_run_children c
        WHERE c.project_id=r.project_id AND c.parent_task_id=r.parent_task_id AND c.run_id=r.id AND c.child_task_id=?))
      LIMIT 1`).get(projectId, taskId, taskId);
  }

  setTaskWorkspaceIdentity(projectId: string, taskId: string, identity: WorkspaceDirectoryIdentity,
    execution?: { engine: 'native' | 'codex-app-server'; privacy: 'local-only' | 'cloud-assisted' }): void {
    const task = this.getTask(projectId, taskId);
    if (!task) throw new Error('TASK_NOT_FOUND');
    if (task.state !== 'running') throw new Error('TASK_NOT_RUNNING');
    if (!identity || typeof identity.path !== 'string' || !isAbsolute(identity.path) || identity.path.length > 4096 || identity.path.includes('\0') ||
        typeof identity.device !== 'string' || !/^\d{1,64}$/.test(identity.device) ||
        typeof identity.inode !== 'string' || !/^\d{1,64}$/.test(identity.inode)) throw new Error('INVALID_WORKSPACE_IDENTITY');
    const requirement = this.getTaskWorkspaceRequirement(projectId, taskId);
    if (requirement && !sameWorkspaceDirectoryIdentity(requirement, identity)) throw new Error('TASK_WORKSPACE_IDENTITY_MISMATCH');
    const existing = this.getTaskWorkspaceIdentity(projectId, taskId);
    if (existing) {
      if (existing.path !== identity.path || existing.device !== identity.device || existing.inode !== identity.inode) {
        throw new Error('TASK_WORKSPACE_IDENTITY_CONFLICT');
      }
    }
    if (execution && (!['native', 'codex-app-server'].includes(execution.engine) ||
        !['local-only', 'cloud-assisted'].includes(execution.privacy))) throw new Error('INVALID_EXECUTION_CONTEXT');
    this.transaction(() => {
      this.db.prepare(`INSERT OR IGNORE INTO task_workspace_requirements(task_id,project_id,workspace_path,device_id,inode_id)
        VALUES(?,?,?,?,?)`).run(taskId, projectId, identity.path, identity.device, identity.inode);
      if (!existing) this.db.prepare(`INSERT INTO task_workspace_bindings(task_id,project_id,workspace_path,device_id,inode_id,created_at)
        VALUES(?,?,?,?,?,?)`).run(taskId, projectId, identity.path, identity.device, identity.inode, new Date().toISOString());
      if (execution) this.event(projectId, 'task.execution-bound', {
        taskId, location: 'local', os: process.platform, architecture: process.arch,
        engine: execution.engine, privacy: execution.privacy
      });
    });
  }

  getTaskWorkspaceIdentity(projectId: string, taskId: string): WorkspaceDirectoryIdentity | undefined {
    const row = this.db.prepare(`SELECT workspace_path AS path,device_id AS device,inode_id AS inode
      FROM task_workspace_bindings WHERE project_id=? AND task_id=?`).get(projectId, taskId) as WorkspaceDirectoryIdentity | undefined;
    if (!row || typeof row.path !== 'string' || !isAbsolute(row.path) || row.path.length > 4096 || row.path.includes('\0') ||
        typeof row.device !== 'string' || !/^\d{1,64}$/.test(row.device) ||
        typeof row.inode !== 'string' || !/^\d{1,64}$/.test(row.inode)) return undefined;
    return row;
  }

  /** Retained after execution bindings are released. Only follow-ups require
   * an explicit match before dispatch, and the identity never grants access. */
  getTaskWorkspaceRequirement(projectId: string, taskId: string): (WorkspaceDirectoryIdentity & { inherited: boolean }) | undefined {
    const row = this.db.prepare(`SELECT workspace_path AS path,device_id AS device,inode_id AS inode,
      parent_task_id IS NOT NULL AS inherited FROM task_workspace_requirements WHERE project_id=? AND task_id=?`)
      .get(projectId, taskId) as (WorkspaceDirectoryIdentity & { inherited: number }) | undefined;
    if (!row) return undefined;
    // Older completed tasks may have released their original binding before
    // migration. An unknown inherited identity must never authorize execution.
    if (!isWorkspaceDirectoryIdentity(row)) return { path: '', device: '', inode: '', inherited: true };
    return { path: row.path, device: row.device, inode: row.inode, inherited: row.inherited === 1 };
  }

  createCodexRun(projectId: string, taskId: string, workspaceIdentity: WorkspaceDirectoryIdentity): CodexRun {
    return this.transaction(() => {
      const task = this.getTask(projectId, taskId);
      if (!task) throw new Error('TASK_NOT_FOUND');
      if (task.state !== 'running') throw new Error('TASK_NOT_RUNNING');
      const persistedIdentity = this.getTaskWorkspaceIdentity(projectId, taskId);
      if (!persistedIdentity) throw new Error('TASK_WORKSPACE_IDENTITY_NOT_FOUND');
      if (!isWorkspaceDirectoryIdentity(workspaceIdentity) || !sameWorkspaceDirectoryIdentity(persistedIdentity, workspaceIdentity)) {
        throw new Error('TASK_WORKSPACE_IDENTITY_MISMATCH');
      }
      const active = this.db.prepare(`SELECT 1 FROM codex_runs WHERE project_id=? AND task_id=?
        AND state IN ('starting','thread-started','turn-starting','running','unknown') LIMIT 1`).get(projectId, taskId);
      if (active) throw new Error('CODEX_RUN_ALREADY_ACTIVE');
      const attemptRow = this.db.prepare('SELECT COALESCE(MAX(attempt),0) AS attempt FROM codex_runs WHERE project_id=? AND task_id=?')
        .get(projectId, taskId) as { attempt: number };
      const attempt = Number(attemptRow.attempt) + 1;
      if (!Number.isSafeInteger(attempt) || attempt < 1 || attempt > MAX_CODEX_RUN_ATTEMPT) throw new Error('CODEX_RUN_ATTEMPTS_EXHAUSTED');
      const now = new Date().toISOString();
      const run: CodexRun = {
        id: randomUUID(), projectId, taskId, attempt, privacy: 'cloud-assisted',
        workspaceFingerprint: workspaceIdentityFingerprint(persistedIdentity),
        threadId: null, turnId: null, state: 'starting', errorCode: null, createdAt: now, updatedAt: now
      };
      this.db.prepare(`INSERT INTO codex_runs(id,project_id,task_id,attempt,privacy,workspace_fingerprint,thread_id,turn_id,state,error_code,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(run.id, run.projectId, run.taskId, run.attempt, run.privacy,
        run.workspaceFingerprint, run.threadId, run.turnId, run.state, run.errorCode, run.createdAt, run.updatedAt);
      this.event(projectId, 'codex.run-state', { runId: run.id, taskId, attempt, state: run.state });
      return run;
    });
  }

  updateCodexRun(projectId: string, taskId: string, runId: string, state: CodexRunState, updates: CodexRunUpdate = {}): CodexRun {
    if (!codexRunStates.includes(state)) throw new Error('INVALID_CODEX_RUN_STATE');
    if (!updates || typeof updates !== 'object' || Array.isArray(updates)) throw new Error('INVALID_CODEX_RUN_UPDATE');
    const updateRecord = updates as Record<string, unknown>;
    if (Object.keys(updateRecord).some(key => !['threadId', 'turnId', 'errorCode'].includes(key))) throw new Error('INVALID_CODEX_RUN_UPDATE');
    if (updateRecord.threadId !== undefined && !validCodexOpaqueId(updateRecord.threadId)) throw new Error('INVALID_CODEX_THREAD_ID');
    if (updateRecord.turnId !== undefined && !validCodexOpaqueId(updateRecord.turnId)) throw new Error('INVALID_CODEX_TURN_ID');
    if (updateRecord.errorCode !== undefined && (!validCodexErrorCode(updateRecord.errorCode) || (state !== 'failed' && state !== 'unknown'))) {
      throw new Error('INVALID_CODEX_RUN_ERROR_CODE');
    }
    if (!validCodexOpaqueId(runId)) throw new Error('INVALID_CODEX_RUN_ID');

    return this.transaction(() => {
      const task = this.getTask(projectId, taskId);
      if (!task) throw new Error('TASK_NOT_FOUND');
      if (task.state !== 'running') throw new Error('TASK_NOT_RUNNING');
      const row = this.getCodexRun(projectId, taskId, runId);
      if (!row) throw new Error('CODEX_RUN_NOT_FOUND');
      const persistedIdentity = this.getTaskWorkspaceIdentity(projectId, taskId);
      if (!persistedIdentity || workspaceIdentityFingerprint(persistedIdentity) !== row.workspaceFingerprint) {
        throw new Error('CODEX_RUN_WORKSPACE_IDENTITY_MISMATCH');
      }
      if (state !== row.state && !codexRunTransitions[row.state].includes(state)) throw new Error('INVALID_CODEX_RUN_TRANSITION');

      const threadId = updateRecord.threadId === undefined ? row.threadId : updateRecord.threadId as string;
      const turnId = updateRecord.turnId === undefined ? row.turnId : updateRecord.turnId as string;
      if (row.threadId !== null && updateRecord.threadId !== undefined && row.threadId !== threadId) throw new Error('CODEX_THREAD_ID_CONFLICT');
      if (row.turnId !== null && updateRecord.turnId !== undefined && row.turnId !== turnId) throw new Error('CODEX_TURN_ID_CONFLICT');
      if ((state === 'thread-started' || state === 'turn-starting' || state === 'running' || state === 'completed') && !threadId) {
        throw new Error('CODEX_THREAD_ID_REQUIRED');
      }
      if ((state === 'running' || state === 'completed') && !turnId) throw new Error('CODEX_TURN_ID_REQUIRED');
      const errorCode = updateRecord.errorCode === undefined
        ? (state === row.state ? row.errorCode : null)
        : updateRecord.errorCode as string;
      if (state !== row.state && state !== 'failed' && state !== 'unknown' && updateRecord.errorCode !== undefined) {
        throw new Error('INVALID_CODEX_RUN_ERROR_CODE');
      }
      if (state === row.state && threadId === row.threadId && turnId === row.turnId && errorCode === row.errorCode) return mapCodexRunRow(row);

      const updatedAt = new Date().toISOString();
      const result = this.db.prepare(`UPDATE codex_runs SET thread_id=?,turn_id=?,state=?,error_code=?,updated_at=?
        WHERE id=? AND project_id=? AND task_id=?`).run(threadId, turnId, state, errorCode, updatedAt, runId, projectId, taskId);
      if (result.changes !== 1) throw new Error('CODEX_RUN_NOT_FOUND');
      if (state !== row.state) this.event(projectId, 'codex.run-state', {
        runId, taskId, attempt: row.attempt, state, ...(errorCode ? { errorCode } : {})
      });
      return { ...row, threadId, turnId, state, errorCode, updatedAt };
    });
  }

  recordCodexApprovalDeclined(projectId: string, taskId: string, runId: string): void {
    if (!validCodexOpaqueId(runId)) throw new Error('INVALID_CODEX_RUN_ID');
    this.transaction(() => {
      const task = this.getTask(projectId, taskId);
      if (!task) throw new Error('TASK_NOT_FOUND');
      if (task.state !== 'running') throw new Error('TASK_NOT_RUNNING');
      const run = this.getCodexRun(projectId, taskId, runId);
      if (!run) throw new Error('CODEX_RUN_NOT_FOUND');
      const persistedIdentity = this.getTaskWorkspaceIdentity(projectId, taskId);
      if (!persistedIdentity || workspaceIdentityFingerprint(persistedIdentity) !== run.workspaceFingerprint) {
        throw new Error('CODEX_RUN_WORKSPACE_IDENTITY_MISMATCH');
      }
      if (run.state !== 'turn-starting' && run.state !== 'running') throw new Error('CODEX_RUN_NOT_ACTIVE');
      this.event(projectId, 'codex.approval-declined', { runId, taskId, attempt: run.attempt });
    });
  }

  listCodexRuns(projectId: string, taskId: string): CodexRun[] {
    const rows = this.db.prepare(`SELECT id,project_id AS projectId,task_id AS taskId,attempt,privacy,
      workspace_fingerprint AS workspaceFingerprint,thread_id AS threadId,turn_id AS turnId,state,error_code AS errorCode,
      created_at AS createdAt,updated_at AS updatedAt FROM codex_runs WHERE project_id=? AND task_id=? ORDER BY attempt,id`)
      .all(projectId, taskId) as CodexRunRow[];
    return rows.map(mapCodexRunRow);
  }

  private getCodexRun(projectId: string, taskId: string, runId: string): CodexRunRow | undefined {
    return this.db.prepare(`SELECT id,project_id AS projectId,task_id AS taskId,attempt,privacy,
      workspace_fingerprint AS workspaceFingerprint,thread_id AS threadId,turn_id AS turnId,state,error_code AS errorCode,
      created_at AS createdAt,updated_at AS updatedAt FROM codex_runs WHERE project_id=? AND task_id=? AND id=?`)
      .get(projectId, taskId, runId) as CodexRunRow | undefined;
  }

  setTaskWorkspaceCompletionEvidence(projectId: string, taskId: string, evidence: string, claims: WorkspaceReadClaim[] = []): void {
    if (!this.getTaskWorkspaceIdentity(projectId, taskId)) throw new Error('TASK_WORKSPACE_IDENTITY_NOT_FOUND');
    const task = this.getTask(projectId, taskId);
    if (task?.state !== 'running') throw new Error('TASK_NOT_RUNNING');
    if (typeof evidence !== 'string' || evidence.length > 32_768 || evidence.includes('\0')) throw new Error('INVALID_WORKSPACE_VERIFICATION_EVIDENCE');
    if (!Value.Check(workspaceReadClaimsSchema, claims)) throw new Error('INVALID_WORKSPACE_VERIFICATION_CLAIMS');
    const normalizedClaims = [...new Map(claims.map(claim => [
      `${claim.path}\0${claim.sha256.toLowerCase()}`, { kind: claim.kind, path: claim.path, sha256: claim.sha256.toLowerCase() }
    ])).values()].sort((left, right) => left.path.localeCompare(right.path) || left.sha256.localeCompare(right.sha256));
    const claimsJson = JSON.stringify(normalizedClaims);
    if (claimsJson.length > 32_000) throw new Error('INVALID_WORKSPACE_VERIFICATION_CLAIMS');
    const result = this.db.prepare(`UPDATE task_workspace_bindings SET completion_evidence=?,completion_claims_json=? WHERE project_id=? AND task_id=?`)
      .run(evidence, claimsJson, projectId, taskId);
    if (result.changes !== 1) throw new Error('TASK_WORKSPACE_IDENTITY_NOT_FOUND');
  }

  getTaskWorkspaceCompletionEvidence(projectId: string, taskId: string): string | undefined {
    const row = this.db.prepare(`SELECT completion_evidence AS evidence FROM task_workspace_bindings WHERE project_id=? AND task_id=?`)
      .get(projectId, taskId) as { evidence: string | null } | undefined;
    return typeof row?.evidence === 'string' ? row.evidence : undefined;
  }

  getTaskWorkspaceCompletionClaims(projectId: string, taskId: string): WorkspaceReadClaim[] {
    const row = this.db.prepare(`SELECT completion_claims_json AS claimsJson FROM task_workspace_bindings WHERE project_id=? AND task_id=?`)
      .get(projectId, taskId) as { claimsJson: string } | undefined;
    if (!row) return [];
    let claims: unknown;
    try { claims = JSON.parse(row.claimsJson); } catch { throw new Error('WORKSPACE_VERIFICATION_CLAIMS_CORRUPT'); }
    if (!Value.Check(workspaceReadClaimsSchema, claims)) throw new Error('WORKSPACE_VERIFICATION_CLAIMS_CORRUPT');
    if (!claims.length) return [];
    // Keep the original read evidence intact. A human-approved, successfully
    // applied patch can advance that evidence only along an exact hash chain
    // belonging to this task and project. The verifier still independently
    // reads the live file and checks the resulting hash before completion.
    const patches = this.db.prepare(`SELECT p.path,p.original_sha256 AS originalSha256,p.updated_sha256 AS updatedSha256,
      p.old_content AS oldContent,p.new_content AS newContent,(
        SELECT MAX(e.sequence) FROM events e WHERE e.scope_id=p.project_id
          AND json_extract(e.payload,'$.id')=p.id AND (e.type='patch.applied' OR
            (e.type='patch.reconciled' AND json_extract(e.payload,'$.state')='applied'))
      ) AS appliedSequence FROM patch_proposals p
      WHERE p.project_id=? AND p.task_id=? AND p.state='applied' LIMIT 101`)
      .all(projectId, taskId) as Array<{ path: string; originalSha256: string; updatedSha256: string; oldContent: string; newContent: string; appliedSequence: number | null }>;
    if (patches.length > 100) throw new Error('WORKSPACE_VERIFICATION_CLAIMS_CORRUPT');
    const normalized = new Map<string, WorkspaceReadClaim>();
    for (const claim of claims) {
      const path = claim.path.replaceAll('\\', '/');
      let sha256 = claim.sha256.toLowerCase();
      const matchingPath = patches.filter(patch => patch.path.replaceAll('\\', '/') === path);
      if (matchingPath.some(patch => patch.appliedSequence === null)) throw new Error('WORKSPACE_VERIFICATION_CLAIMS_CORRUPT');
      for (const patch of matchingPath.sort((a, b) => a.appliedSequence! - b.appliedSequence!)) {
        if (patch.originalSha256 !== sha256) continue;
        if (!/^[a-f0-9]{64}$/u.test(patch.updatedSha256) ||
            createHash('sha256').update(patch.oldContent, 'utf8').digest('hex') !== patch.originalSha256 ||
            createHash('sha256').update(patch.newContent, 'utf8').digest('hex') !== patch.updatedSha256) {
          throw new Error('WORKSPACE_VERIFICATION_CLAIMS_CORRUPT');
        }
        sha256 = patch.updatedSha256;
      }
      const effective = { kind: claim.kind, path, sha256 };
      normalized.set(`${path}\0${sha256}`, effective);
    }
    return [...normalized.values()].sort((a, b) => a.path.localeCompare(b.path) || a.sha256.localeCompare(b.sha256));
  }

  deleteTaskWorkspaceIdentity(projectId: string, taskId: string): void {
    this.db.prepare('DELETE FROM task_workspace_bindings WHERE project_id=? AND task_id=?').run(projectId, taskId);
  }

  listTasks(projectId: string): Task[] {
    const rows = this.db.prepare(`SELECT t.id,t.project_id AS projectId,t.objective,t.state,t.revision,t.evidence,
      t.created_at AS createdAt,t.updated_at AS updatedAt,ct.conversation_id AS conversationId,ct.message_id AS sourceMessageId,
      EXISTS(SELECT 1 FROM task_workspace_requirements r WHERE r.project_id=t.project_id AND r.task_id=t.id AND r.parent_task_id IS NOT NULL) AS inheritedWorkspace
      FROM tasks t LEFT JOIN conversation_tasks ct ON ct.task_id=t.id WHERE t.project_id=? ORDER BY t.created_at DESC`)
      .all(projectId) as TaskRow[];
    return rows.map(row => this.attachTaskWorkspaceClaims(mapTaskRow(row)));
  }

  private attachTaskWorkspaceClaims(task: Task): Task {
    if (task.state !== 'verifying' && task.state !== 'blocked') return task;
    const workspaceClaims = this.getTaskWorkspaceCompletionClaims(task.projectId, task.id);
    const reviewMode = this.getTaskReviewMode(task.projectId, task.id);
    return { ...task, reviewMode, ...(workspaceClaims.length ? { workspaceClaims } : {}) };
  }

  transitionTask(projectId: string, id: string, expectedRevision: number, nextState: TaskState, evidence?: string | null): Task {
    return this.transaction(() => this.transitionTaskInTransaction(projectId, id, expectedRevision, nextState, evidence));
  }

  /** Commit a verifier's result and the completion transition in the same transaction. */
  completeTaskAfterVerification(projectId: string, id: string, expectedRevision: number, evidence: string,
    method: 'workspace' | 'specialist-review', review?: import('./workspace-review-gate.js').WorkspaceReviewAcknowledgment,
    attestation?: WorkspaceVerificationAttestation): Task {
    if (method !== 'workspace' && method !== 'specialist-review') throw new Error('VERIFICATION_REQUIRED');
    return this.transaction(() => {
      if (this.hasUnresolvedWorkspacePatches(projectId, id)) {
        throw new Error('WORKSPACE_PATCH_REVIEW_REQUIRED');
      }
      if (method === 'workspace' && !attestation) throw new Error('INVALID_VERIFICATION_ATTESTATION');
      if (attestation) {
        const claims = this.getTaskWorkspaceCompletionClaims(projectId, id);
        const entries = this.workspaceEvidence(projectId, id).filter(entry => attestation.evidenceIds?.includes(entry.id));
        const build = entries.find(entry => entry.kind === 'build'), test = entries.find(entry => entry.kind === 'test');
        const lint = entries.find(entry => entry.kind === 'lint');
        if (method !== 'workspace' || !validWorkspaceVerificationAttestation(attestation) ||
            attestation.claimsSha256 !== workspaceClaimsDigest(claims) ||
            (attestation.evidenceIds.length === 0 ? !claims.length : ![2, 3].includes(attestation.evidenceIds.length) || entries.length !== attestation.evidenceIds.length ||
              !build?.success || !build.complete || build.sourceFingerprint !== attestation.sourceSha256 ||
              !test?.success || !test.complete || (test.snapshotFingerprint ?? test.sourceFingerprint) !== attestation.testSnapshotSha256 ||
              (attestation.evidenceIds.length === 3 && (!lint?.success || !lint.complete || lint.sourceFingerprint !== attestation.sourceSha256)))) {
          throw new Error('INVALID_VERIFICATION_ATTESTATION');
        }
        const identity = this.getTaskWorkspaceIdentity(projectId, id);
        if (!identity || !consumeWorkspaceVerificationAttestation(attestation, projectId, id, identity)) throw new Error('INVALID_VERIFICATION_ATTESTATION');
      }
      const attestationDigest = attestation ? workspaceAttestationJournalDigest(projectId, id, expectedRevision + 1, attestation) : undefined;
      const result = this.transitionTaskInTransaction(projectId, id, expectedRevision, 'completed', evidence, method, attestationDigest);
      if (attestation) this.event(projectId, 'task.workspace-verification-attested', { taskId: id, completedRevision: result.revision, ...attestation });
      if (review?.acknowledgments.length) this.event(id, 'workspace.review-acknowledged', {
        projectId, reviewFingerprint: review.reviewFingerprint,
        acknowledgments: review.acknowledgments.map(({ path, line, rule, rationale }) => ({ path, line, rule,
          rationaleSha256: createHash('sha256').update(rationale.trim()).digest('hex'), rationaleCharacters: rationale.trim().length }))
      });
      return result;
    });
  }

  hasUnresolvedWorkspacePatches(projectId: string, taskId: string): boolean {
    return !!this.db.prepare(`SELECT 1 FROM patch_proposals WHERE project_id=? AND task_id=?
      AND state IN ('pending','approved','applying','rolling-back') LIMIT 1`).get(projectId, taskId);
  }

  /** Page through the exact proposals that prevent this task from completing.
   * The cursor is a proposal ID scoped to the same task and project. */
  listTaskPatchReviews(projectId: string, taskId: string, limit: number, cursor?: string) {
    if (!this.getTask(projectId, taskId)) throw new Error('TASK_NOT_FOUND');
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error('INVALID_PATCH_CURSOR');
    let after: { createdAt: string; id: string } | undefined;
    if (cursor) {
      after = this.db.prepare('SELECT created_at AS createdAt,id FROM patch_proposals WHERE project_id=? AND task_id=? AND id=?')
        .get(projectId, taskId, cursor) as typeof after;
      if (!after) throw new Error('INVALID_PATCH_CURSOR');
    }
    const rows = this.db.prepare(`SELECT p.id,p.path,p.original_sha256 AS originalSha256,p.updated_sha256 AS updatedSha256,
      p.created_at AS createdAt,p.expires_at AS expiresAt,p.state,
      (SELECT MAX(a.expires_at) FROM approvals a WHERE a.project_id=p.project_id AND a.patch_proposal_id=p.id
        AND a.scope='workspace.write' AND a.revoked_at IS NULL AND a.expires_at>?) AS grantExpiresAt
      FROM patch_proposals p WHERE p.project_id=? AND p.task_id=? AND p.state IN ('pending','approved','applying','rolling-back')
      AND (? IS NULL OR p.created_at>? OR (p.created_at=? AND p.id>?)) ORDER BY p.created_at,p.id LIMIT ?`)
      .all(new Date().toISOString(), projectId, taskId, after?.createdAt ?? null, after?.createdAt ?? null,
        after?.createdAt ?? null, after?.id ?? '', limit + 1) as Array<{ id: string; path: string; originalSha256: string;
          updatedSha256: string; createdAt: string; expiresAt: string; state: ProjectInboxPatchReview['state']; grantExpiresAt: string | null }>;
    const items = rows.slice(0, limit);
    return { items, nextCursor: rows.length > limit ? items[items.length - 1]!.id : null };
  }

  private transitionTaskInTransaction(projectId: string, id: string, expectedRevision: number, nextState: TaskState,
    evidence?: string | null, verificationMethod?: 'workspace' | 'specialist-review' | 'personal-agent-review', attestationDigest?: string): Task {
    const current = this.getTask(projectId, id);
    if (!current) throw new Error('TASK_NOT_FOUND');
    if (current.revision !== expectedRevision) throw new Error('REVISION_CONFLICT');
    if (!transitions[current.state].includes(nextState)) throw new Error('INVALID_TRANSITION');
    if (nextState === 'paused' || (current.state === 'paused' && nextState === 'queued')) {
      const activeParentRun = this.db.prepare(`SELECT 1 FROM agent_supervisor_runs WHERE project_id=? AND parent_task_id=?
        AND state IN ('queued','running','cancelling') LIMIT 1`).get(projectId, id);
      if (this.isAgentAssignmentChildTask(projectId, id) || this.isAgentSupervisorChildReserved(projectId, id) || activeParentRun) {
        throw new Error('TASK_SUPERVISOR_MANAGED');
      }
    }
    if (nextState === 'completed') {
      const personalAgentReview = current.reviewMode === 'personal-agent-report' &&
        evidence?.startsWith('verified: human-reviewed personal-agent report');
      const maxEvidenceLength = personalAgentReview ? MAX_HUMAN_REVIEWED_REPORT_LENGTH : 10_000;
      if (!verificationMethod || current.state !== 'verifying' || !evidence?.startsWith('verified:') || evidence.length > maxEvidenceLength ||
          (verificationMethod === 'personal-agent-review' && !personalAgentReview)) {
        throw new Error('VERIFICATION_REQUIRED');
      }
    }
    const now = new Date().toISOString();
    const result = this.db.prepare('UPDATE tasks SET state=?,revision=revision+1,evidence=?,updated_at=? WHERE id=? AND revision=?')
      .run(nextState, evidence === undefined ? current.evidence : evidence, now, id, expectedRevision);
    if (result.changes !== 1) throw new Error('REVISION_CONFLICT');
    if (current.state === 'running' && nextState !== 'running') {
      const lease = this.db.prepare('SELECT lease_id AS leaseId FROM task_run_leases WHERE project_id=? AND task_id=?')
        .get(projectId, id) as { leaseId: string } | undefined;
      this.db.prepare('DELETE FROM task_run_leases WHERE project_id=? AND task_id=?').run(projectId, id);
      if (lease) this.db.prepare(`UPDATE personal_agent_daemon_runtime SET active_project_id=NULL,active_task_id=NULL,active_lease_id=NULL,updated_at=?
        WHERE id=1 AND active_project_id=? AND active_task_id=? AND active_lease_id=?`)
        .run(now, projectId, id, lease.leaseId);
    }
    if (current.state === 'waiting' && nextState !== 'waiting') {
      const openQuestions = this.db.prepare("SELECT id,revision FROM agent_questions WHERE project_id=? AND task_id=? AND state='open'")
        .all(projectId, id) as Array<{ id: string; revision: number }>;
      const dismissQuestion = this.db.prepare("UPDATE agent_questions SET state='dismissed',revision=revision+1,updated_at=? WHERE id=? AND project_id=? AND task_id=? AND state='open' AND revision=?");
      for (const question of openQuestions) {
        if (dismissQuestion.run(now, question.id, projectId, id, question.revision).changes === 1) {
          this.event(projectId, 'task.question-dismissed', { questionId: question.id, taskId: id, revision: question.revision + 1, reason: 'task-state-changed' });
        }
      }
    }
    if (nextState === 'completed' && verificationMethod && evidence) {
      this.event(projectId, 'task.verification-recorded', {
        taskId: id, method: verificationMethod, verifiedRevision: expectedRevision,
        completedRevision: expectedRevision + 1, evidenceSha256: createHash('sha256').update(evidence).digest('hex'),
        ...(attestationDigest ? { workspaceAttestationSha256: attestationDigest } : {})
      });
    }
    this.event(projectId, 'task.transitioned', { id, from: current.state, to: nextState, revision: expectedRevision + 1 });
    return this.getTask(projectId, id)!;
  }

  getToolEffect(taskId: string, idempotencyKey: string): ToolEffect | undefined {
    return this.db.prepare('SELECT id,project_id AS projectId,task_id AS taskId,tool_id AS toolId,input_hash AS inputHash,idempotency_key AS idempotencyKey,state,result,created_at AS createdAt,updated_at AS updatedAt FROM tool_effects WHERE task_id=? AND idempotency_key=?')
      .get(taskId, idempotencyKey) as ToolEffect | undefined;
  }

  listUnresolvedTaskEffects(projectId: string, taskId: string) {
    const rows = this.db.prepare(`
      SELECT tool_effects.id, tool_effects.tool_id AS toolId, tool_effects.state,
        tool_effects.created_at AS createdAt,tool_effects.updated_at AS updatedAt,
        outbox.state AS deliveryState,COALESCE(outbox.delivery_attempts,0) AS deliveryAttempts,
        (SELECT json_extract(payload,'$.disposition') FROM events
         WHERE scope_id=tool_effects.project_id AND type='tool.reviewed'
           AND json_extract(payload,'$.effectId')=tool_effects.id ORDER BY sequence DESC LIMIT 1) AS disposition
      FROM tool_effects LEFT JOIN tool_effect_outbox outbox ON outbox.effect_id=tool_effects.id
      WHERE tool_effects.project_id=? AND tool_effects.task_id=? AND tool_effects.state IN ('pending','uncertain')
      ORDER BY tool_effects.created_at DESC,tool_effects.id DESC LIMIT 101
    `).all(projectId, taskId) as Array<Pick<ToolEffect, 'id' | 'toolId' | 'state' | 'createdAt' | 'updatedAt'> &
      { deliveryState: ToolEffectOutbox['state'] | null; deliveryAttempts: number; disposition: EffectDisposition | null }>;
    return { effects: rows.slice(0, 100), truncated: rows.length > 100 };
  }

  getTaskPlan(projectId: string, taskId: string) {
    if (!this.getTask(projectId, taskId)) throw new Error('TASK_NOT_FOUND');
    const row = this.db.prepare(`SELECT revision, steps_json AS stepsJson, created_at AS createdAt
      FROM task_plan_revisions WHERE task_id=? ORDER BY revision DESC LIMIT 1`).get(taskId) as
      { revision: number; stepsJson: string; createdAt: string } | undefined;
    return row ? { revision: row.revision, steps: JSON.parse(row.stepsJson) as TaskPlan['steps'], createdAt: row.createdAt } : null;
  }

  saveTaskPlan(projectId: string, taskId: string, expectedRevision: number, plan: unknown,
    options: { reuseCompletedStepIds?: readonly string[] } = {}) {
    const steps = validateTaskPlan(plan);
    const reuse = options.reuseCompletedStepIds ?? [];
    if (!Array.isArray(reuse) || reuse.length > 32 || reuse.length === steps.length ||
      new Set(reuse).size !== reuse.length ||
      reuse.some(id => typeof id !== 'string')) throw new Error('INVALID_PLAN_STEP_REUSE');
    return this.transaction(() => {
      const task = this.getTask(projectId, taskId);
      if (!task) throw new Error('TASK_NOT_FOUND');
      if (!['queued', 'blocked', 'failed'].includes(task.state)) throw new Error('TASK_PLAN_NOT_EDITABLE');
      const current = this.getTaskPlan(projectId, taskId);
      if ((current?.revision ?? 0) !== expectedRevision) throw new Error('TASK_PLAN_REVISION_CONFLICT');
      if (this.db.prepare("SELECT 1 FROM task_plan_step_runs WHERE task_id=? AND state='running'").get(taskId)) {
        throw new Error('TASK_PLAN_NOT_EDITABLE');
      }
      if (current && this.db.prepare(`SELECT 1 FROM tool_effects WHERE project_id=? AND task_id=? AND
        (state='pending' OR (state='uncertain' AND COALESCE((SELECT json_extract(payload,'$.disposition')
          FROM events WHERE scope_id=? AND type='tool.reviewed' AND json_extract(payload,'$.effectId')=tool_effects.id
          ORDER BY sequence DESC LIMIT 1),'inconclusive')='inconclusive')) LIMIT 1`)
        .get(projectId, taskId, projectId)) throw new Error('TASK_PLAN_EFFECT_REVIEW_REQUIRED');
      const priorSteps = new Map(current?.steps.map(step => [step.id, step]) ?? []);
      const nextSteps = new Map(steps.map(step => [step.id, step]));
      const priorCompleted = new Set(current ? (this.db.prepare(`SELECT step_id AS id FROM task_plan_step_runs
        WHERE task_id=? AND plan_revision=? AND state='completed'`).all(taskId, current.revision) as Array<{ id: string }>)
        .map(row => row.id) : []);
      for (const id of reuse) {
        const before = priorSteps.get(id);
        const after = nextSteps.get(id);
        if (!before || !after || !priorCompleted.has(id) || before.objective !== after.objective ||
          before.acceptance !== after.acceptance || (before.specialist ?? 'general') !== (after.specialist ?? 'general') ||
          JSON.stringify(before.acceptanceCheck) !== JSON.stringify(after.acceptanceCheck) ||
          !samePlanStepBudget(before.budget, after.budget) || Boolean(before.milestone) !== Boolean(after.milestone) ||
          Boolean(before.parallelReadOnly) !== Boolean(after.parallelReadOnly) ||
          JSON.stringify(before.dependsOn) !== JSON.stringify(after.dependsOn) ||
          after.dependsOn.some(dependency => !reuse.includes(dependency))) throw new Error('INVALID_PLAN_STEP_REUSE');
      }
      const revision = expectedRevision + 1;
      const createdAt = new Date().toISOString();
      this.db.prepare('INSERT INTO task_plan_revisions(task_id,revision,steps_json,created_at) VALUES(?,?,?,?)')
        .run(taskId, revision, JSON.stringify(steps), createdAt);
      const insertReused = this.db.prepare(`INSERT INTO task_plan_step_runs
        (task_id,plan_revision,step_id,claim_id,state,milestone_evidence_json,reused_from_revision,execution_evidence_json)
        VALUES(?,?,?,?,'completed',?,?,?)`);
      for (const id of reuse) {
        const previous = this.db.prepare(`SELECT milestone_evidence_json AS evidence,execution_evidence_json AS executionEvidence FROM task_plan_step_runs
          WHERE task_id=? AND plan_revision=? AND step_id=?`).get(taskId, expectedRevision, id) as { evidence: string | null; executionEvidence: string | null };
        insertReused.run(taskId, revision, id, randomUUID(), previous.evidence, expectedRevision, previous.executionEvidence);
      }
      this.event(projectId, 'task.plan-saved', { taskId, revision, stepCount: steps.length, reusedStepIds: reuse });
      return { revision, steps, createdAt };
    });
  }

  getTaskPlanReadiness(projectId: string, taskId: string) {
    const plan = this.getTaskPlan(projectId, taskId);
    if (!plan) return null;
    const states = this.db.prepare(`SELECT step_id AS id,state,milestone_evidence_json AS evidence,
      reused_from_revision AS reusedFromRevision FROM task_plan_step_runs WHERE task_id=? AND plan_revision=?`)
      .all(taskId, plan.revision) as Array<{ id: string; state: PlanStepState; evidence: string | null; reusedFromRevision: number | null }>;
    const readiness = classifyPlanSteps({ steps: plan.steps }, new Map(states.map(row => [row.id, row.state])));
    const byId = new Map(states.map(row => [row.id, row]));
    const milestones: PlanMilestone[] = plan.steps.filter(step => step.milestone).map(step => {
      const row = byId.get(step.id);
      let evidence: PlanMilestoneEvidence | null = null;
      if (row?.evidence) {
        let parsed: unknown;
        try { parsed = JSON.parse(row.evidence); } catch { throw new Error('INVALID_PLAN_MILESTONE_EVIDENCE'); }
        if (!parsed || typeof parsed !== 'object' || !('reportSha256' in parsed) || !('checkedFileClaims' in parsed) ||
          typeof parsed.reportSha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(parsed.reportSha256) ||
          !Number.isSafeInteger(parsed.checkedFileClaims) || Number(parsed.checkedFileClaims) < 0 || Number(parsed.checkedFileClaims) > 20 ||
          Object.keys(parsed).length !== 2 || row.state !== 'completed') throw new Error('INVALID_PLAN_MILESTONE_EVIDENCE');
        evidence = { reportSha256: parsed.reportSha256, checkedFileClaims: Number(parsed.checkedFileClaims) };
      }
      return { stepId: step.id, state: readiness.get(step.id)!, evidence,
        ...(row?.reusedFromRevision ? { reusedFromRevision: row.reusedFromRevision } : {}) };
    });
    return { ...plan, readiness, milestones };
  }

  claimTaskPlanStep(projectId: string, taskId: string, revision: number, stepId: string): string {
    return this.transaction(() => {
      if (this.getTask(projectId, taskId)?.state !== 'running') throw new Error('TASK_NOT_RUNNING');
      const plan = this.getTaskPlanReadiness(projectId, taskId);
      if (plan?.revision !== revision) throw new Error('TASK_PLAN_REVISION_CONFLICT');
      if (plan.readiness.get(stepId) !== 'ready') throw new Error('TASK_PLAN_STEP_NOT_READY');
      const claimId = randomUUID();
      this.db.prepare(`INSERT INTO task_plan_step_runs (task_id,plan_revision,step_id,claim_id,state)
        VALUES(?,?,?,?,'running')`).run(taskId, revision, stepId, claimId);
      this.event(projectId, 'task.plan-step-started', { taskId, revision, stepId });
      return claimId;
    });
  }

  private parsePlanExecutionEvidence(value: unknown): { text: string; claims: WorkspaceReadClaim[]; workspaceFingerprint: string | null } {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_PLAN_EXECUTION_EVIDENCE');
    const item = value as Record<string, unknown>;
    if (Object.keys(item).length !== 3 || typeof item.text !== 'string' || !item.text.trim() || item.text.length > 4000 ||
      item.text.includes('\0') || !Value.Check(workspaceReadClaimsSchema, item.claims) ||
      !(item.workspaceFingerprint === null || (typeof item.workspaceFingerprint === 'string' && /^[a-f0-9]{64}$/u.test(item.workspaceFingerprint))) ||
      (item.claims.length > 0 && item.workspaceFingerprint === null)) throw new Error('INVALID_PLAN_EXECUTION_EVIDENCE');
    return { text: item.text, claims: item.claims, workspaceFingerprint: item.workspaceFingerprint };
  }

  serializePlanExecutionEvidence(projectId: string, taskId: string, evidence: { text: string; claims: WorkspaceReadClaim[] }): string {
    const identity = this.getTaskWorkspaceIdentity(projectId, taskId);
    const value = this.parsePlanExecutionEvidence({ text: typeof evidence?.text === 'string' ? redactSecrets(evidence.text) : '',
      claims: evidence?.claims, workspaceFingerprint: identity ? workspaceIdentityFingerprint(identity) : null });
    const json = JSON.stringify(value);
    if (json.length > 40_000) throw new Error('INVALID_PLAN_EXECUTION_EVIDENCE');
    return json;
  }

  getCompletedTaskPlanEvidence(projectId: string, taskId: string, revision: number): Array<{ stepId: string; text: string; claims: WorkspaceReadClaim[] }> {
    const plan = this.getTaskPlan(projectId, taskId);
    if (!plan || plan.revision !== revision) throw new Error('TASK_PLAN_REVISION_CONFLICT');
    const rows = this.db.prepare(`SELECT step_id AS stepId,execution_evidence_json AS evidence FROM task_plan_step_runs
      WHERE task_id=? AND plan_revision=? AND state='completed' AND execution_evidence_json IS NOT NULL`).all(taskId, revision) as Array<{ stepId: string; evidence: string }>;
    const identity = this.getTaskWorkspaceIdentity(projectId, taskId);
    const fingerprint = identity ? workspaceIdentityFingerprint(identity) : null;
    const byId = new Map(rows.map(row => [row.stepId, row]));
    return plan.steps.flatMap(step => {
      const row = byId.get(step.id);
      if (!row) return [];
      let parsed: unknown;
      try { parsed = JSON.parse(row.evidence); } catch { throw new Error('INVALID_PLAN_EXECUTION_EVIDENCE'); }
      const evidence = this.parsePlanExecutionEvidence(parsed);
      if (evidence.workspaceFingerprint !== fingerprint) throw new Error('TASK_PLAN_WORKSPACE_IDENTITY_CHANGED');
      return [{ stepId: step.id, text: evidence.text, claims: evidence.claims }];
    });
  }

  finishTaskPlanStep(projectId: string, taskId: string, claimId: string, state: 'completed' | 'failed' | 'cancelled',
    report?: { text: string; checkedFileClaims: number }, executionEvidence?: { text: string; claims: WorkspaceReadClaim[] }): void {
    if (report && state !== 'completed') throw new Error('INVALID_PLAN_MILESTONE_EVIDENCE');
    if (executionEvidence && state !== 'completed') throw new Error('INVALID_PLAN_EXECUTION_EVIDENCE');
    const evidence = report ? planMilestoneEvidence(report.text, report.checkedFileClaims) : null;
    const executionJson = executionEvidence ? this.serializePlanExecutionEvidence(projectId, taskId, executionEvidence) : null;
    this.transaction(() => {
      const task = this.getTask(projectId, taskId);
      if (!task || task.state !== 'running') throw new Error('TASK_NOT_RUNNING');
      if (evidence) {
        const claim = this.db.prepare(`SELECT plan_revision AS revision,step_id AS stepId FROM task_plan_step_runs
          WHERE task_id=? AND claim_id=? AND state='running'`).get(taskId, claimId) as { revision: number; stepId: string } | undefined;
        const plan = this.getTaskPlan(projectId, taskId);
        if (!claim || plan?.revision !== claim.revision || !plan.steps.some(step => step.id === claim.stepId && step.milestone)) {
          throw new Error('INVALID_PLAN_MILESTONE_EVIDENCE');
        }
      }
      const row = this.db.prepare(`UPDATE task_plan_step_runs SET state=?,milestone_evidence_json=?,execution_evidence_json=? WHERE task_id=? AND claim_id=? AND state='running'
        RETURNING plan_revision AS revision,step_id AS stepId`).get(state, evidence ? JSON.stringify(evidence) : null, executionJson, taskId, claimId);
      if (!row) throw new Error('TASK_PLAN_STEP_NOT_CLAIMED');
      this.event(projectId, 'task.plan-step-finished', { taskId, revision: row.revision, stepId: row.stepId, state,
        ...(evidence ? { milestoneEvidence: evidence } : {}) });
    });
  }

  reviewUncertainTaskEffect(projectId: string, taskId: string, effectId: string, disposition: EffectDisposition): void {
    this.transaction(() => {
      const effect = this.db.prepare('SELECT state FROM tool_effects WHERE project_id=? AND task_id=? AND id=?')
        .get(projectId, taskId, effectId);
      if (!effect) throw new Error('EFFECT_NOT_FOUND');
      if (effect.state !== 'uncertain') throw new Error('EFFECT_NOT_UNCERTAIN');
      const prior = this.db.prepare(`SELECT json_extract(payload,'$.disposition') AS disposition FROM events
        WHERE scope_id=? AND type='tool.reviewed' AND json_extract(payload,'$.effectId')=?
        ORDER BY sequence DESC LIMIT 1`).get(projectId, effectId);
      if (prior?.disposition !== disposition) this.event(projectId, 'tool.reviewed', { taskId, effectId, disposition });
    });
  }

  claimToolEffect(projectId: string, taskId: string, toolId: string, inputHash: string, idempotencyKey: string,
    sideEffect = true): ToolEffect {
    if (!this.getTask(projectId, taskId)) throw new Error('TASK_NOT_FOUND');
    return this.transaction(() => {
      const existing = this.getToolEffect(taskId, idempotencyKey);
      if (existing) {
        if (existing.toolId !== toolId || existing.inputHash !== inputHash) throw new Error('IDEMPOTENCY_CONFLICT');
        return existing;
      }
      const now = new Date().toISOString();
      const effect: ToolEffect = { id: randomUUID(), projectId, taskId, toolId, inputHash, idempotencyKey, state: 'pending', result: null, createdAt: now, updatedAt: now };
      this.db.prepare('INSERT INTO tool_effects VALUES(?,?,?,?,?,?,?,?,?,?)')
        .run(effect.id, projectId, taskId, toolId, inputHash, idempotencyKey, effect.state, null, now, now);
      this.event(projectId, 'tool.claimed', { id: effect.id, taskId, toolId });
      if (sideEffect) {
        this.db.prepare(`INSERT INTO tool_effect_outbox(effect_id,state,dispatch_owner,delivery_attempts,created_at,updated_at)
          VALUES(?,'pending',NULL,0,?,?)`).run(effect.id, now, now);
        this.event(projectId, 'tool.outbox-enqueued', { effectId: effect.id, taskId, toolId });
      }
      return effect;
    });
  }

  claimToolEffectOutboxDispatch(effectId: string, dispatchOwner: string): ToolEffectOutbox | undefined {
    if (typeof dispatchOwner !== 'string' || !/^\S[\s\S]{0,127}$/.test(dispatchOwner)) throw new Error('INVALID_OUTBOX_DISPATCH_OWNER');
    return this.transaction(() => {
      const row = this.db.prepare(`SELECT e.project_id AS projectId,e.task_id AS taskId,e.tool_id AS toolId,e.state AS effectState,
          o.state,o.delivery_attempts AS deliveryAttempts
        FROM tool_effect_outbox o JOIN tool_effects e ON e.id=o.effect_id WHERE o.effect_id=?`)
        .get(effectId) as { projectId: string; taskId: string; toolId: string; effectState: string; state: ToolEffectOutbox['state']; deliveryAttempts: number } | undefined;
      if (!row || row.effectState !== 'pending' || row.state !== 'pending') return undefined;
      const now = new Date().toISOString();
      const changed = this.db.prepare(`UPDATE tool_effect_outbox SET state='dispatching',dispatch_owner=?,
        delivery_attempts=delivery_attempts+1,updated_at=? WHERE effect_id=? AND state='pending'`)
        .run(dispatchOwner, now, effectId);
      if (changed.changes !== 1) return undefined;
      const deliveryAttempts = row.deliveryAttempts + 1;
      this.event(row.projectId, 'tool.outbox-dispatching', { effectId, taskId: row.taskId, toolId: row.toolId, deliveryAttempts });
      return { effectId, state: 'dispatching', dispatchOwner, deliveryAttempts, createdAt: now, updatedAt: now };
    });
  }

  getToolEffectOutbox(effectId: string): ToolEffectOutbox | undefined {
    const row = this.db.prepare(`SELECT effect_id AS effectId,state,dispatch_owner AS dispatchOwner,
        delivery_attempts AS deliveryAttempts,created_at AS createdAt,updated_at AS updatedAt
      FROM tool_effect_outbox WHERE effect_id=?`).get(effectId) as ToolEffectOutbox | undefined;
    return row;
  }

  finishToolEffect(effectId: string, state: 'succeeded' | 'failed' | 'uncertain', result: string, dispatchOwner?: string): void {
    this.transaction(() => {
      const effect = this.db.prepare('SELECT project_id AS projectId,task_id AS taskId,tool_id AS toolId,state FROM tool_effects WHERE id=?')
        .get(effectId) as { projectId: string; taskId: string; toolId: string; state: string } | undefined;
      if (!effect || effect.state !== 'pending') throw new Error('EFFECT_NOT_PENDING');
      const outbox = this.getToolEffectOutbox(effectId);
      if (outbox && (outbox.state !== 'dispatching' || !dispatchOwner || outbox.dispatchOwner !== dispatchOwner)) {
        throw new Error('TOOL_EFFECT_OUTBOX_OWNERSHIP_LOST');
      }
      if (outbox && state === 'failed') throw new Error('TOOL_EFFECT_OUTBOX_REQUIRES_UNCERTAIN_FAILURE');
      this.db.prepare('UPDATE tool_effects SET state=?,result=?,updated_at=? WHERE id=?')
        .run(state, result, new Date().toISOString(), effectId);
      const now = new Date().toISOString();
      if (outbox) this.db.prepare(`UPDATE tool_effect_outbox SET state=?,dispatch_owner=NULL,updated_at=?
        WHERE effect_id=? AND state='dispatching' AND dispatch_owner=?`)
        .run(state === 'succeeded' ? 'delivered' : 'uncertain', now, effectId, dispatchOwner!);
      this.event(effect.projectId, state === 'uncertain' ? 'tool.uncertain' : 'tool.finished', { id: effectId, taskId: effect.taskId, state });
      if (effect.toolId === 'browser.submitForm' && (state === 'succeeded' || state === 'uncertain')) {
        this.recordBrowserActivity(effect.projectId, effect.taskId, 'browser.form-submitted', state);
      }
      if (effect.toolId === 'browser.navigateLink' && (state === 'succeeded' || state === 'uncertain')) {
        this.recordBrowserActivity(effect.projectId, effect.taskId, 'browser.link-navigated', state);
      }
      if (effect.toolId === 'browser.uploadFile' && (state === 'succeeded' || state === 'uncertain')) {
        this.recordBrowserActivity(effect.projectId, effect.taskId, 'browser.file-uploaded', state);
      }
      if (effect.toolId === 'browser.downloadFile' && (state === 'succeeded' || state === 'uncertain')) {
        this.recordBrowserActivity(effect.projectId, effect.taskId, 'browser.file-downloaded', state);
      }
    });
  }

  /** Remove an un-dispatched deferred intent so a cancelled preflight can be retried safely. */
  failToolEffectBeforeDispatch(effectId: string): void {
    this.transaction(() => this.removeUndispatchedToolEffect(effectId));
  }

  /** Called only within the write transaction that serializes dispatch claims. */
  private removeUndispatchedToolEffect(effectId: string): void {
    const effect = this.db.prepare(`SELECT project_id AS projectId,task_id AS taskId,state FROM tool_effects WHERE id=?`)
      .get(effectId) as { projectId: string; taskId: string; state: string } | undefined;
    const outbox = this.getToolEffectOutbox(effectId);
    if (!effect || effect.state !== 'pending' || !outbox || outbox.state !== 'pending' || outbox.deliveryAttempts !== 0) {
      throw new Error('TOOL_EFFECT_DISPATCH_ALREADY_STARTED');
    }
    this.db.prepare('DELETE FROM tool_effects WHERE id=?').run(effectId);
    this.event(effect.projectId, 'tool.finished', { id: effectId, taskId: effect.taskId, state: 'failed', notDispatched: true });
  }

  reconcilePendingEffects(): number {
    return this.transaction(() => {
      const pending = this.db.prepare(`SELECT e.id,e.project_id AS projectId,e.task_id AS taskId,e.tool_id AS toolId,
          o.state AS outboxState,o.delivery_attempts AS attempts FROM tool_effects e
        LEFT JOIN tool_effect_outbox o ON o.effect_id=e.id
        WHERE e.state='pending' AND NOT EXISTS (SELECT 1 FROM task_run_leases
          WHERE task_id=e.task_id AND expires_at>?)`).all(new Date().toISOString()) as
        Array<{ id: string; projectId: string; taskId: string; toolId: string; outboxState: ToolEffectOutbox['state'] | null; attempts: number | null }>;
      let uncertain = 0;
      for (const effect of pending) {
        // A pending outbox with zero attempts has never crossed the durable
        // dispatch boundary. Deletion and dispatch claiming share the write lock.
        // Legacy rows without an outbox and any attempted delivery stay uncertain.
        if (effect.outboxState === 'pending' && effect.attempts === 0) {
          this.removeUndispatchedToolEffect(effect.id);
          continue;
        }
        uncertain++;
        const now = new Date().toISOString();
        this.db.prepare("UPDATE tool_effects SET state='uncertain',updated_at=? WHERE id=?").run(now, effect.id);
        this.db.prepare(`UPDATE tool_effect_outbox SET state='uncertain',dispatch_owner=NULL,updated_at=?
          WHERE effect_id=? AND state IN ('pending','dispatching')`).run(now, effect.id);
        this.event(effect.projectId, 'tool.uncertain', { id: effect.id, taskId: effect.taskId });
        if (effect.toolId === 'browser.submitForm') {
          this.recordBrowserActivity(effect.projectId, effect.taskId, 'browser.form-submitted', 'uncertain');
        }
        if (effect.toolId === 'browser.navigateLink') {
          this.recordBrowserActivity(effect.projectId, effect.taskId, 'browser.link-navigated', 'uncertain');
        }
        if (effect.toolId === 'browser.uploadFile') {
          this.recordBrowserActivity(effect.projectId, effect.taskId, 'browser.file-uploaded', 'uncertain');
        }
        if (effect.toolId === 'browser.downloadFile') {
          this.recordBrowserActivity(effect.projectId, effect.taskId, 'browser.file-downloaded', 'uncertain');
        }
      }
      return uncertain;
    });
  }

  reconcileInterruptedExecution(): { uncertainEffects: number; blockedTasks: number } {
    const uncertainEffects = this.reconcilePendingEffects();
    this.transaction(() => {
      const steps = this.db.prepare(`UPDATE task_plan_step_runs SET state='failed' WHERE state='running'
        AND NOT EXISTS (SELECT 1 FROM task_run_leases WHERE task_id=task_plan_step_runs.task_id AND expires_at>?)
        RETURNING task_id AS taskId,plan_revision AS revision,step_id AS stepId`).all(new Date().toISOString()) as
        Array<{ taskId: string; revision: number; stepId: string }>;
      for (const step of steps) {
        const task = this.db.prepare('SELECT project_id AS projectId FROM tasks WHERE id=?').get(step.taskId);
        if (typeof task?.projectId === 'string') this.event(task.projectId, 'task.plan-step-interrupted', step);
      }
    });
    const interrupted = this.db.prepare(
      `SELECT id,project_id AS projectId,revision FROM tasks WHERE state IN ('running','recovering')
       AND NOT EXISTS (SELECT 1 FROM task_run_leases WHERE task_id=tasks.id AND expires_at>?)`
    ).all(new Date().toISOString()) as Array<{ id: string; projectId: string; revision: number }>;
    for (const task of interrupted) {
      this.transitionTask(task.projectId, task.id, task.revision, 'blocked',
        'Execution was interrupted. Review persisted effects before starting any follow-up work.');
    }
    this.recoverExpiredAgentSupervisorRuns();
    return { uncertainEffects, blockedTasks: interrupted.length };
  }

  recordToolDecision(projectId: string, taskId: string, toolId: string, decision: 'allowed' | 'denied', reason: string): void {
    if (!this.getTask(projectId, taskId)) throw new Error('TASK_NOT_FOUND');
    this.transaction(() => this.event(projectId, 'tool.policy', { taskId, toolId, decision, reason }));
  }

  grantApproval(projectId: string, taskId: string, scope: string, expiresAt: string, path: string, originalSha256: string, updatedSha256: string, instructionFingerprint?: string): string {
    const task = this.getTask(projectId, taskId);
    if (!task) throw new Error('TASK_NOT_FOUND');
    if (task.state !== 'running' && task.state !== 'verifying') throw new Error('TASK_NOT_RUNNING');
    if (!['workspace.write'].includes(scope) || !Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now()) throw new Error('INVALID_APPROVAL');
    if (path.length === 0 || path.length > 1000 || !/^[a-f0-9]{64}$/i.test(originalSha256) || !/^[a-f0-9]{64}$/i.test(updatedSha256)) throw new Error('INVALID_APPROVAL');
    return this.transaction(() => {
      const id = randomUUID();
      this.db.prepare('INSERT INTO approvals(id,project_id,task_id,scope,expires_at,path,original_sha256,updated_sha256,created_at,instruction_fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?)')
        .run(id, projectId, taskId, scope, expiresAt, path, originalSha256, updatedSha256, new Date().toISOString(), instructionFingerprint ?? null);
      this.event(projectId, 'approval.granted', { id, taskId, scope, expiresAt, path, originalSha256, updatedSha256 });
      return id;
    });
  }

  revokeApproval(projectId: string, taskId: string, scope: string): number {
    if (!this.getTask(projectId, taskId)) throw new Error('TASK_NOT_FOUND');
    return this.transaction(() => {
      const result = this.db.prepare("UPDATE approvals SET revoked_at=? WHERE project_id=? AND task_id=? AND scope=? AND revoked_at IS NULL")
        .run(new Date().toISOString(), projectId, taskId, scope);
      if (result.changes) this.event(projectId, 'approval.revoked', { taskId, scope });
      return Number(result.changes);
    });
  }

  hasApproval(taskId: string, path: string, originalSha256: string, updatedSha256: string): boolean {
    const task = this.db.prepare('SELECT project_id AS projectId,state FROM tasks WHERE id=?').get(taskId) as { projectId: string; state: string } | undefined;
    if (!task || task.state !== 'running') return false;
    return !!this.db.prepare(`SELECT 1 FROM approvals WHERE task_id=? AND scope='workspace.write' AND expires_at>? AND revoked_at IS NULL
      AND path=? AND original_sha256=? AND updated_sha256=? LIMIT 1`).get(taskId, new Date().toISOString(), path, originalSha256, updatedSha256);
  }

  hasApprovalId(taskId: string, approvalId: string, scope: string, path: string, originalSha256: string, updatedSha256: string, instructionFingerprint?: string): boolean {
    const task = this.db.prepare('SELECT state FROM tasks WHERE id=?').get(taskId) as { state: string } | undefined;
    if (!task || task.state !== 'running') return false;
    return !!this.db.prepare(`SELECT 1 FROM approvals WHERE id=? AND task_id=? AND scope=? AND expires_at>? AND revoked_at IS NULL
      AND path=? AND original_sha256=? AND updated_sha256=? AND (? IS NULL OR instruction_fingerprint=?) LIMIT 1`).get(approvalId, taskId, scope, new Date().toISOString(), path, originalSha256, updatedSha256, instructionFingerprint ?? null, instructionFingerprint ?? null);
  }

  createPatchProposal(projectId: string, taskId: string, path: string, oldContent: string, newContent: string, expiresAt: string, instructionFingerprint?: string, operation: 'replace' | 'create' = 'replace'): { id: string; originalSha256: string; updatedSha256: string } {
    const task = this.getTask(projectId, taskId);
    if (!task) throw new Error('TASK_NOT_FOUND');
    if (task.state !== 'running') throw new Error('TASK_NOT_RUNNING');
    const originalSha256 = createHash('sha256').update(oldContent).digest('hex');
    const updatedSha256 = createHash('sha256').update(newContent).digest('hex');
    if (operation === 'create' && oldContent !== '') throw new Error('INVALID_PATCH_PROPOSAL');
    return this.transaction(() => {
      if (this.getTask(projectId, taskId)?.state !== 'running') throw new Error('TASK_NOT_RUNNING');
      const id = randomUUID(); const now = new Date().toISOString();
      this.db.prepare('INSERT INTO patch_proposals(id,project_id,task_id,path,original_sha256,updated_sha256,old_content,new_content,state,backup_path,created_at,expires_at,instruction_fingerprint,operation) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, projectId, taskId, path, originalSha256, updatedSha256, oldContent, newContent, 'pending', null, now, expiresAt, instructionFingerprint ?? null, operation);
      this.event(projectId, 'patch.proposed', { id, taskId, path, originalSha256, updatedSha256, expiresAt });
      return { id, originalSha256, updatedSha256 };
    });
  }

  /** Explicitly discard an unexecuted proposal. An in-progress write must be
   * reconciled through apply/rollback before a reviewer can make a decision. */
  rejectPatchProposal(projectId: string, proposalId: string): { id: string; state: 'rejected' } {
    return this.transaction(() => {
      const proposal = this.getPatchProposal(projectId, proposalId);
      if (!proposal) throw new Error('PATCH_PROPOSAL_NOT_FOUND');
      if (proposal.state === 'rejected') return { id: proposalId, state: 'rejected' };
      if (proposal.state !== 'pending' && proposal.state !== 'approved') throw new Error('PATCH_PROPOSAL_STATE_CONFLICT');
      const now = new Date().toISOString();
      const changed = this.db.prepare(`UPDATE patch_proposals SET state='rejected' WHERE project_id=? AND id=? AND state=?`)
        .run(projectId, proposalId, proposal.state);
      if (changed.changes !== 1) throw new Error('PATCH_PROPOSAL_STATE_CONFLICT');
      if (proposal.state === 'approved') {
        this.db.prepare(`UPDATE approvals SET revoked_at=? WHERE project_id=? AND task_id=? AND scope='workspace.write'
          AND patch_proposal_id=? AND revoked_at IS NULL`).run(now, projectId, proposal.taskId, proposalId);
      }
      this.event(projectId, 'patch.rejected', { id: proposalId, taskId: proposal.taskId, path: proposal.path });
      return { id: proposalId, state: 'rejected' };
    });
  }

  /** Atomically bind the grant to an open proposal. A concurrent rejection
   * cannot leave behind a usable approval. */
  approvePatchProposal(projectId: string, proposalId: string, path: string, instructionFingerprint: string): string {
    return this.transaction(() => {
      const proposal = this.getPatchProposal(projectId, proposalId);
      const task = proposal && this.getTask(projectId, proposal.taskId);
      if (!proposal || proposal.state !== 'pending' || Date.parse(proposal.expiresAt) <= Date.now() ||
          !task || !['running', 'verifying'].includes(task.state)) throw new Error('PATCH_PROPOSAL_STATE_CONFLICT');
      const id = randomUUID(), now = new Date().toISOString(), expiresAt = new Date(Date.now() + 300_000).toISOString();
      this.db.prepare(`INSERT INTO approvals(id,project_id,task_id,scope,expires_at,path,original_sha256,updated_sha256,created_at,instruction_fingerprint,patch_proposal_id)
        VALUES(?,?,?,'workspace.write',?,?,?,?,?,?,?)`).run(id, projectId, proposal.taskId, expiresAt, path, proposal.originalSha256,
          proposal.updatedSha256, now, instructionFingerprint, proposalId);
      this.db.prepare("UPDATE patch_proposals SET state='approved' WHERE project_id=? AND id=? AND state='pending'").run(projectId, proposalId);
      this.event(projectId, 'approval.granted', { id, taskId: proposal.taskId, scope: 'workspace.write', expiresAt, path,
        originalSha256: proposal.originalSha256, updatedSha256: proposal.updatedSha256 });
      this.event(projectId, 'patch.approved', { id: proposalId, taskId: proposal.taskId, path: proposal.path });
      return id;
    });
  }

  hasPatchProposalApproval(projectId: string, proposalId: string): boolean {
    return this.patchProposalGrantExpiresAt(projectId, proposalId) !== null;
  }

  patchProposalGrantExpiresAt(projectId: string, proposalId: string): string | null {
    return (this.db.prepare(`SELECT MAX(expires_at) AS expiresAt FROM approvals WHERE project_id=? AND patch_proposal_id=? AND scope='workspace.write'
      AND revoked_at IS NULL AND expires_at>?`).get(projectId, proposalId, new Date().toISOString())?.expiresAt as string | null | undefined) ?? null;
  }

  getPatchInstructionFingerprint(projectId: string, proposalId: string): string | null {
    return (this.db.prepare('SELECT instruction_fingerprint AS fingerprint FROM patch_proposals WHERE project_id=? AND id=?')
      .get(projectId, proposalId)?.fingerprint as string | null | undefined) ?? null;
  }

  getPatchProposal(projectId: string, proposalId: string): { id: string; projectId: string; taskId: string; path: string; operation: 'replace' | 'create'; createdIdentity: string | null; originalSha256: string; updatedSha256: string; oldContent: string; newContent: string; state: string; backupPath: string | null; expiresAt: string } | undefined {
    return this.db.prepare('SELECT id,project_id AS projectId,task_id AS taskId,path,operation,created_identity AS createdIdentity,original_sha256 AS originalSha256,updated_sha256 AS updatedSha256,old_content AS oldContent,new_content AS newContent,state,backup_path AS backupPath,expires_at AS expiresAt FROM patch_proposals WHERE project_id=? AND id=?')
      .get(projectId, proposalId) as ReturnType<Store['getPatchProposal']>;
  }

  recordCreatedFileIdentity(projectId: string, proposalId: string, identity: string): void {
    if (!/^\d{1,10}:\d{1,20}$/u.test(identity)) throw new Error('INVALID_CREATED_FILE_IDENTITY');
    const changed = this.db.prepare("UPDATE patch_proposals SET created_identity=? WHERE project_id=? AND id=? AND operation='create' AND state='applying' AND created_identity IS NULL")
      .run(identity, projectId, proposalId);
    if (changed.changes !== 1) throw new Error('PATCH_PROPOSAL_STATE_CONFLICT');
  }

  workspacePatchCheckpoints(projectId: string, taskId: string): Array<{ id: string; path: string; operation: 'replace' | 'create'; originalSha256: string; updatedSha256: string; createdAt: string }> {
    if (!this.getTask(projectId, taskId)) throw new Error('TASK_NOT_FOUND');
    return this.db.prepare(`SELECT id,path,operation,original_sha256 AS originalSha256,updated_sha256 AS updatedSha256,created_at AS createdAt
      FROM patch_proposals WHERE project_id=? AND task_id=? AND state='applied' ORDER BY created_at DESC LIMIT 30`)
      .all(projectId, taskId) as Array<{ id: string; path: string; operation: 'replace' | 'create'; originalSha256: string; updatedSha256: string; createdAt: string }>;
  }

  setPatchProposalState(projectId: string, proposalId: string, from: string, to: string): void {
    const proposal = this.getPatchProposal(projectId, proposalId);
    if (!proposal || proposal.state !== from || (from === 'pending' && Date.parse(proposal.expiresAt) <= Date.now())) throw new Error('PATCH_PROPOSAL_STATE_CONFLICT');
    this.transaction(() => {
      const changed = this.db.prepare('UPDATE patch_proposals SET state=?,operation_token=NULL,operation_pid=NULL,operation_settled=NULL WHERE project_id=? AND id=? AND state=?').run(to, projectId, proposalId, from);
      if (changed.changes !== 1) throw new Error('PATCH_PROPOSAL_STATE_CONFLICT');
      this.event(projectId, `patch.${to}`, { id: proposalId, taskId: proposal.taskId, path: proposal.path });
    });
  }

  /** Claim before dispatching a native mutation. Only the claimant may mark it settled. */
  claimPatchOperation(projectId: string, proposalId: string, from: 'approved' | 'applied', to: 'applying' | 'rolling-back'): string {
    if ((from === 'approved') !== (to === 'applying')) throw new Error('PATCH_PROPOSAL_STATE_CONFLICT');
    const token = randomUUID();
    return this.transaction(() => {
      const proposal = this.getPatchProposal(projectId, proposalId);
      if (!proposal || proposal.state !== from) throw new Error('PATCH_PROPOSAL_STATE_CONFLICT');
      const changed = this.db.prepare(`UPDATE patch_proposals SET state=?,operation_token=?,operation_pid=?,operation_settled=0
        WHERE project_id=? AND id=? AND state=?`).run(to, token, process.pid, projectId, proposalId, from);
      if (changed.changes !== 1) throw new Error('PATCH_PROPOSAL_STATE_CONFLICT');
      this.event(projectId, `patch.${to}`, { id: proposalId, taskId: proposal.taskId, path: proposal.path });
      return token;
    });
  }

  settlePatchOperation(projectId: string, proposalId: string, token: string): void {
    this.db.prepare('UPDATE patch_proposals SET operation_settled=1 WHERE project_id=? AND id=? AND operation_token=?')
      .run(projectId, proposalId, token);
  }

  patchOperationOwner(projectId: string, proposalId: string): { pid: number | null; settled: number | null; token: string | null } | undefined {
    return this.db.prepare(`SELECT operation_pid AS pid,operation_settled AS settled,operation_token AS token
      FROM patch_proposals WHERE project_id=? AND id=?`).get(projectId, proposalId) as
      { pid: number | null; settled: number | null; token: string | null } | undefined;
  }

  /** Compare the operation token as well as state to prevent an old recovery
   * observation from completing a newer operation on the same proposal. */
  reconcilePatchOperation(projectId: string, proposalId: string, from: 'applying' | 'rolling-back',
    token: string | null, to: 'approved' | 'applied' | 'rolled-back'): void {
    if ((from === 'applying' && to === 'rolled-back') || (from === 'rolling-back' && to === 'approved')) {
      throw new Error('PATCH_PROPOSAL_STATE_CONFLICT');
    }
    this.transaction(() => {
      const proposal = this.getPatchProposal(projectId, proposalId);
      if (!proposal || proposal.state !== from) throw new Error('PATCH_PROPOSAL_STATE_CONFLICT');
      const changed = this.db.prepare(`UPDATE patch_proposals SET state=?,operation_token=NULL,operation_pid=NULL,operation_settled=NULL,
        backup_path=CASE WHEN ?='applied' THEN COALESCE(backup_path,'native-recovered') ELSE backup_path END
        WHERE project_id=? AND id=? AND state=? AND operation_token IS ?`).run(to, to, projectId, proposalId, from, token);
      if (changed.changes !== 1) throw new Error('PATCH_PROPOSAL_STATE_CONFLICT');
      this.event(projectId, 'patch.reconciled', { id: proposalId, taskId: proposal.taskId, path: proposal.path, from, state: to });
    });
  }

  setPatchProposalApplied(projectId: string, proposalId: string, backupPath: string): void {
    const proposal = this.getPatchProposal(projectId, proposalId);
    if (!proposal || proposal.state !== 'applying') throw new Error('PATCH_PROPOSAL_STATE_CONFLICT');
    this.transaction(() => {
      this.db.prepare("UPDATE patch_proposals SET state='applied',backup_path=?,operation_token=NULL,operation_pid=NULL,operation_settled=NULL WHERE project_id=? AND id=? AND state='applying'").run(backupPath, projectId, proposalId);
      this.event(projectId, 'patch.applied', { id: proposalId, taskId: proposal.taskId, path: proposal.path });
    });
  }
}
