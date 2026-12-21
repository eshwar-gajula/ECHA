import { downloadResearchReportDocument } from './lib/research-report-export';
import { MAX_CHAT_RESPONSE_CHARACTERS, readBoundedChatEvents } from './lib/bounded-sse';
import { watchMcpSubscription } from './mcp-subscription-stream';
import { safeModelProvenance, type ModelProvenance } from './model-provenance';
import { isLocalDatasetProfile, type LocalDatasetProfile } from './ui/local-dataset-profile-validation';
import { parseProjectModelPreference, type ProjectModelPreference, type ProjectModelRoute } from './project-model-preference';
import { parseProjectPermissions, type ProjectPermissionsUpdate } from './project-permissions';
import { parseProjectExecutionSettings, type ProjectExecutionUpdate } from './project-execution-settings';
import { parseProjectRepositoryBinding, type ProjectRepositoryBindingUpdate } from './project-repository-binding';
import { parseProjectAttachmentPage } from './project-attachments';
import { createProjectImageAssetsClient } from './project-image-assets';
import { readProjectEventStream } from './project-event-stream';
import { parseFollowUpEligibility } from './project-task-follow-up';
export type { LocalDatasetProfile } from './ui/local-dataset-profile-validation';

export type Project = { id: string; name: string; createdAt: string };
export type RealtimeVoiceStatus = { available: boolean; reason: 'not-configured' | 'cloud-consent-required' | 'ready'; model?: string; transcription?: boolean };
export type RealtimeVoiceSession = { value: string; expiresAt: number; model: string };
export type WorkspaceExportSection = 'instructions' | 'conversations' | 'artifacts' | 'personalAgents' | 'personalAgentMemory' | 'tasks' | 'memories' | 'knowledge' | 'settings' | 'history' | 'attachments' | 'imageAssets';
export type GitHubConnectorStatus = { configured: boolean; connected: boolean; privacy: Privacy; login?: string; retryAt?: number };
export type CalendarConnectorStatus = { configured: boolean; connected: boolean; privacy: Privacy; canRevokeGrant?: boolean; expiresAt?: number; retryAt?: number };
export type CalendarEventPage = { events: Array<{ id: string; title: string; start: string; end: string | null; allDay: boolean }>;
  page: number; nextPage: number | null; truncated: boolean; windowStart: string; windowEnd: string };
export type GitHubRepository = { id: number; fullName: string; private: boolean; archived: boolean;
  defaultBranch: string; url: string; updatedAt: string | null };
export type GitHubRepositoryPage = { repositories: GitHubRepository[]; page: number; nextPage: number | null };
export type ProjectInstructions = { instructions: string; revision: number; updatedAt: string | null };
export type ProjectPrivacyPolicy = { privacy: Privacy; revision: number; updatedAt: string | null };
export type RemoteJobReview = { jobId: string; decision: 'cancel' | 'retry'; retryJobId: string | null; reviewedAt: string };
export type RemoteCapability = 'text-summary' | 'numeric-stats';
export type RemoteJob = { id: string; state: string; input: string; capability: RemoteCapability; requiredCapacity: number; result: string | null; forgotten: boolean; review: RemoteJobReview | null };
export type RemoteJobState = 'queued' | 'leased' | 'review' | 'completed' | 'cancelled';
export type MemoryType = 'note' | 'preference' | 'project' | 'decision' | 'fact';
export type MemoryItem = { id: string; projectId: string; content: string; source: string; memoryType: MemoryType; confidence: number; sourceMessageId: string | null; supersedesId: string | null; expiresAt: string | null; createdAt: string; updatedAt: string; revision: number; correctedAt: string | null };
export type MemorySettings = { autoCaptureEnabled: boolean; retentionDays: 30 | 90 | 365 };
export type MemoryCaptureStatus = { queued: number; processing: number; completed: number; skipped: number; failed: number };
export type SemanticMemoryStatus = { state: 'missing' | 'ready' | 'stale'; configured: boolean; memories: number; model?: string; dimensions?: number };
export type KnowledgeIndex = { rootPath: string | null; documentCount: number; indexedAt: string | null };
export type KnowledgeRefreshStatus = { enabled: boolean; approvedAt: string | null; generation: string | null; lastSuccessfulScan: string | null; nextAttempt: string | null; state: 'disabled' | 'pending' | 'ready' | 'retrying' };
export type KnowledgeSearchResult = { sourceId: string; path: string; sha256: string; excerpt: string; bytes: number; modifiedAt: string; indexedAt: string; startLine: number; endLine: number };
export type SemanticKnowledgeStatus = { state: 'ready' | 'missing' | 'stale'; configured: boolean; configurationError?: boolean; model?: string; dimensions?: number; chunks?: number; indexedAt?: string };
export type KnowledgeSourceMetadata = { sourceId: string; path: string; sha256: string; bytes: number; modifiedAt: string; indexedAt: string };
export type KnowledgeSourceList = { projectId: string; sources: KnowledgeSourceMetadata[]; truncated: boolean };
export type RemoteResearchSource = { sourceId: string; url: string; title: string; sha256: string; bytes: number;
  fetchedAt: string; modifiedAt: string | null; publishedAt: string | null;
  publicationBasis?: 'unknown' | 'publisher-meta' | 'article-jsonld' };
export type ResearchSearchResult = { url: string; title: string; snippet: string; engines: string[]; publishedAt: string | null };
export type ResearchSearchPlan = { queries: Array<{ query: string; purpose: 'objective' | 'focused' }> };
export type ResearchCitationReference = { sourceId: string; sha256: string; startLine: number; endLine: number };
export type ResearchSourceRecheck = { sourceId: string; sha256: string; status: 'unchanged' | 'changed'; observedSha256: string;
  checkedAt: string; metadataChanges: Array<'title' | 'publication' | 'modified'> };
export type ResearchQuoteContext = { kind: 'complete-lines' | 'partial-lines' | 'ambiguous' | 'not-found' | 'source-unavailable';
  matches: Array<{ startLine: number; endLine: number; completeLines: boolean }>; additionalMatches: boolean };
export type ResearchCitationAudit = { claim: string; citation: ResearchCitationReference; status: 'supported-quote' | 'unsupported-quote' | 'source-unavailable';
  claimEvidence: 'verbatim-statement' | 'contradicted-statement' | 'review-required' | 'unverified'; quoteContext?: ResearchQuoteContext };
export type ResearchReportEntry = { claim: string; quote: string; citation: ResearchCitationReference;
  review?: { key: string; decision: 'accept' | 'reject' } };
export type ResearchReport = { mode: 'draft' | 'final'; ready: boolean;
  claimConflicts?: Array<{ firstIndex: number; secondIndex: number }>;
  sourceGroups?: Array<{ kind: 'shared-origin' | 'identical-content'; sourceIndexes: number[] }>;
  entries: Array<ResearchCitationAudit & { quote: string; reviewKey: string; review: 'accepted' | 'rejected' | 'pending';
    sourceContext?: { lines: Array<{ number: number; text: string; truncated: boolean }>; omittedLines: boolean } | null }>;
  sources: Array<{ sourceId: string; sha256: string; title: string; url: string; fetchedAt?: string | null; modifiedAt?: string | null;
    publishedAt?: string | null; publicationBasis?: 'unknown' | 'publisher-meta' | 'article-jsonld' }>; markdown: string };
export type SavedResearchReportMetadata = { id: string; projectId: string; title: string; revision: number;
  state: 'draft' | 'final'; createdAt: string; updatedAt: string; finalizedAt: string | null };
export type SavedResearchReport = SavedResearchReportMetadata & { entries: ResearchReportEntry[]; report: ResearchReport; receiptSha256: string | null };
export type ResearchComparison = { sources: Array<{ sourceId: string; sha256: string; origin: string;
  publication: { date: string | null; basis: 'publisher-metadata' | 'search-index' | 'unknown' }; modifiedAt: string | null; fetchedAt: string; observations: string[] }>;
  disagreements: Array<{ subject: string; unit: string; statements: Array<{ sourceId: string; value: string; support: {
    sourceId: string; sha256: string; startLine: number; endLine: number; quote: string } }> }>;
  sharedOrigins: string[][]; truncated: boolean;
  focusCoverage?: Array<{ sourceId: string; sha256: string; startLine: number | null; endLine: number | null; lineCount: number; matchedTerms: number }>;
  passageOverlaps?: Array<{ kind: 'repeated-sentence'; supports: Array<{
    sourceId: string; sha256: string; startLine: number; endLine: number; quote: string }> }>;
  passageComparisons: Array<{ subject: string; predicate: string; kind: 'potential-disagreement'; statements: Array<{
    subject: string; predicate: string; polarity: 'affirmed' | 'negated'; support: {
      sourceId: string; sha256: string; startLine: number; endLine: number; quote: string } }> }> };
export type KnowledgeSource = { sourceId: string; path: string; sha256: string; bytes: number; modifiedAt: string; indexedAt: string;
  lineCount: number; startLine: number; endLine: number; content: string };
export type KnowledgeSyncResult = KnowledgeIndex & { rootPath: string; indexed: number; updated: number; unchanged: number; deleted: number };
export type DocumentFormat = 'text' | 'markdown' | 'code' | 'html' | 'json' | 'xml' | 'csv' | 'tsv' | 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'image';
export type DocumentReference =
  | { kind: 'line'; line: number }
  | { kind: 'section'; title: string; line: number }
  | { kind: 'json-pointer'; pointer: string }
  | { kind: 'cell'; row: number; column: number; address: string; header?: string; sheet?: string; table?: number }
  | { kind: 'page'; page: number }
  | { kind: 'image'; image: number }
  | { kind: 'paragraph'; paragraph: number }
  | { kind: 'slide'; slide: number }
  | { kind: 'xml-path'; path: string };
export type ParsedDocumentChunk = { index: number; text: string; references: DocumentReference[] };
export type ParsedDocument = { name: string; format: DocumentFormat; byteLength: number; chunks: ParsedDocumentChunk[] };
export const MAX_DOCUMENT_UPLOAD_BYTES = 2_000_000;
export const MAX_ATTACHMENT_UPLOAD_BYTES = 2_000_000;
export const MAX_PROJECT_ARTIFACT_BYTES = 256_000;
export const MAX_PROJECT_ARTIFACT_PDF_BYTES = 8 * 1024 * 1024;
export const MAX_PROJECT_ARTIFACT_DOCX_BYTES = 8 * 1024 * 1024;
export const MAX_PROJECT_ARTIFACT_XLSX_BYTES = 8 * 1024 * 1024;
export const MAX_PROJECT_ARTIFACT_PPTX_BYTES = 12 * 1024 * 1024;
export const MAX_PROJECT_INSTRUCTIONS_CHARACTERS = 8_000;
export function countProjectInstructionCodePoints(value: string): number {
  let count = 0;
  for (const _codePoint of value) count += 1;
  return count;
}
export function isProjectInstructionWithinLimit(value: string): boolean {
  return countProjectInstructionCodePoints(value) <= MAX_PROJECT_INSTRUCTIONS_CHARACTERS;
}
export function truncateProjectInstructionCodePoints(value: string): string {
  let count = 0;
  let end = 0;
  for (const codePoint of value) {
    if (count === MAX_PROJECT_INSTRUCTIONS_CHARACTERS) return value.slice(0, end);
    count += 1;
    end += codePoint.length;
  }
  return value;
}
export const MAX_SANDBOX_HTML_APP_BYTES = 20_000;
export const MAX_VISION_IMAGES = 4;
export const MAX_VISION_TOTAL_BYTES = 8_000_000;
export const MAX_ENGINEERING_TASK_CHARACTERS = 10_000;
export type ConversationView = 'active' | 'archived' | 'trash' | 'temporary';
export type ConversationPurgeReview = { conversationId: string; task: { id: string; objective: string; revision: number; state: string; evidence: string | null } | null;
  eligible: boolean; reason: 'multiple-tasks' | 'cancel-first' | 'dependent-records' | 'unexpected-history' | null };
export type ConversationMode = 'chat' | 'engineering' | 'research' | 'computer' | 'personal-agent';
export type Conversation = { id: string; projectId: string; title: string; parentId: string | null; createdAt: string;
  archivedAt: string | null; deletedAt: string | null; isTemporary: boolean; expiresAt: string | null; mode: ConversationMode };
export type MessageCitation = { sourceId: string; sha256: string; startLine: number; endLine: number };
export type MessageFeedbackRating = 'positive' | 'negative';
export type MessageFeedback = { rating: MessageFeedbackRating; updatedAt: string };
export type AttachmentSummary = { id: string; name: string; format: DocumentFormat; byteLength: number; sha256: string; createdAt: string };
export type StoredAttachment = AttachmentSummary & { projectId: string; conversationId: string; chunks: ParsedDocumentChunk[] };
export type Message = { id: string; conversationId: string; role: 'user' | 'assistant' | 'system'; content: string; createdAt: string; citations?: MessageCitation[]; attachments?: AttachmentSummary[]; feedback?: MessageFeedback; modelProvenance?: ModelProvenance };
export type CitationReceipt = string | null;
export type ChatCitationEnvelope = { citations: MessageCitation[]; citationReceipt: CitationReceipt; modelProvenance: ModelProvenance | null };
export type StreamChatResult = { content: string; citations: MessageCitation[]; citationReceipt: CitationReceipt; modelProvenance?: ModelProvenance; runId?: string };
export type RecoverableChatRun = { id: string; state: 'running' | 'complete' | 'failed' | 'cancelled' | 'expired' };
export type TaskState = 'queued' | 'paused' | 'running' | 'waiting' | 'verifying' | 'completed' | 'failed' | 'blocked' | 'cancelled' | 'recovering';
export type AgentSupervisorTaskState = TaskState;
export type Task = { id: string; projectId: string; objective: string; state: TaskState; revision: number; evidence: string | null; createdAt: string; updatedAt: string; conversationId?: string; sourceMessageId?: string;
  requiresInheritedWorkspace?: true;
  reviewMode?: 'workspace-evidence' | 'personal-agent-report' | 'specialist-assignment' | 'managed-review';
  workspaceClaims?: Array<{ kind: 'workspace.readText'; path: string; sha256: string }>;
  personalAgentContextSnapshot?: { name: string; goal: string; personality: string; instructions: string; privacy: Privacy }; personalAgentBackgroundAllowed?: boolean };
export type PersonalAgentTaskActivity = { taskId: string; agentName: string; state: TaskState; updatedAt: string };
export type AgentRunActivity = { assignmentId: string; parentTaskId: string; childTaskId: string; parentTitle: string;
  objective: string; specialist: AgentAssignmentRole; state: AgentSupervisorTaskState; createdAt: string; updatedAt: string;
  progress: { completed: number; total: number } | null; currentStep: string | null;
  latestEventType: string | null; latestEventAt: string | null };
export type PersonalAgentDaemonStatus = { enabled: boolean; running: boolean; activeTaskId: string | null; activeProjectId: string | null;
  lastHeartbeatAt: string | null; errorCode: string | null; authorizedQueuedTasks: number };
export type PersonalAgent = { id: string; projectId: string; name: string; goal: string; personality: string; instructions: string;
  privacy: Privacy; state: 'active' | 'paused' | 'archived'; createdAt: string; updatedAt: string };
export type NewPersonalAgent = { name: string; goal: string; personality?: string; instructions?: string; privacy?: Privacy };
export type UpdatePersonalAgent = Partial<Pick<PersonalAgent, 'name' | 'goal' | 'personality' | 'instructions' | 'privacy' | 'state'>>;
export type PersonalAgentScheduleRecurrence = { frequency: 'daily' } | { frequency: 'weekly'; weekdays: number[] };
export type PersonalAgentMemory = { id: string; projectId: string; agentId: string; content: string; cloudAllowed: boolean; createdAt: string };
export type PersonalAgentScheduleOccurrence = { id: string; localDateTime: string; dueAt: string | null;
  state: 'promoted' | 'skipped'; taskId: string | null; coalescedCount: number;
  coalescedThroughLocalDateTime: string | null; createdAt: string };
export type PersonalAgentSchedule = {
  id: string; projectId: string; agentId: string; objective: string; localDateTime: string; timeZone: string;
  disambiguation: 'earlier' | 'later' | null; dueAt: string; misfirePolicy: 'run_once' | 'skip'; backgroundAllowed: boolean;
  state: 'scheduled' | 'promoted' | 'skipped' | 'disabled'; taskId: string | null; createdAt: string; updatedAt: string; promotedAt: string | null;
  recurrence: PersonalAgentScheduleRecurrence | null; occurrenceIndex: number; occurrenceCount: number; lastTaskId: string | null;
  terminalReason: 'date-range-exhausted' | null;
};
export type NewPersonalAgentSchedule = {
  objective: string; localDateTime: string; timeZone: string; disambiguation?: 'earlier' | 'later';
  recurrence?: PersonalAgentScheduleRecurrence; misfirePolicy: 'run_once' | 'skip'; backgroundAllowed: boolean;
};
export type PersonalAgentEventTriggerType = 'task.failed' | 'task.blocked';
export type PersonalAgentTriggerFire = { id: string; sourceSequence: number; sourceEventType: PersonalAgentEventTriggerType;
  sourceTaskId: string; taskId: string; notificationState: 'disabled' | 'pending' | 'delivered' | 'suppressed';
  notificationDueAt: string | null; createdAt: string };
export type QuietHours = { start: string; end: string; timeZone: string };
export type PersonalAgentEventTrigger = {
  id: string; projectId: string; agentId: string; eventType: PersonalAgentEventTriggerType; objective: string;
  backgroundAllowed: boolean; notificationsEnabled: boolean; quietHours: QuietHours | null;
  state: 'enabled' | 'disabled'; lastSequence: number; createdAt: string; updatedAt: string;
};
export type NewPersonalAgentEventTrigger = {
  eventType: PersonalAgentEventTriggerType; objective: string; backgroundAllowed: boolean;
  notificationsEnabled: boolean; quietHours: QuietHours | null;
};
export type ProjectEvent = { version: 1; sequence: number; id: string; scopeId: string; correlationId: string; type: string; payload: unknown; createdAt: string };
export type ProjectEventHistoryPage = { events: ProjectEvent[]; hasMore: boolean; nextCursor: number | null };
export type ProjectArtifactMetadata = {
  id: string; projectId: string; conversationId: string | null; sourceMessageId: string | null; name: string;
  format: 'markdown'; mediaType: 'text/markdown'; byteLength: number; sha256: string; version: number; createdAt: string; updatedAt: string;
};
export type ProjectArtifact = ProjectArtifactMetadata & { content: string };
export type ProjectArtifactList = { artifacts: ProjectArtifactMetadata[]; truncated: boolean };
export type ProjectArtifactVersionMetadata = { version: number; byteLength: number; sha256: string; createdAt: string };
export type ProjectArtifactVersions = { versions: ProjectArtifactVersionMetadata[]; truncated: boolean };
export type ProjectArtifactSave = { artifact: ProjectArtifact; created: boolean; replayed: boolean };
export type ArtifactVerification = { id: string; projectId: string; artifactId: string; version: number; checkedAt: string;
  method: 'sha256-metadata-v1'; outcome: 'passed' | 'failed'; expectedSha256: string; actualSha256: string | null;
  expectedBytes: number; actualBytes: number | null; checks: { content: boolean; encoding: boolean; ancestry: boolean; current: boolean } };
export type ProjectInboxItem =
  | { id: string; kind: 'task-review'; taskId: string; title: string; state: 'verifying'; reviewMode: NonNullable<Task['reviewMode']>; createdAt: string; updatedAt: string }
  | { id: string; kind: 'tool-effect-review'; taskId: string; title: string; effectId: string; toolId: string; state: 'uncertain'; disposition: 'inconclusive' | null;
      deliveryState: 'pending' | 'dispatching' | 'delivered' | 'uncertain' | null; deliveryAttempts: number; createdAt: string; updatedAt: string }
  | { id: string; kind: 'patch-review'; taskId: string; title: string; proposalId: string; path: string; originalSha256: string; updatedSha256: string; createdAt: string; expiresAt: string; state: 'pending' | 'approved' | 'applying' | 'rolling-back'; grantExpiresAt: string | null }
  | { id: string; kind: 'verified-report'; taskId: string; title: string; state: 'completed'; evidence: string; createdAt: string; updatedAt: string }
  | { id: string; kind: 'agent-question'; taskId: string; title: string; question: string; state: 'open' | 'answered' | 'dismissed';
      revision: number; createdAt: string; updatedAt: string; answer?: string; answeredAt?: string }
  | { id: string; eventId: string; kind: 'personal-agent-notification'; triggerId: string; agentId: string; agentName: string;
      eventType: 'task.failed' | 'task.blocked'; sourceTaskId: string; title: string; taskId: string; createdAt: string;
      localReceiptState: 'available' | 'pending' | 'delivered' | 'conflict' | 'cleaned' | 'cleanup-pending' | 'cleanup-conflict' };
export type AgentQuestionAnswerResult = { question: Extract<ProjectInboxItem, { kind: 'agent-question' }>; task: Task; replayed: boolean };
export type AgentQuestionDismissResult = { question: Extract<ProjectInboxItem, { kind: 'agent-question' }>; task: Task; replayed: boolean };
export type PlanStepBudget = { maxModelCalls?: number; maxToolCalls?: number; timeoutMs?: number };
export type TaskSpecialistRole = 'general' | 'supervisor' | 'research' | 'coding' | 'document' | 'security' | 'automation' | 'testing' | 'review' |
  'personal' | 'conversation' | 'architect' | 'engineering' | 'debug' | 'qa' | 'devops' | 'ui-ux' | 'data' | 'browser' | 'windows' | 'memory' | 'voice' | 'verification';
export type PlanEvidenceTool = 'mcp.read' | 'skill.loadResources' | 'browser.readPage' | 'browser.readAccessibilityTree' | 'browser.analyzeScreenshotLocally';
export type PlanAcceptanceCheck = { kind: 'tool-succeeded'; toolId: PlanEvidenceTool } |
  { kind: 'workspace-file-sha256'; path: string; sha256: string };
export type TaskPlanStep = { id: string; objective: string; acceptance: string; dependsOn: string[];
  milestone?: boolean;
  parallelReadOnly?: boolean;
  specialist?: TaskSpecialistRole; acceptanceCheck?: PlanAcceptanceCheck; budget?: PlanStepBudget };
export type TaskPlan = { revision: number; steps: TaskPlanStep[]; createdAt: string };
export type PlanStepReadiness = 'queued' | 'ready' | 'waiting' | 'blocked' | 'running' | 'completed' | 'failed' | 'cancelled';
export type TaskPlanMilestone = { stepId: string; state: PlanStepReadiness;
  evidence: { reportSha256: string; checkedFileClaims: number } | null; reusedFromRevision?: number };
export type TaskPlanResponse = { plan: TaskPlan | null; readiness: Record<string, PlanStepReadiness> | null; milestones?: TaskPlanMilestone[] };
export type AgentAssignmentRole = 'research' | 'coding' | 'document' | 'security' | 'automation' | 'testing' | 'review' |
  'personal' | 'conversation' | 'architect' | 'engineering' | 'debug' | 'qa' | 'devops' | 'ui-ux' | 'data' | 'browser' | 'windows' | 'memory' | 'voice' | 'verification';
export type AgentAssignmentBudget = { maxModelCalls: number; maxToolCalls: number; timeoutMs: number };
export type AgentAssignmentClaim = { key: string; value: string; support: string };
export type AgentAssignmentResult = { id: string; attempt: number; evidence: string; claimState: 'reported';
  claims: AgentAssignmentClaim[]; reportedAt: string; updatedAt: string };
export type AgentAssignmentConflictReview =
  | { fingerprint: string; decision: 'select'; selectedResultId: string; note: string }
  | { fingerprint: string; decision: 'keep-unresolved'; note: string };
export type AgentAssignmentConflict = { key: string; fingerprint: string; status: 'unresolved' | 'human-selected';
  observations: Array<{ assignmentId: string; childTaskId: string; resultId: string; specialist: AgentAssignmentRole;
    value: string; support: string; claimState: AgentAssignmentResult['claimState']; reportedAt: string }>;
  disposition: { decision: AgentAssignmentConflictReview['decision']; selectedResultId: string | null; note: string; reviewedAt: string } | null };
export type AgentAssignment = { id: string; projectId: string; parentTaskId: string; childTaskId: string; specialist: AgentAssignmentRole;
  objective: string; acceptance: string; budget: AgentAssignmentBudget; createdAt: string; childTask: Task; workspaceBound: boolean;
  workspaceClaims: Array<{ kind: 'workspace.readText'; path: string; sha256: string }>; results: AgentAssignmentResult[]; attemptsRemaining: number };
export type AgentAssignmentList = { assignments: AgentAssignment[]; conflicts: AgentAssignmentConflict[]; canCreate: boolean; remaining: number };
export type AgentSupervisorRun = { id: string; projectId: string; parentTaskId: string;
  state: 'queued' | 'running' | 'cancelling' | 'needs-review' | 'completed' | 'cancelled';
  concurrencyLimit: number; createdAt: string; updatedAt: string; startedAt: string | null;
  deadlineAt: string;
  children: Array<{ assignmentId: string; childTaskId: string; planRevision: number; specialist: AgentAssignmentRole; taskState: AgentSupervisorTaskState; ordinal: number }> };
export type AgentSupervisorRecoveryPreview = { sourceRunId: string; parentTaskId: string; eligible: boolean;
  reason: string | null; fingerprint: string | null; childCount: number; conflictCount: number };
export type AgentSupervisorRecoveryPrepared = { packetId: string; sourceRunId: string; fingerprint: string; created: boolean };
export type AgentSupervisorSynthesisDraft = { summary: string; findings: Array<{ statement: string; reportIds: string[] }>;
  unresolvedConflictKeys: string[]; missingEvidence: string[] };
export type AgentSupervisorSynthesisRecord = { packetId: string; sourceRunId: string; parentTaskId: string; fingerprint: string;
  state: 'prepared' | 'generating' | 'ready' | 'consumed' | 'stale'; draft: AgentSupervisorSynthesisDraft | null; model: string | null; createdAt: string | null };
export type AgentSupervisorSynthesisPreview = { sourceRunId: string; parentTaskId: string; eligible: boolean; reason: string | null;
  fingerprint: string | null; childCount: number; conflictCount: number };
export type AgentSupervisorSynthesisView = { preview: AgentSupervisorSynthesisPreview; record: AgentSupervisorSynthesisRecord | null };
export type TerminalSession = { id: string; command: string; cwd: string; transport?: 'conpty' | 'pipes'; state: 'starting' | 'running' | 'exited' | 'interrupted' | 'failed'; exitCode: number | null; signal: string | null; outputTruncated: boolean; events: Array<{ sequence: number; stream: 'stdout' | 'stderr' | 'state'; text: string; at: string }> };
export type TerminalSessionSummary = { id: string; projectId: string; command: string; cwd: string; state: TerminalSession['state']; exitCode: number | null; signal: string | null; outputTruncated: boolean; createdAt: string; updatedAt: string; eventCount: number };
export type WorkspaceBrowserDirectory = { path: string; entries: Array<{ name: string; path: string; kind: 'file' | 'directory'; size: number }>; truncated: boolean };
export type IsolatedTestResult = { exitCode: number | null; timedOut: boolean; files: number; tests: number; truncated: boolean; output: string; durationMs: number;
  scope: 'all' | 'selected'; selectedPaths: string[]; snapshotFingerprint: string; sourceFingerprint: string;
  preparationFingerprint: string; compilerVersion: string; complete: boolean };

/** Parse exact workspace-relative test paths, one per line. */
export function parseSelectedTestPaths(value: string): { paths: string[]; error: string | null } {
  const paths = value.split(/\r?\n/u).map(path => path.trim()).filter(Boolean);
  if (!paths.length) return { paths: [], error: 'Enter at least one test file path.' };
  if (paths.length > 16) return { paths: [], error: 'Select up to 16 test files.' };
  if (new Set(paths).size !== paths.length) return { paths: [], error: 'Remove duplicate test file paths.' };
  if (paths.some(path => path.length > 240 || !/^[a-zA-Z0-9_. /-]+$/u.test(path) ||
      path.split('/').some(part => !part || part === '.' || part === '..') || !/\.(test|spec)\.(js|mjs|cjs|ts|tsx|mts|cts)$/iu.test(path))) {
    return { paths: [], error: 'Use exact relative .test or .spec file paths without empty, dot, or parent segments.' };
  }
  return { paths, error: null };
}
export type WorkspaceEvidence = { id: string; taskId: string; kind: 'check' | 'lint' | 'build' | 'test'; sourceFingerprint: string;
  snapshotFingerprint?: string; preparationFingerprint?: string; compilerVersion?: string; resultFingerprint: string;
  success: boolean; complete: boolean; files: number; durationMs: number; createdAt: string; current: boolean };
export type WorkspaceVerificationReceipt = { schemaVersion: 1; taskId: string; completedRevision: number;
  attestation: { version: 1; sourceSha256: string; testSnapshotSha256: string; reviewSha256: string; claimsSha256: string; evidenceIds: string[] } };
export type WorkspaceVerificationFreshness = { schemaVersion: 1; taskId: string; completedRevision: number; observedAt: string;
  source: 'matches' | 'changed' | 'incomplete'; tests: 'matches' | 'changed' | 'incomplete' };
export type IndependentWorkspaceReview = {
  sourceFingerprint: string; testSnapshotFingerprint: string; reviewFingerprint: string; filesReviewed: number; filesAvailable: number; truncated: boolean;
  findings: Array<{ path: string; line: number; rule: 'dynamic-code' | 'unsafe-html' | 'tls-verification-disabled' | 'shell-execution' | 'local-missing-export' | 'unresolved-relative-module' | 'type-only-import-required' | 'type-only-value-use' | 'syntax-error' | 'local-type-mismatch' | 'incomplete-return-path' | 'unreachable-code' | 'switch-fallthrough' | 'nullable-access'; severity: 'high' | 'review' }>;
  evidence: Array<{ id: string; kind: WorkspaceEvidence['kind']; success: boolean; complete: boolean; current: boolean }>;
  limitation: string;
};
export type WorkspaceReviewAcknowledgment = { reviewFingerprint: string;
  acknowledgments: Array<{ path: string; line: number; rule: string; rationale: string }> };
export type WorkspaceValidation = { diagnostics: Array<{ path: string | null; line: number | null; column: number | null; code: number; message: string; severity: 'error' | 'warning' | 'other' }>; filesChecked: number; sourceFingerprint: string; truncated: boolean; durationMs: number; mode: 'bounded-typescript'; build?: { success: boolean; truncated: boolean; outputs: Array<{ path: string; bytes: number; sha256: string }> } };
export type WorkspaceBrowserFile = { path: string; text: string; sha256: string; bytes: number };
export type WorkspaceBrowserSearch = { matches: Array<{ path: string; line: number; excerpt: string }>;
  filesScanned: number; bytesScanned: number; truncated: boolean };
export type WorkspacePatchProposal = { id: string; originalSha256: string; updatedSha256: string };
export type WorkspaceProposalVerification = { proposalId: string; originalSha256: string; updatedSha256: string; sourceFingerprint: string;
  filesChecked: number; baselineErrors: number; resultingErrors: number; introducedErrors: number; buildSucceeded: boolean;
  diagnostics: Array<{ path: string | null; line: number | null; column: number | null; code: number }>; mode: 'bounded-typescript-overlay' };
export type Privacy = 'local-only' | 'cloud-assisted';
export type TaskExecutionEngine = 'native' | 'codex-app-server';
export type BrowserFormAction = {
  kind: 'submit-form';
  formId: string;
  fieldName: string;
  value: string;
  submitButtonId: string;
  destinationUrl: string;
};
export type BrowserLinkAction = { kind: 'navigate-link'; anchorId: string; destinationUrl: string };
export type BrowserDownloadMediaType = 'text/plain' | 'text/csv' | 'application/json' | 'application/pdf';
export type BrowserDownloadAction = { kind: 'download-link'; anchorId: string; destinationUrl: string; fileName: string;
  mediaType: BrowserDownloadMediaType; maxBytes: number };
export type BrowserAction = BrowserFormAction | BrowserLinkAction | BrowserDownloadAction;
export type BrowserDownloadReceipt = { id: string; fileName: string; mediaType: BrowserDownloadMediaType; byteLength: number; expiresAt: string };
export type BrowserTaskResponse = Task & { browserDownload?: BrowserDownloadReceipt };
export type BrowserUploadMediaType = 'text/plain' | 'text/csv' | 'application/json' | 'application/pdf';
export type BrowserUploadRequest = {
  formId: string; inputId: string; fieldName: string; submitButtonId: string; destinationUrl: string;
  fileName: string; mediaType: BrowserUploadMediaType; contentBase64: string;
};
export type BrowserRuntimeStatus = {
  available: boolean;
  accessScope: 'one-task-at-a-time';
  networkScope: 'loopback-only';
  sessionLifetime: 'task';
};
export const MAX_BROWSER_TASK_UPLOAD_BYTES = 512 * 1024;
export const MAX_BROWSER_TASK_DOWNLOAD_BYTES = 512 * 1024;
export type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type CapabilitySource = 'operator-declared' | 'provider-reported' | 'unknown';
export type CatalogHealth = { checkedAt: string; lastSuccessfulAt: string | null;
  failure: 'authentication-required' | 'discovery-unavailable' | null; historyAvailable: boolean;
  lastSuccessfulModelCount: number | null; removedModelCount: number | null };
export type Model = { id: string; providerId: string; kind: 'local' | 'cloud-gateway'; capabilities?: string[]; reasoningEfforts?: ReasoningEffort[]; capabilitySource?: CapabilitySource };
export type Probe = { providerId: string; status: 'available' | 'auth-required' | 'unavailable'; models: Model[]; health?: CatalogHealth };
export type ModelRoutingObservation = { providerId: string; modelId: string; workload: string; count: number;
  elapsedMs: number; failureRate: number; ageMs: number };
export type ModelCapabilityReport = { checkedAt: string; checks: Record<'chat' | 'stream' | 'structured-output' | 'tools', {
  outcome: 'passed' | 'invalid-result' | 'authentication-required' | 'unavailable' | 'timeout'; elapsedMs: number }> };
export type LocalVisionModel = { id: string; providerId: string; kind: 'local'; capabilities: ['vision'];
  capabilitySource: 'ollama-api-show'; verifiedAt: string };
export type CodexAppServerStatus =
  | { available: true; version?: string; transport: 'stdio'; inferenceStarted: false }
  | { available: false; reason: string; transport: 'stdio'; inferenceStarted: false };
export type CodexEngineeringStatus =
  | { available: true }
  | { available: false; reason: string };
export type WindowsUiaStatus = { available: boolean; reason?: string; actionApprovalRequired: true; interactiveSessionRequired: true };
export type WindowsUiaTarget = { id: string; processName: string; title: string; foreground: boolean };
export type WindowsUiaNode = { depth: number; controlType: number; automationId: string; password: boolean; focused: boolean;
  toggleState?: 0 | 1 | 2; selected?: boolean;
  name: string; bounds: { left: number; top: number; right: number; bottom: number } };
export type WindowsUiaTree = { nodes: WindowsUiaNode[]; visited: number; truncated: boolean };
export type WindowsUiaCapture = { format: 'png'; width: number; height: number; dpi: number; data: string };
export type WindowsUiaAction =
  | { kind: 'set-value'; controlType: 50004 | 50030; automationId: string; expectedName: string; expectedBounds: WindowsUiaNode['bounds']; value: string }
  | { kind: 'invoke'; controlType: 50000 | 50011; automationId: string; expectedName: string; expectedBounds: WindowsUiaNode['bounds'] }
  | { kind: 'toggle'; controlType: 50002; automationId: string; expectedName: string; expectedBounds: WindowsUiaNode['bounds']; expectedState: 0 | 1 }
  | { kind: 'select'; controlType: 50013; automationId: string; expectedName: string; expectedBounds: WindowsUiaNode['bounds']; expectedSelected: false };
export type ChatResponse = { choices?: Array<{ message?: { content?: unknown } }>; citations?: MessageCitation[]; citationReceipt?: CitationReceipt; modelProvenance?: ModelProvenance | null };
export type McpTool = { name: string; description?: string; inputSchema: Record<string, unknown> };
export type McpContentCatalog = {
  resources: Array<{ uri: string; name: string; description?: string; mimeType?: string }>;
  prompts: Array<{ name: string; description?: string; arguments?: Array<{ name: string; description?: string; required?: boolean }> }>;
};
export type McpToolResult = { content: Array<{ type: string; text?: string }>; isError?: boolean };
export type PluginPermission = 'mcp.read' | 'skills.read';
export type ProjectSkillCatalogItem = { name: string; version: string; scope: 'project' | 'user' | 'plugin'; sourceId: string; editable: boolean };
export type PluginCatalogEntry = { id: string; name: string; description: string; publisher: string; versions: string[]; permissions: PluginPermission[]; executableCodeSupported: false };
export type ProjectPlugin = { id: string; name: string; description: string; publisher: string; version: string; status: 'enabled' | 'disabled' | 'revoked'; permissions: PluginPermission[]; grantedPermissions: PluginPermission[]; manifestSha256: string; installedAt: string; updatedAt: string; revokedAt: string | null; executionMode: 'declarative'; mcpTools: string[]; skills: Array<{ id: string; description: string }> };
export type PluginMutation = Pick<ProjectPlugin, 'id' | 'name' | 'description' | 'publisher' | 'version' | 'status' | 'permissions' | 'grantedPermissions' | 'manifestSha256' | 'executionMode' | 'mcpTools' | 'skills'>;
export type ImportedPluginManifest = Pick<ProjectPlugin, 'id' | 'name' | 'description' | 'publisher' | 'version' | 'permissions' | 'executionMode' | 'mcpTools'> & {
  configurationSchema: Array<{ key: string; type: 'string'; description: string; defaultValue: string; maxLength: number } |
    { key: string; type: 'boolean'; description: string; defaultValue: boolean } |
    { key: string; type: 'integer'; description: string; defaultValue: number; minimum: number; maximum: number }>;
  skills: Array<{ id: string; description: string; instructions: string }>;
};
export type PluginImportPreview = { manifest: ImportedPluginManifest; sha256: string };
export type PluginSkill = { pluginId: string; pluginVersion: string; id: string; description: string; instructions: string };

/** Codex can only receive Engineering work in cloud-assisted mode. */
export function effectiveTaskExecutionEngine(privacy: Privacy, engine: TaskExecutionEngine): TaskExecutionEngine {
  return privacy === 'local-only' && engine === 'codex-app-server' ? 'native' : engine;
}

/** Conversational modes keep their provider requirement; the Codex Engineering lane does not use ModelRegistry. */
export function taskExecutionRequiresModel(mode: ConversationMode, privacy: Privacy, engine: TaskExecutionEngine): boolean {
  return !(mode === 'engineering' && effectiveTaskExecutionEngine(privacy, engine) === 'codex-app-server');
}

export class ApiError extends Error {
  constructor(public readonly status: number, public readonly code: string, public readonly retryAfterMs?: number) {
    super(code.replaceAll('_', ' ').toLowerCase());
  }
}

export type LocalImageTransformOptions = { format: 'png' | 'jpeg'; width?: number; height?: number; quality?: number };
export type LocalImageGenerationInput = { prompt: string; width: number; height: number; steps: number; seed?: number };
export type LocalImageEditInput = LocalImageGenerationInput & { denoising: number };
export type ArtifactChartInput = { type: 'bar' | 'line'; title: string; labels: string[]; series: Array<{ name: string; values: number[] }> };
export type ArtifactDiagramInput = { title: string; nodes: Array<{ id: string; label: string }>; edges: Array<{ from: string; to: string; label?: string }> };
export type LocalImageComparison = { width: number; height: number; pixels: number; changedPixels: number; changedFraction: number;
  meanAbsoluteChannelDifference: number; maxChannelDifference: number; differenceData?: string };

export function readOpenAiEvent(data: string): string | null {
  if (data === '[DONE]') return null;
  const parsed: unknown = JSON.parse(data);
  if (parsed && typeof parsed === 'object' && 'error' in parsed) {
    throw new Error('The provider reported a streaming error.');
  }
  if (!parsed || typeof parsed !== 'object' || !('choices' in parsed) || !Array.isArray(parsed.choices)) return '';
  const first: unknown = parsed.choices[0];
  if (!first || typeof first !== 'object' || !('delta' in first) || !first.delta || typeof first.delta !== 'object' || !('content' in first.delta)) return '';
  return typeof first.delta.content === 'string' ? first.delta.content : '';
}

/** Keep only the minimal hash-bound citation reference understood by the source preview API. */
export function safeMessageCitations(value: unknown): MessageCitation[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 20).flatMap(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const citation = item as Record<string, unknown>;
    if (typeof citation.sourceId !== 'string' || !citation.sourceId.trim() || citation.sourceId.length > 128 ||
        /[\u0000-\u001f\u007f]/.test(citation.sourceId) ||
        typeof citation.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(citation.sha256) ||
        !Number.isSafeInteger(citation.startLine) || !Number.isSafeInteger(citation.endLine) ||
        (citation.startLine as number) < 1 || (citation.endLine as number) < (citation.startLine as number) ||
        (citation.endLine as number) - (citation.startLine as number) + 1 > 200) return [];
    return [{ sourceId: citation.sourceId, sha256: citation.sha256,
      startLine: citation.startLine as number, endLine: citation.endLine as number }];
  });
}

export function safeCitationReceipt(value: unknown): CitationReceipt {
  return typeof value === 'string' && value.length > 0 && value.length <= 2048 ? value : null;
}

function readCitationEnvelope(data: string): ChatCitationEnvelope {
  const parsed: unknown = JSON.parse(data);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { citations: [], citationReceipt: null, modelProvenance: null };
  const value = parsed as Record<string, unknown>;
  return { citations: safeMessageCitations(value.citations), citationReceipt: safeCitationReceipt(value.citationReceipt), modelProvenance: safeModelProvenance(value.modelProvenance) };
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 16_384;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

export type PluginConfiguration = Record<string, string | number | boolean>;
type ConfigurationField = { key: string; description: string } & (
  { type: 'string'; defaultValue: string; maxLength: number } |
  { type: 'integer'; defaultValue: number; minimum: number; maximum: number } |
  { type: 'boolean'; defaultValue: boolean }
);
type PluginSettings = { configurationSchema: ConfigurationField[]; configuration: PluginConfiguration };

function pluginSettingsPath(projectId: string, pluginId: string) {
  return `/v1/projects/${encodeURIComponent(projectId)}/plugins/${encodeURIComponent(pluginId)}/configuration`;
}

export type EffectDisposition = 'observed' | 'not-observed' | 'inconclusive';

export type DiagnosticSnapshot = {
  schemaVersion: 1; enabled: boolean; capacity: number; dropped: number;
  processResources?: { elapsedMs: number; cpuUserMs: number; cpuSystemMs: number; rssBytes: number;
    heapUsedBytes: number; externalBytes: number; eventLoopUtilization: number };
  events: Array<{ timestamp: string; traceId: string; operation: string; outcome: string; durationMs: number;
    inputTokens?: number; outputTokens?: number; spanId?: string; parentSpanId?: string; startedAt?: string }>;
  statistics: Array<{ operation: string; count: number; outcomes: {
    ok: number; failed: number; cancelled: number; timeout: number; blocked: number
  }; latencyMs: { p50: number; p95: number } }>;
};
export type InferenceAdmissionStatus = Record<'local' | 'cloud-gateway', { active: number; queued: number; limit: number }>;
export type DiagnosticTraceExport = Pick<DiagnosticSnapshot, 'schemaVersion' | 'events' | 'statistics'> & {
  traceId: string; possiblyIncomplete: boolean;
};
export type DiagnosticTaskExport = Pick<DiagnosticSnapshot, 'schemaVersion' | 'events' | 'statistics'> & {
  taskReference: string; possiblyIncomplete: boolean;
};

export function createApi(token: string) {
  async function exportArtifactPng(projectId: string, kind: 'chart' | 'diagram', input: ArtifactChartInput | ArtifactDiagramInput, signal?: AbortSignal): Promise<Blob> {
    const response = await fetch(`/v1/projects/${encodeURIComponent(projectId)}/artifacts/${kind}s/export.png`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input), cache: 'no-store', ...(signal ? { signal } : {})
    });
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => null);
      throw new ApiError(response.status, body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : `HTTP_${response.status}`);
    }
    const invalid = () => new ApiError(502, 'ARTIFACT_PNG_RESPONSE_INVALID');
    if (response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'image/png' || !response.body) {
      void response.body?.cancel().catch(() => {});
      throw invalid();
    }
    const reader = response.body.getReader(), chunks: ArrayBuffer[] = [];
    let size = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > 4 * 1024 * 1024) { await reader.cancel(); throw invalid(); }
        chunks.push(Uint8Array.from(part.value).buffer);
      }
    } finally { reader.releaseLock(); }
    if (size < 24) throw invalid();
    const blob = new Blob(chunks, { type: 'image/png' });
    const header = new Uint8Array(await blob.slice(0, 24).arrayBuffer());
    const signature = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82];
    if (signature.some((byte, index) => header[index] !== byte)) throw invalid();
    const dimensions = new DataView(header.buffer, header.byteOffset, header.byteLength);
    if (dimensions.getUint32(16) !== 960 || dimensions.getUint32(20) !== (kind === 'chart' ? 540 : 720)) throw invalid();
    return blob;
  }
  async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const headers = new Headers(options.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (options.body) headers.set('Content-Type', 'application/json');
    const { signal, ...requestOptions } = options;
    const response = await fetch(path, { ...requestOptions, headers, cache: 'no-store', ...(signal !== undefined ? { signal } : {}) });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const code = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error : `HTTP_${response.status}`;
      throw new ApiError(response.status, code);
    }
    return body as T;
  }

  return {
    ...createProjectImageAssetsClient(token),
    analyzeProjectImage: (projectId: string, imageId: string, input: { model: string; providerId: string; prompt: string; consent: true }, signal?: AbortSignal) =>
      request<{ text: string; model: string; providerId: string; kind: 'local'; imageSha256: string }>(
        `/v1/projects/${encodeURIComponent(projectId)}/image-assets/${encodeURIComponent(imageId)}/analyze`,
        { method: 'POST', body: JSON.stringify(input), ...(signal ? { signal } : {}) }),
    inferenceAdmission: (signal?: AbortSignal) => request<InferenceAdmissionStatus>('/v1/system/inference-admission', { signal }),
    downloadResearchReportDocument: (projectId: string, reportId: string, revision: number, format: 'pdf' | 'docx' | 'pptx', signal?: AbortSignal) =>
      downloadResearchReportDocument(token, projectId, reportId, revision, format, signal),
    realtimeVoiceStatus: (projectId: string, signal?: AbortSignal) =>
      request<RealtimeVoiceStatus>(`/v1/projects/${encodeURIComponent(projectId)}/realtime/status`, { signal }),
    createRealtimeVoiceSession: (projectId: string, signal?: AbortSignal, transcriptionConsent = false) =>
      request<RealtimeVoiceSession>(`/v1/projects/${encodeURIComponent(projectId)}/realtime/session`, {
        method: 'POST', signal, headers: { 'x-echa-voice-consent': 'live-audio-to-openai',
          ...(transcriptionConsent ? { 'x-echa-transcription-consent': 'cloud-transcription' } : {}) }
      }),
    projectModelPreference: async (projectId: string, signal?: AbortSignal): Promise<ProjectModelPreference> =>
      parseProjectModelPreference(await request<unknown>(`/v1/projects/${encodeURIComponent(projectId)}/model-preference`, { signal })),
    updateProjectModelPreference: async (projectId: string, revision: number, route: ProjectModelRoute | null, privacy: Privacy, signal?: AbortSignal): Promise<ProjectModelPreference> =>
      parseProjectModelPreference(await request<unknown>(`/v1/projects/${encodeURIComponent(projectId)}/model-preference`, {
        method: 'PUT', body: JSON.stringify({ revision, route, privacy }), ...(signal ? { signal } : {})
      })),
    exportArtifactChartPng: (projectId: string, chart: ArtifactChartInput, signal?: AbortSignal) => exportArtifactPng(projectId, 'chart', chart, signal),
    exportArtifactDiagramPng: (projectId: string, diagram: ArtifactDiagramInput, signal?: AbortSignal) => exportArtifactPng(projectId, 'diagram', diagram, signal),
    profileLocalDataset: async (projectId: string, file: Blob, format: 'csv' | 'tsv', signal?: AbortSignal): Promise<LocalDatasetProfile> => {
      if (!file.size || file.size > 2 * 1024 * 1024 || !['csv', 'tsv'].includes(format)) throw new ApiError(400, 'DATASET_INPUT_INVALID');
      const response = await fetch(`/v1/projects/${encodeURIComponent(projectId)}/datasets/profile?format=${format}`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': format === 'csv' ? 'text/csv' : 'text/tab-separated-values' },
        body: file, cache: 'no-store', ...(signal ? { signal } : {})
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new ApiError(response.status, body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : `HTTP_${response.status}`);
      if (!body || typeof body !== 'object' || !('profile' in body) || !isLocalDatasetProfile(body.profile, format))
        throw new ApiError(502, 'DATASET_RESPONSE_INVALID');
      return body.profile;
    },
    localVideoFrameStatus: async (projectId: string, signal?: AbortSignal): Promise<{ configured: boolean }> => {
      const result = await request<unknown>(`/v1/projects/${encodeURIComponent(projectId)}/video/frames/status`, { signal });
      if (!result || typeof result !== 'object' || !('configured' in result) || typeof result.configured !== 'boolean')
        throw new ApiError(502, 'VIDEO_RESPONSE_INVALID');
      return { configured: result.configured };
    },
    extractLocalVideoFrame: async (projectId: string, file: Blob, seconds: number, signal?: AbortSignal): Promise<Blob> => {
      if (!file.size || file.size > 32 * 1024 * 1024 || file.type !== 'video/mp4' ||
          !Number.isFinite(seconds) || seconds < 0 || seconds > 3600) throw new ApiError(400, 'VIDEO_FRAME_INPUT_INVALID');
      const response = await fetch(`/v1/projects/${encodeURIComponent(projectId)}/video/frames?seconds=${encodeURIComponent(String(seconds))}`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'video/mp4' }, body: file,
        cache: 'no-store', ...(signal ? { signal } : {})
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        throw new ApiError(response.status, body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : `HTTP_${response.status}`);
      }
      const width = Number(response.headers.get('x-image-width')), height = Number(response.headers.get('x-image-height'));
      if (response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'image/png' ||
          !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 768 || height > 768 || !response.body) {
        void response.body?.cancel().catch(() => {});
        throw new ApiError(502, 'VIDEO_RESPONSE_INVALID');
      }
      const reader = response.body.getReader(), chunks: ArrayBuffer[] = [];
      let size = 0;
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.byteLength;
          if (size > 8 * 1024 * 1024) { await reader.cancel(); throw new ApiError(502, 'VIDEO_RESPONSE_INVALID'); }
          chunks.push(Uint8Array.from(part.value).buffer);
        }
      } finally { reader.releaseLock(); }
      if (!size) throw new ApiError(502, 'VIDEO_RESPONSE_INVALID');
      return new Blob(chunks, { type: 'image/png' });
    },
    exportArtifactDiagram: async (projectId: string, diagram: ArtifactDiagramInput, signal?: AbortSignal): Promise<Blob> => {
      const response = await fetch(`/v1/projects/${encodeURIComponent(projectId)}/artifacts/diagrams/export.svg`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(diagram), cache: 'no-store', ...(signal ? { signal } : {})
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        throw new ApiError(response.status, body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : `HTTP_${response.status}`);
      }
      if (response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'image/svg+xml' || !response.body) {
        void response.body?.cancel().catch(() => {});
        throw new ApiError(502, 'ARTIFACT_DIAGRAM_RESPONSE_INVALID');
      }
      const reader = response.body.getReader(), chunks: ArrayBuffer[] = [];
      let size = 0;
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.byteLength;
          if (size > 1_000_000) { await reader.cancel(); throw new ApiError(502, 'ARTIFACT_DIAGRAM_RESPONSE_INVALID'); }
          chunks.push(Uint8Array.from(part.value).buffer);
        }
      } finally { reader.releaseLock(); }
      if (!size) throw new ApiError(502, 'ARTIFACT_DIAGRAM_RESPONSE_INVALID');
      return new Blob(chunks, { type: 'image/svg+xml' });
    },
    exportArtifactChart: async (projectId: string, chart: ArtifactChartInput, signal?: AbortSignal): Promise<Blob> => {
      const response = await fetch(`/v1/projects/${encodeURIComponent(projectId)}/artifacts/charts/export.svg`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(chart), cache: 'no-store', ...(signal ? { signal } : {})
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        throw new ApiError(response.status, body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : `HTTP_${response.status}`);
      }
      if (response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'image/svg+xml' || !response.body) {
        void response.body?.cancel().catch(() => {});
        throw new ApiError(502, 'ARTIFACT_CHART_RESPONSE_INVALID');
      }
      const reader = response.body.getReader(), chunks: ArrayBuffer[] = [];
      let size = 0;
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.byteLength;
          if (size > 1_000_000) { await reader.cancel(); throw new ApiError(502, 'ARTIFACT_CHART_RESPONSE_INVALID'); }
          chunks.push(Uint8Array.from(part.value).buffer);
        }
      } finally { reader.releaseLock(); }
      if (!size) throw new ApiError(502, 'ARTIFACT_CHART_RESPONSE_INVALID');
      return new Blob(chunks, { type: 'image/svg+xml' });
    },
    localImageEditStatus: async (projectId: string, signal?: AbortSignal): Promise<{ configured: boolean }> => {
      const result = await request<unknown>(`/v1/projects/${encodeURIComponent(projectId)}/images/edit/status`, { signal });
      if (!result || typeof result !== 'object' || !('configured' in result) || typeof result.configured !== 'boolean')
        throw new ApiError(502, 'IMAGE_RESPONSE_INVALID');
      return { configured: result.configured };
    },
    editLocalImage: async (projectId: string, source: Blob, input: LocalImageEditInput, signal?: AbortSignal): Promise<Blob> => {
      if (!source.size || source.size > 8 * 1024 * 1024 || !['image/png', 'image/jpeg'].includes(source.type))
        throw new ApiError(400, 'IMAGE_EDIT_INPUT_INVALID');
      const form = new FormData();
      form.set('source', source, source.type === 'image/png' ? 'source.png' : 'source.jpg');
      form.set('options', JSON.stringify(input));
      const response = await fetch(`/v1/projects/${encodeURIComponent(projectId)}/images/edit`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form, cache: 'no-store', ...(signal ? { signal } : {})
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        throw new ApiError(response.status, body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : `HTTP_${response.status}`);
      }
      if (response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'image/png' ||
          response.headers.get('x-image-width') !== String(input.width) || response.headers.get('x-image-height') !== String(input.height) || !response.body) {
        void response.body?.cancel().catch(() => {});
        throw new ApiError(502, 'IMAGE_RESPONSE_INVALID');
      }
      const reader = response.body.getReader(), chunks: ArrayBuffer[] = [];
      let size = 0;
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.byteLength;
          if (size > 8 * 1024 * 1024) { await reader.cancel(); throw new ApiError(502, 'IMAGE_OUTPUT_LIMIT'); }
          chunks.push(Uint8Array.from(part.value).buffer);
        }
      } finally { reader.releaseLock(); }
      if (!size) throw new ApiError(502, 'IMAGE_RESPONSE_INVALID');
      return new Blob(chunks, { type: 'image/png' });
    },
    localImageGenerationStatus: async (projectId: string, signal?: AbortSignal): Promise<{ configured: boolean }> => {
      const result = await request<unknown>(`/v1/projects/${encodeURIComponent(projectId)}/images/generation/status`, { signal });
      if (!result || typeof result !== 'object' || !('configured' in result) || typeof result.configured !== 'boolean')
        throw new ApiError(502, 'IMAGE_RESPONSE_INVALID');
      return { configured: result.configured };
    },
    generateLocalImage: async (projectId: string, input: LocalImageGenerationInput, signal?: AbortSignal): Promise<Blob> => {
      const response = await fetch(`/v1/projects/${encodeURIComponent(projectId)}/images/generate`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(input), cache: 'no-store', ...(signal ? { signal } : {})
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        throw new ApiError(response.status, body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : `HTTP_${response.status}`);
      }
      if (response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'image/png' ||
          response.headers.get('x-image-width') !== String(input.width) || response.headers.get('x-image-height') !== String(input.height) || !response.body) {
        void response.body?.cancel().catch(() => {});
        throw new ApiError(502, 'IMAGE_RESPONSE_INVALID');
      }
      const reader = response.body.getReader(), chunks: ArrayBuffer[] = [];
      let size = 0;
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.byteLength;
          if (size > 8 * 1024 * 1024) { await reader.cancel(); throw new ApiError(502, 'IMAGE_OUTPUT_LIMIT'); }
          chunks.push(Uint8Array.from(part.value).buffer);
        }
      } finally { reader.releaseLock(); }
      if (!size) throw new ApiError(502, 'IMAGE_RESPONSE_INVALID');
      return new Blob(chunks, { type: 'image/png' });
    },
    compareLocalImages: async (projectId: string, first: Blob, second: Blob, difference: boolean, signal?: AbortSignal): Promise<LocalImageComparison> => {
      const max = 8 * 1024 * 1024;
      if ([first, second].some(file => !file.size || file.size > max || !['image/png', 'image/jpeg'].includes(file.type))) throw new ApiError(400, 'IMAGE_INPUT_INVALID');
      const encode = async (file: Blob) => {
        const bytes = new Uint8Array(await file.arrayBuffer());
        let binary = '';
        for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        return btoa(binary);
      };
      const [left, right] = await Promise.all([encode(first), encode(second)]);
      const result = await request<LocalImageComparison>(`/v1/projects/${encodeURIComponent(projectId)}/images/compare`, {
        method: 'POST', body: JSON.stringify({ first: left, second: right, difference }), ...(signal ? { signal } : {})
      });
      if (!result || !Number.isInteger(result.width) || !Number.isInteger(result.height) || result.width < 1 || result.height < 1 ||
          result.width > 4096 || result.height > 4096 || result.pixels !== result.width * result.height || result.pixels > 12_000_000 ||
          !Number.isInteger(result.changedPixels) || result.changedPixels < 0 || result.changedPixels > result.pixels ||
          result.changedFraction !== result.changedPixels / result.pixels || !Number.isFinite(result.meanAbsoluteChannelDifference) ||
          result.meanAbsoluteChannelDifference < 0 || result.meanAbsoluteChannelDifference > 255 || !Number.isInteger(result.maxChannelDifference) ||
          result.maxChannelDifference < 0 || result.maxChannelDifference > 255 ||
          (difference ? typeof result.differenceData !== 'string' || !result.differenceData.startsWith('data:image/png;base64,') || result.differenceData.length > 11_184_834 : result.differenceData !== undefined)) {
        throw new ApiError(502, 'IMAGE_RESPONSE_INVALID');
      }
      return result;
    },
    transformLocalImage: async (projectId: string, file: Blob, options: LocalImageTransformOptions, signal?: AbortSignal): Promise<Blob> => {
      const limit = 8 * 1024 * 1024;
      if (file.size > limit || !['image/png', 'image/jpeg'].includes(file.type)) throw new ApiError(400, 'IMAGE_INPUT_INVALID');
      const query = new URLSearchParams({ format: options.format });
      for (const key of ['width', 'height', 'quality'] as const) if (options[key] !== undefined) query.set(key, String(options[key]));
      const response = await fetch(`/v1/projects/${encodeURIComponent(projectId)}/images/transform?${query}`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': file.type }, body: file,
        cache: 'no-store', ...(signal ? { signal } : {})
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        throw new ApiError(response.status, body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : `HTTP_${response.status}`);
      }
      const mediaType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
      if (mediaType !== (options.format === 'png' ? 'image/png' : 'image/jpeg') || !response.body) throw new ApiError(502, 'IMAGE_RESPONSE_INVALID');
      const reader = response.body.getReader(), chunks: ArrayBuffer[] = [];
      let size = 0;
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.byteLength;
          if (size > limit) { await reader.cancel(); throw new ApiError(502, 'IMAGE_OUTPUT_LIMIT'); }
          chunks.push(Uint8Array.from(part.value).buffer);
        }
      } finally { reader.releaseLock(); }
      if (!size) throw new ApiError(502, 'IMAGE_RESPONSE_INVALID');
      return new Blob(chunks, { type: mediaType });
    },
    projectSkillSource: (projectId: string, name: string, signal?: AbortSignal) => request<{ name: string; content: string; sha256: string; workspaceRoot: string; workspaceFingerprint: string }>(
      `/v1/projects/${encodeURIComponent(projectId)}/skills/${encodeURIComponent(name)}/source`, { signal }),
    saveProjectSkillSource: (projectId: string, name: string, expectedSha256: string, content: string, expectedWorkspaceFingerprint: string, signal?: AbortSignal) =>
      request<{ name: string; sha256: string }>(`/v1/projects/${encodeURIComponent(projectId)}/skills/${encodeURIComponent(name)}/source`, {
        method: 'PUT', body: JSON.stringify({ expectedSha256, content, expectedWorkspaceFingerprint }), signal
      }),
    projectSkillAuthoringWorkspace: (projectId: string, signal?: AbortSignal) =>
      request<{ workspaceRoot: string; fingerprint: string }>(`/v1/projects/${encodeURIComponent(projectId)}/skills/authoring-workspace`, { signal }),
    createProjectSkillSource: (projectId: string, name: string, content: string, expectedWorkspaceFingerprint: string, signal?: AbortSignal) =>
      request<{ name: string; sha256: string }>(`/v1/projects/${encodeURIComponent(projectId)}/skills/${encodeURIComponent(name)}/source`, {
        method: 'POST', body: JSON.stringify({ content, expectedWorkspaceFingerprint }), signal
      }),
    projectSkillCatalog: (projectId: string, workspaceRoot?: string, signal?: AbortSignal) =>
      request<{ skills: ProjectSkillCatalogItem[] }>(`/v1/projects/${encodeURIComponent(projectId)}/skills/catalog`, {
        method: 'POST', body: JSON.stringify(workspaceRoot ? { workspaceRoot } : {}), signal
      }),
    calendarConnector: (projectId: string, signal?: AbortSignal) =>
      request<CalendarConnectorStatus>(`/v1/projects/${encodeURIComponent(projectId)}/connectors/google-calendar`, { signal }),
    connectCalendar: (projectId: string, signal?: AbortSignal) =>
      request<CalendarConnectorStatus>(`/v1/projects/${encodeURIComponent(projectId)}/connectors/google-calendar/connect`, { method: 'POST', body: '{}', signal }),
    disconnectCalendar: (projectId: string, signal?: AbortSignal) =>
      request<{ disconnected: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/connectors/google-calendar`, { method: 'DELETE', signal }),
    revokeCalendarGrant: (projectId: string, signal?: AbortSignal) =>
      request<{ revoked: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/connectors/google-calendar/revoke`, {
        method: 'POST', body: JSON.stringify({ confirmGrantRevocation: true }), signal
      }),
    calendarEvents: (projectId: string, page: number, signal?: AbortSignal) =>
      request<CalendarEventPage>(`/v1/projects/${encodeURIComponent(projectId)}/connectors/google-calendar/events?page=${page}`, { signal }),
    githubConnector: (projectId: string, signal?: AbortSignal) =>
      request<GitHubConnectorStatus>(`/v1/projects/${encodeURIComponent(projectId)}/connectors/github`, { signal }),
    connectGitHub: (projectId: string, signal?: AbortSignal) =>
      request<GitHubConnectorStatus>(`/v1/projects/${encodeURIComponent(projectId)}/connectors/github/connect`, { method: 'POST', body: '{}', signal }),
    disconnectGitHub: (projectId: string, signal?: AbortSignal) =>
      request<{ disconnected: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/connectors/github`, { method: 'DELETE', signal }),
    githubRepositories: (projectId: string, page: number, signal?: AbortSignal) =>
      request<GitHubRepositoryPage>(`/v1/projects/${encodeURIComponent(projectId)}/connectors/github/repositories?page=${page}`, { signal }),
    diagnostics: (signal?: AbortSignal) => request<DiagnosticSnapshot>('/v1/system/diagnostics', { signal }),
    diagnosticsOtlp: (signal?: AbortSignal) => request<unknown>('/v1/system/diagnostics/otlp', { signal }),
    diagnosticTrace: (traceId: string, signal?: AbortSignal) => request<DiagnosticTraceExport>(
      `/v1/system/diagnostics/traces/${encodeURIComponent(traceId)}`, { signal }),
    taskDiagnostics: (projectId: string, taskId: string, signal?: AbortSignal) => request<DiagnosticTaskExport>(
      `/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/diagnostics`, { signal }),
    setDiagnostics: (enabled: boolean) => request<DiagnosticSnapshot>('/v1/system/diagnostics', {
      method: 'PUT', body: JSON.stringify({ enabled })
    }),
    clearDiagnostics: () => request<DiagnosticSnapshot>('/v1/system/diagnostics', { method: 'DELETE' }),
    remoteWorkers: (projectId: string, signal?: AbortSignal) =>
      request<{ workers: Array<{ id: string; name: string; capability: string; capacity: number; expiresAt: string; revokedAt: string | null; lastSeenAt: string | null }>;
        jobs: RemoteJob[] }>(`/v1/projects/${encodeURIComponent(projectId)}/remote-workers`, { signal }),
    remoteJobs: (projectId: string, state: RemoteJobState = 'review', limit = 50, before?: string, signal?: AbortSignal) => {
      const query = new URLSearchParams({ state, limit: String(limit) });
      if (before !== undefined) query.set('before', before);
      return request<{ jobs: RemoteJob[]; nextBefore: string | null }>(
        `/v1/projects/${encodeURIComponent(projectId)}/remote-jobs?${query}`, { signal });
    },
    registerRemoteWorker: (projectId: string, name: string, ttlSeconds: number, capacity: number, capability: RemoteCapability = 'text-summary') =>
      request<{ id: string; name: string; token: string; expiresAt: string; capability: string }>(
        `/v1/projects/${encodeURIComponent(projectId)}/remote-workers`, { method: 'POST', body: JSON.stringify({ name, ttlSeconds, capacity, capability }) }),
    revokeRemoteWorker: (projectId: string, workerId: string) =>
      request<{ revoked: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/remote-workers/${encodeURIComponent(workerId)}/revoke`, { method: 'POST' }),
    enqueueRemoteJob: (projectId: string, input: string, key: string, capability: RemoteCapability = 'text-summary') =>
      request<{ id: string; state: string }>(`/v1/projects/${encodeURIComponent(projectId)}/remote-jobs`, { method: 'POST', body: JSON.stringify({ input, key, capability }) }),
    cancelRemoteJob: (projectId: string, jobId: string) =>
      request<{ jobId: string; state: 'cancelled' | 'review'; cancelledAt: string }>(`/v1/projects/${encodeURIComponent(projectId)}/remote-jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' }),
    forgetRemoteJob: (projectId: string, jobId: string) =>
      request<{ jobId: string; forgotten: true }>(`/v1/projects/${encodeURIComponent(projectId)}/remote-jobs/${encodeURIComponent(jobId)}/forget`, { method: 'POST', body: JSON.stringify({ confirmId: jobId }) }),
    retryReviewedRemoteJob: (projectId: string, jobId: string) =>
      request<{ id: string; state: 'queued'; review: RemoteJobReview }>(`/v1/projects/${encodeURIComponent(projectId)}/remote-jobs/${encodeURIComponent(jobId)}/retry-reviewed`, { method: 'POST' }),
    cancelReviewedRemoteJob: (projectId: string, jobId: string) =>
      request<RemoteJobReview>(`/v1/projects/${encodeURIComponent(projectId)}/remote-jobs/${encodeURIComponent(jobId)}/cancel-reviewed`, { method: 'POST' }),
    createSandboxHtmlApp: async (html: string, signal?: AbortSignal) => {
      if (new TextEncoder().encode(html).byteLength > MAX_SANDBOX_HTML_APP_BYTES) throw new ApiError(413, 'SANDBOX_APP_LIMIT_EXCEEDED');
      const result = await request<{ url: string; expiresAt: string }>('/v1/sandbox-apps', {
        method: 'POST', signal, body: JSON.stringify({ html })
      });
      if (!/^\/sandbox-apps\/[A-Za-z0-9_-]{43}$/u.test(result.url) || !Number.isFinite(Date.parse(result.expiresAt)) || Date.parse(result.expiresAt) <= Date.now()) {
        throw new ApiError(502, 'SANDBOX_APP_RESPONSE_INVALID');
      }
      return result.url;
    },
    projects: (signal?: AbortSignal) => request<{ projects: Project[] }>('/v1/projects', { signal }),
    exportProjectWorkspace: async (projectId: string, sections: WorkspaceExportSection[], signal?: AbortSignal) => {
      if (!sections.length || sections.length > 11 || new Set(sections).size !== sections.length ||
          sections.some(section => !['instructions', 'conversations', 'artifacts', 'personalAgents', 'tasks', 'memories', 'knowledge', 'settings', 'history', 'attachments', 'imageAssets'].includes(section)))
        throw new ApiError(400, 'WORKSPACE_EXPORT_SCOPE_INVALID');
      const response = await fetch(`/v1/projects/${encodeURIComponent(projectId)}/workspace/export`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sections }), cache: 'no-store', ...(signal ? { signal } : {})
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        throw new ApiError(response.status, body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : `HTTP_${response.status}`);
      }
      if (response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json' || !response.body)
        throw new ApiError(502, 'WORKSPACE_EXPORT_INVALID');
      const reader = response.body.getReader(), chunks: ArrayBuffer[] = [];
      let size = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 1024 * 1024) { await reader.cancel().catch(() => undefined); throw new ApiError(502, 'WORKSPACE_EXPORT_INVALID'); }
          const chunk = new Uint8Array(value.byteLength); chunk.set(value); chunks.push(chunk.buffer);
        }
      } finally { reader.releaseLock(); }
      const blob = new Blob(chunks, { type: 'application/json' });
      let data: unknown;
      try { data = JSON.parse(await blob.text()); } catch { throw new ApiError(502, 'WORKSPACE_EXPORT_INVALID'); }
      if (!data || typeof data !== 'object' || !('schemaVersion' in data) || data.schemaVersion !== 1 ||
          !('kind' in data) || data.kind !== 'echa-project-workspace-metadata' || !('project' in data) ||
          !data.project || typeof data.project !== 'object' || !('id' in data.project) || data.project.id !== projectId ||
          !('sections' in data) || !Array.isArray(data.sections) || data.sections.length !== sections.length ||
          !sections.every(section => (data.sections as unknown[]).includes(section))) throw new ApiError(502, 'WORKSPACE_EXPORT_INVALID');
      return { blob, fileName: `echa-workspace-${/^[a-f0-9]{8}/u.exec(projectId)?.[0] ?? 'export'}.json` };
    },
    exportProject: async (projectId: string, signal?: AbortSignal) => {
      const response = await fetch(`/v1/projects/${encodeURIComponent(projectId)}/export`, {
        headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', ...(signal ? { signal } : {})
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        const code = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
          ? body.error : `HTTP_${response.status}`;
        throw new ApiError(response.status, code);
      }
      const limit = 16 * 1024 * 1024;
      const mediaType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
      if (mediaType !== 'application/json' || !response.body) throw new ApiError(502, 'PROJECT_EXPORT_INVALID');
      const reader = response.body.getReader();
      const chunks: ArrayBuffer[] = [];
      let size = 0;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > limit) {
            await reader.cancel().catch(() => undefined);
            throw new ApiError(502, 'PROJECT_EXPORT_INVALID');
          }
          const chunk = new Uint8Array(value.byteLength);
          chunk.set(value);
          chunks.push(chunk.buffer);
        }
      } finally { reader.releaseLock(); }
      const blob = new Blob(chunks, { type: 'application/json' });
      let data: unknown;
      try { data = JSON.parse(await blob.text()); } catch { throw new ApiError(502, 'PROJECT_EXPORT_INVALID'); }
      if (!data || typeof data !== 'object' || !('schemaVersion' in data) || data.schemaVersion !== 1 ||
          !('project' in data) || !data.project || typeof data.project !== 'object' ||
          !('id' in data.project) || data.project.id !== projectId) throw new ApiError(502, 'PROJECT_EXPORT_INVALID');
      return { blob, fileName: `echa-project-${/^[a-f0-9]{8}/u.exec(projectId)?.[0] ?? 'export'}.json` };
    },
    projectPrivacy: (projectId: string, signal?: AbortSignal) =>
      request<ProjectPrivacyPolicy>(`/v1/projects/${encodeURIComponent(projectId)}/privacy`, { signal }),
    saveProjectPrivacy: (projectId: string, input: { privacy: Privacy; revision: number }) =>
      request<ProjectPrivacyPolicy>(`/v1/projects/${encodeURIComponent(projectId)}/privacy`, {
        method: 'PUT', body: JSON.stringify(input)
      }),
    projectPermissions: async (projectId: string, signal?: AbortSignal) =>
      parseProjectPermissions(await request<unknown>(`/v1/projects/${encodeURIComponent(projectId)}/permissions`, { signal })),
    saveProjectPermissions: async (projectId: string, input: ProjectPermissionsUpdate, signal?: AbortSignal) =>
      parseProjectPermissions(await request<unknown>(`/v1/projects/${encodeURIComponent(projectId)}/permissions`, {
        method: 'PUT', signal, body: JSON.stringify(input)
      })),
    projectExecutionSettings: async (projectId: string, signal?: AbortSignal) =>
      parseProjectExecutionSettings(await request<unknown>(`/v1/projects/${encodeURIComponent(projectId)}/execution-settings`, { signal })),
    saveProjectExecutionSettings: async (projectId: string, input: ProjectExecutionUpdate, signal?: AbortSignal) =>
      parseProjectExecutionSettings(await request<unknown>(`/v1/projects/${encodeURIComponent(projectId)}/execution-settings`, {
        method: 'PUT', signal, body: JSON.stringify(input)
      })),
    projectRepositoryBinding: async (projectId: string, signal?: AbortSignal) =>
      parseProjectRepositoryBinding(await request<unknown>(`/v1/projects/${encodeURIComponent(projectId)}/repository-binding`, { signal })),
    saveProjectRepositoryBinding: async (projectId: string, input: ProjectRepositoryBindingUpdate, signal?: AbortSignal) =>
      parseProjectRepositoryBinding(await request<unknown>(`/v1/projects/${encodeURIComponent(projectId)}/repository-binding`, {
        method: 'PUT', signal, body: JSON.stringify(input)
      })),
    projectAttachments: async (projectId: string, cursor: string | null = null, signal?: AbortSignal) =>
      parseProjectAttachmentPage(await request<unknown>(`/v1/projects/${encodeURIComponent(projectId)}/attachments?${new URLSearchParams({ limit: '50', ...(cursor ? { cursor } : {}) })}`, { signal })),
    projectInstructions: (projectId: string, signal?: AbortSignal) =>
      request<ProjectInstructions>(`/v1/projects/${encodeURIComponent(projectId)}/instructions`, { signal }),
    saveProjectInstructions: (projectId: string, input: { instructions: string; revision: number }, signal?: AbortSignal) =>
      request<ProjectInstructions>(`/v1/projects/${encodeURIComponent(projectId)}/instructions`, {
        method: 'PUT', signal, body: JSON.stringify(input)
      }),
    personalAgents: (projectId: string, signal?: AbortSignal) =>
      request<{ agents: PersonalAgent[] }>(`/v1/projects/${encodeURIComponent(projectId)}/personal-agents`, { signal }),
    personalAgentActivity: (projectId: string, signal?: AbortSignal) =>
      request<{ items: PersonalAgentTaskActivity[]; truncated: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/personal-agent-activity`, { signal }),
    agentRunActivity: (projectId: string, signal?: AbortSignal, cursor?: string, limit = 50) => {
      const query = cursor === undefined ? '' : `?${new URLSearchParams({ cursor, limit: String(limit) })}`;
      return request<{ items: AgentRunActivity[]; truncated: boolean; nextCursor: string | null }>(`/v1/projects/${encodeURIComponent(projectId)}/agent-activity${query}`, { signal });
    },
    createPersonalAgent: (projectId: string, input: NewPersonalAgent) =>
      request<{ agent: PersonalAgent }>(`/v1/projects/${encodeURIComponent(projectId)}/personal-agents`, { method: 'POST', body: JSON.stringify(input) }),
    updatePersonalAgent: (projectId: string, agentId: string, input: UpdatePersonalAgent) =>
      request<{ agent: PersonalAgent; cancellationRequested: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/personal-agents/${encodeURIComponent(agentId)}`, { method: 'PATCH', body: JSON.stringify(input) }),
    personalAgentTasks: (projectId: string, agentId: string, signal?: AbortSignal) =>
      request<{ tasks: Task[] }>(`/v1/projects/${encodeURIComponent(projectId)}/personal-agents/${encodeURIComponent(agentId)}/tasks`, { signal }),
    personalAgentMemory: (projectId: string, agentId: string, signal?: AbortSignal) =>
      request<{ memories: PersonalAgentMemory[] }>(`/v1/projects/${encodeURIComponent(projectId)}/personal-agents/${encodeURIComponent(agentId)}/memory`, { signal }),
    addPersonalAgentMemory: (projectId: string, agentId: string, input: { content: string; cloudAllowed: boolean }) =>
      request<{ memory: PersonalAgentMemory }>(`/v1/projects/${encodeURIComponent(projectId)}/personal-agents/${encodeURIComponent(agentId)}/memory`, { method: 'POST', body: JSON.stringify(input) }),
    deletePersonalAgentMemory: (projectId: string, agentId: string, memoryId: string) =>
      request<{ deleted: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/personal-agents/${encodeURIComponent(agentId)}/memory/${encodeURIComponent(memoryId)}`, { method: 'DELETE' }),
    personalAgentSchedules: (projectId: string, agentId: string, signal?: AbortSignal) =>
      request<{ schedules: PersonalAgentSchedule[]; truncated: boolean }>(
        `/v1/projects/${encodeURIComponent(projectId)}/personal-agents/${encodeURIComponent(agentId)}/schedules`, { signal }),
    personalAgentScheduleOccurrences: (projectId: string, agentId: string, scheduleId: string, before?: string, signal?: AbortSignal) => {
      const query = new URLSearchParams();
      if (before) query.set('before', before);
      return request<{ occurrences: PersonalAgentScheduleOccurrence[]; nextBefore: string | null }>(
        `/v1/projects/${encodeURIComponent(projectId)}/personal-agents/${encodeURIComponent(agentId)}/schedules/${encodeURIComponent(scheduleId)}/occurrences?${query}`, { signal });
    },
    createPersonalAgentSchedule: (projectId: string, agentId: string, input: NewPersonalAgentSchedule, idempotencyKey: string) =>
      request<{ schedule: PersonalAgentSchedule }>(
        `/v1/projects/${encodeURIComponent(projectId)}/personal-agents/${encodeURIComponent(agentId)}/schedules`,
        { method: 'POST', headers: { 'Idempotency-Key': idempotencyKey }, body: JSON.stringify(input) }),
    disablePersonalAgentSchedule: (projectId: string, agentId: string, scheduleId: string) =>
      request<{ schedule: PersonalAgentSchedule }>(
        `/v1/projects/${encodeURIComponent(projectId)}/personal-agents/${encodeURIComponent(agentId)}/schedules/${encodeURIComponent(scheduleId)}`,
        { method: 'DELETE' }),
    personalAgentEventTriggers: (projectId: string, agentId: string, signal?: AbortSignal) =>
      request<{ triggers: PersonalAgentEventTrigger[]; truncated: boolean }>(
        `/v1/projects/${encodeURIComponent(projectId)}/personal-agents/${encodeURIComponent(agentId)}/event-triggers`, { signal }),
    personalAgentTriggerFires: (projectId: string, agentId: string, triggerId: string, before?: number, signal?: AbortSignal) =>
      request<{ fires: PersonalAgentTriggerFire[]; nextBefore: number | null }>(
        `/v1/projects/${encodeURIComponent(projectId)}/personal-agents/${encodeURIComponent(agentId)}/event-triggers/${encodeURIComponent(triggerId)}/fires${before === undefined ? '' : '?before=' + before}`, { signal }),
    updatePersonalAgentTriggerNotifications: (projectId: string, agentId: string, triggerId: string, input: Pick<NewPersonalAgentEventTrigger, 'notificationsEnabled' | 'quietHours'>) =>
      request<{ trigger: PersonalAgentEventTrigger }>(
        `/v1/projects/${encodeURIComponent(projectId)}/personal-agents/${encodeURIComponent(agentId)}/event-triggers/${encodeURIComponent(triggerId)}`,
        { method: 'PATCH', body: JSON.stringify(input) }),
    createPersonalAgentEventTrigger: (projectId: string, agentId: string, input: NewPersonalAgentEventTrigger, idempotencyKey: string) =>
      request<{ trigger: PersonalAgentEventTrigger }>(
        `/v1/projects/${encodeURIComponent(projectId)}/personal-agents/${encodeURIComponent(agentId)}/event-triggers`,
        { method: 'POST', headers: { 'Idempotency-Key': idempotencyKey }, body: JSON.stringify(input) }),
    revokePersonalAgentEventTrigger: (projectId: string, agentId: string, triggerId: string) =>
      request<{ trigger: PersonalAgentEventTrigger; cancellationRequested: boolean }>(
        `/v1/projects/${encodeURIComponent(projectId)}/personal-agents/${encodeURIComponent(agentId)}/event-triggers/${encodeURIComponent(triggerId)}`,
        { method: 'DELETE' }),
    createPersonalAgentTask: (projectId: string, agentId: string, objective: string, idempotencyKey: string) =>
      request<{ task: Task }>(`/v1/projects/${encodeURIComponent(projectId)}/personal-agents/${encodeURIComponent(agentId)}/tasks`, {
        method: 'POST', headers: { 'Idempotency-Key': idempotencyKey }, body: JSON.stringify({ objective })
      }),
    backgroundDaemonStatus: (signal?: AbortSignal) => request<PersonalAgentDaemonStatus>('/v1/system/background-daemon', { signal }),
    setBackgroundDaemonEnabled: (enabled: boolean) => request<PersonalAgentDaemonStatus>('/v1/system/background-daemon', {
      method: 'PUT', body: JSON.stringify({ enabled })
    }),
    setPersonalAgentTaskBackground: (projectId: string, agentId: string, taskId: string, allowed: boolean) =>
      request<{ task: Task; cancellationRequested: boolean }>(
        `/v1/projects/${encodeURIComponent(projectId)}/personal-agents/${encodeURIComponent(agentId)}/tasks/${encodeURIComponent(taskId)}/background`,
        { method: 'PATCH', body: JSON.stringify({ allowed }) }),
    memories: (projectId: string, query = '') => request<{ memories: MemoryItem[] }>(`/v1/projects/${encodeURIComponent(projectId)}/memories?q=${encodeURIComponent(query)}`),
    searchWorkspaceMemories: (projectId: string, query: string, signal?: AbortSignal) =>
      request<{ memories: MemoryItem[]; total: number }>(`/v1/projects/${encodeURIComponent(projectId)}/memories?q=${encodeURIComponent(query)}`, { signal }),
    memoryPage: (projectId: string, query: string, cursor: string | null, signal?: AbortSignal) =>
      request<{ memories: MemoryItem[]; nextCursor: string | null }>(`/v1/projects/${encodeURIComponent(projectId)}/memories?page=1&q=${encodeURIComponent(query)}` +
        (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''), { signal }),
    memorySettings: (projectId: string) => request<{ settings: MemorySettings }>(`/v1/projects/${encodeURIComponent(projectId)}/memories/settings`),
    updateMemorySettings: (projectId: string, settings: MemorySettings) => request<{ settings: MemorySettings }>(`/v1/projects/${encodeURIComponent(projectId)}/memories/settings`, { method: 'PUT', body: JSON.stringify(settings) }),
    memoryCaptureStatus: (projectId: string) => request<{ status: MemoryCaptureStatus }>(`/v1/projects/${encodeURIComponent(projectId)}/memories/pipeline`),
    semanticMemoryStatus: (projectId: string, signal?: AbortSignal) => request<{ status: SemanticMemoryStatus }>(
      `/v1/projects/${encodeURIComponent(projectId)}/memories/semantic`, { signal }),
    buildSemanticMemory: (projectId: string, signal?: AbortSignal) => request<{ status: SemanticMemoryStatus }>(
      `/v1/projects/${encodeURIComponent(projectId)}/memories/semantic`, { method: 'POST', signal }),
    searchSemanticMemory: (projectId: string, query: string, signal?: AbortSignal) => request<{ memories: MemoryItem[] }>(
      `/v1/projects/${encodeURIComponent(projectId)}/memories/semantic/search?q=${encodeURIComponent(query)}`, { signal }),
    knowledgeIndex: (projectId: string) => request<{ index: KnowledgeIndex }>(`/v1/projects/${encodeURIComponent(projectId)}/knowledge`),
    syncKnowledge: (projectId: string, workspaceRoot: string) => request<{ index: KnowledgeSyncResult }>(`/v1/projects/${encodeURIComponent(projectId)}/knowledge/sync`, { method: 'POST', body: JSON.stringify({ workspaceRoot }) }),
    knowledgeRefreshStatus: (projectId: string, signal?: AbortSignal) => request<KnowledgeRefreshStatus>(`/v1/projects/${encodeURIComponent(projectId)}/knowledge/refresh`, { signal }),
    enableKnowledgeRefresh: (projectId: string, expectedGeneration: string) => request<KnowledgeRefreshStatus>(`/v1/projects/${encodeURIComponent(projectId)}/knowledge/refresh`,
      { method: 'POST', body: JSON.stringify({ expectedGeneration, consent: true }) }),
    disableKnowledgeRefresh: (projectId: string) => request<KnowledgeRefreshStatus>(`/v1/projects/${encodeURIComponent(projectId)}/knowledge/refresh`, { method: 'DELETE' }),
    knowledgeSemanticStatus: (projectId: string, signal?: AbortSignal) => request<{ status: SemanticKnowledgeStatus }>(`/v1/projects/${encodeURIComponent(projectId)}/knowledge/semantic`, { signal }),
    buildKnowledgeSemantic: (projectId: string, signal?: AbortSignal) => request<{ status: SemanticKnowledgeStatus }>(`/v1/projects/${encodeURIComponent(projectId)}/knowledge/semantic`, { method: 'POST', signal }),
    searchKnowledge: (projectId: string, query: string, mode: 'lexical' | 'semantic' | 'hybrid' = 'lexical', signal?: AbortSignal) => request<{ results: KnowledgeSearchResult[]; staleCount: number; needsSync: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/knowledge/search?q=${encodeURIComponent(query)}${mode === 'lexical' ? '' : `&mode=${mode}`}`, { signal }),
    projectKnowledgeSources: (projectId: string, signal?: AbortSignal) =>
      request<KnowledgeSourceList>(`/v1/projects/${encodeURIComponent(projectId)}/knowledge/sources`, { signal }),
    planResearchSearch: (projectId: string, objective: string, signal?: AbortSignal) =>
      request<ResearchSearchPlan>(`/v1/projects/${encodeURIComponent(projectId)}/research/plan`, {
        method: 'POST', body: JSON.stringify({ objective }), signal
      }),
    researchSearchStatus: (projectId: string, signal?: AbortSignal) =>
      request<{ configured: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/research/search/status`, { signal }),
    searchResearch: (projectId: string, query: string, signal?: AbortSignal) =>
      request<{ results: ResearchSearchResult[] }>(`/v1/projects/${encodeURIComponent(projectId)}/research/search`, {
        method: 'POST', body: JSON.stringify({ query, consent: true }), signal
      }),
    searchResearchMultiple: (projectId: string, queries: string[], signal?: AbortSignal) =>
      request<{ queries: Array<{ query: string; state: 'complete' | 'unavailable' }>;
        results: Array<ResearchSearchResult & { matchedQueries: number[] }> }>(`/v1/projects/${encodeURIComponent(projectId)}/research/search/multiple`, {
        method: 'POST', body: JSON.stringify({ queries, consent: true }), signal
      }),
    recheckResearchSource: (projectId: string, sourceId: string, sha256: string, signal?: AbortSignal) =>
      request<ResearchSourceRecheck>(
        `/v1/projects/${encodeURIComponent(projectId)}/research/sources/${encodeURIComponent(sourceId)}/recheck`, {
          method: 'POST', body: JSON.stringify({ sha256, consent: true }), signal
        }),
    researchSources: (projectId: string, signal?: AbortSignal) =>
      request<{ projectId: string; sources: RemoteResearchSource[] }>(`/v1/projects/${encodeURIComponent(projectId)}/research/sources`, { signal }),
    compareResearch: (projectId: string, signal?: AbortSignal, sourceIds?: readonly string[], focus?: string) => {
      if (sourceIds && (sourceIds.length < 1 || sourceIds.length > 20 || new Set(sourceIds).size !== sourceIds.length ||
          sourceIds.some(id => !/^[1-9][0-9]{0,15}$/u.test(id) || !Number.isSafeInteger(Number(id)) || Number(id) < 4_500_000_000_000_000)))
        throw new Error('Invalid research source selection.');
      const query = new URLSearchParams();
      sourceIds?.forEach(id => query.append('sourceId', id));
      if (focus) query.set('focus', focus);
      return request<ResearchComparison>(`/v1/projects/${encodeURIComponent(projectId)}/research/compare${query.size ? `?${query}` : ''}`, { signal });
    },
    auditResearchCitations: (projectId: string, claims: Array<{ claim: string; quote: string; citation: ResearchCitationReference }>, signal?: AbortSignal) =>
      request<{ results: ResearchCitationAudit[] }>(`/v1/projects/${encodeURIComponent(projectId)}/research/citation-audit`, {
        method: 'POST', signal, body: JSON.stringify({ claims })
      }),
    prepareResearchReport: (projectId: string, mode: 'draft' | 'final', entries: ResearchReportEntry[], signal?: AbortSignal) =>
      request<ResearchReport>(`/v1/projects/${encodeURIComponent(projectId)}/research/report`, {
        method: 'POST', signal, body: JSON.stringify({ mode, entries })
      }),
    researchReports: (projectId: string, signal?: AbortSignal) =>
      request<{ reports: SavedResearchReportMetadata[] }>(`/v1/projects/${encodeURIComponent(projectId)}/research/reports`, { signal }),
    researchReport: (projectId: string, id: string, signal?: AbortSignal) =>
      request<SavedResearchReport>(`/v1/projects/${encodeURIComponent(projectId)}/research/reports/${encodeURIComponent(id)}`, { signal }),
    createResearchReport: (projectId: string, title: string, entries: ResearchReportEntry[], idempotencyKey: string, signal?: AbortSignal) =>
      request<SavedResearchReport>(`/v1/projects/${encodeURIComponent(projectId)}/research/reports`, {
        method: 'POST', signal, headers: { 'Idempotency-Key': idempotencyKey }, body: JSON.stringify({ title, entries }) }),
    updateResearchReport: (projectId: string, id: string, expectedRevision: number, title: string, entries: ResearchReportEntry[], signal?: AbortSignal) =>
      request<SavedResearchReport>(`/v1/projects/${encodeURIComponent(projectId)}/research/reports/${encodeURIComponent(id)}`, {
        method: 'PUT', signal, body: JSON.stringify({ expectedRevision, title, entries }) }),
    finalizeResearchReport: (projectId: string, id: string, expectedRevision: number, signal?: AbortSignal) =>
      request<SavedResearchReport>(`/v1/projects/${encodeURIComponent(projectId)}/research/reports/${encodeURIComponent(id)}/finalize`, {
        method: 'POST', signal, body: JSON.stringify({ expectedRevision }) }),
    deleteResearchReport: (projectId: string, id: string, expectedRevision: number, signal?: AbortSignal) =>
      request<{ deleted: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/research/reports/${encodeURIComponent(id)}`, {
        method: 'DELETE', signal, body: JSON.stringify({ expectedRevision }) }),
    addResearchSource: (projectId: string, url: string, signal?: AbortSignal) =>
      request<{ source: RemoteResearchSource }>(`/v1/projects/${encodeURIComponent(projectId)}/research/sources`, {
        method: 'POST', body: JSON.stringify({ url, consent: true }), signal
      }),
    deleteResearchSource: (projectId: string, sourceId: string, signal?: AbortSignal) =>
      request<{ deleted: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/research/sources/${encodeURIComponent(sourceId)}`, { method: 'DELETE', signal }),
    openKnowledgeSource: (projectId: string, sourceId: string, sha256: string, startLine?: number, endLine?: number, signal?: AbortSignal) => {
      const query = new URLSearchParams({ sha256 });
      if (startLine !== undefined) query.set('startLine', String(startLine));
      if (endLine !== undefined) query.set('endLine', String(endLine));
      return request<{ source: KnowledgeSource }>(`/v1/projects/${encodeURIComponent(projectId)}/knowledge/sources/${encodeURIComponent(sourceId)}?${query}`, { signal });
    },
    clearKnowledge: (projectId: string) => request<{ cleared: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/knowledge`, { method: 'DELETE' }),
    parseDocument: async (projectId: string, file: File, signal?: AbortSignal) => {
      if (file.size > MAX_DOCUMENT_UPLOAD_BYTES) throw new ApiError(413, 'DOCUMENT_LIMIT_EXCEEDED');
      const bytes = new Uint8Array(await file.arrayBuffer());
      return request<{ document: ParsedDocument }>(`/v1/projects/${encodeURIComponent(projectId)}/documents/parse`, {
        method: 'POST', signal, body: JSON.stringify({ name: file.name, contentBase64: encodeBase64(bytes) })
      });
    },
    uploadAttachment: async (projectId: string, conversationId: string, file: File, idempotencyKey: string, signal?: AbortSignal) => {
      if (file.size > MAX_ATTACHMENT_UPLOAD_BYTES) throw new ApiError(413, 'ATTACHMENT_LIMIT_EXCEEDED');
      if (!idempotencyKey.trim()) throw new ApiError(400, 'IDEMPOTENCY_KEY_REQUIRED');
      const bytes = new Uint8Array(await file.arrayBuffer());
      return request<{ attachment: StoredAttachment }>(
        `/v1/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/attachments`, {
          method: 'POST', signal, headers: { 'Idempotency-Key': idempotencyKey },
          body: JSON.stringify({ name: file.name, contentBase64: encodeBase64(bytes) })
        });
    },
    getAttachment: (projectId: string, conversationId: string, attachmentId: string, signal?: AbortSignal) =>
      request<{ attachment: StoredAttachment }>(
        `/v1/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/attachments/${encodeURIComponent(attachmentId)}`, { signal }),
    projectArtifacts: (projectId: string, signal?: AbortSignal) =>
      request<ProjectArtifactList>(`/v1/projects/${encodeURIComponent(projectId)}/artifacts`, { signal }),
    searchProjectArtifacts: async (projectId: string, query: string, cursor: string | null, signal?: AbortSignal) => {
      const params = new URLSearchParams({ q: query }); if (cursor) params.set('cursor', cursor);
      const result = await request<{ artifacts: ProjectArtifactList['artifacts']; nextCursor: string | null }>(
        `/v1/projects/${encodeURIComponent(projectId)}/artifacts/search?${params}`, { signal });
      if (!Array.isArray(result.artifacts) || result.artifacts.length > 50 || result.artifacts.some(item => item.projectId !== projectId) ||
          !(result.nextCursor === null || typeof result.nextCursor === 'string' && result.nextCursor.length <= 256)) throw new ApiError(502, 'ARTIFACT_SEARCH_RESPONSE_INVALID');
      return result;
    },
    createProjectArtifactFromMessage: (projectId: string, conversationId: string, messageId: string, idempotencyKey: string, signal?: AbortSignal) =>
      request<{ artifact: ProjectArtifact }>(`/v1/projects/${encodeURIComponent(projectId)}/artifacts/from-message`, {
        method: 'POST', signal, headers: { 'Idempotency-Key': idempotencyKey }, body: JSON.stringify({ conversationId, messageId })
      }),
    createAuthoredArtifact: (projectId: string, kind: 'chart' | 'diagram' | 'document', data: unknown, idempotencyKey: string, signal?: AbortSignal) =>
      request<{ artifact: ProjectArtifact }>(`/v1/projects/${encodeURIComponent(projectId)}/artifacts/authored`, {
        method: 'POST', signal, headers: { 'Idempotency-Key': idempotencyKey }, body: JSON.stringify({ kind, data })
      }),
    getProjectArtifact: (projectId: string, artifactId: string, signal?: AbortSignal) =>
      request<{ artifact: ProjectArtifact }>(`/v1/projects/${encodeURIComponent(projectId)}/artifacts/${encodeURIComponent(artifactId)}`, { signal }),
    projectArtifactVersions: (projectId: string, artifactId: string, signal?: AbortSignal) =>
      request<ProjectArtifactVersions>(`/v1/projects/${encodeURIComponent(projectId)}/artifacts/${encodeURIComponent(artifactId)}/versions`, { signal }),
    getProjectArtifactVersion: (projectId: string, artifactId: string, version: number, signal?: AbortSignal) =>
      request<{ artifact: ProjectArtifact }>(`/v1/projects/${encodeURIComponent(projectId)}/artifacts/${encodeURIComponent(artifactId)}/versions/${version}`, { signal }),
    verifyProjectArtifactVersion: (projectId: string, artifactId: string, version: number, signal?: AbortSignal) =>
      request<{ verification: ArtifactVerification }>(`/v1/projects/${encodeURIComponent(projectId)}/artifacts/${encodeURIComponent(artifactId)}/versions/${version}/verify`, { method: 'POST', signal }),
    getArtifactVerification: (projectId: string, artifactId: string, version: number, signal?: AbortSignal) =>
      request<{ verification: ArtifactVerification }>(`/v1/projects/${encodeURIComponent(projectId)}/artifacts/${encodeURIComponent(artifactId)}/versions/${version}/verification`, { signal }),
    scanProjectArtifactVersionSecrets: (projectId: string, artifactId: string, version: number, signal?: AbortSignal) =>
      request<{ scan: import('./ui/artifact-secret-scan-validation').ArtifactSecretScan }>(`/v1/projects/${encodeURIComponent(projectId)}/artifacts/${encodeURIComponent(artifactId)}/versions/${version}/secret-scan`, { method: 'POST', signal }),
    saveProjectArtifactVersion: (projectId: string, artifactId: string, input: {
      content: string; expectedVersion: number; expectedSha256: string;
    }, idempotencyKey: string, signal?: AbortSignal) =>
      request<ProjectArtifactSave>(`/v1/projects/${encodeURIComponent(projectId)}/artifacts/${encodeURIComponent(artifactId)}`, {
        method: 'PUT', signal, headers: { 'Idempotency-Key': idempotencyKey }, body: JSON.stringify(input)
      }),
    downloadProjectArtifact: async (projectId: string, artifactId: string, signal?: AbortSignal) => {
      const response = await fetch(`/v1/projects/${encodeURIComponent(projectId)}/artifacts/${encodeURIComponent(artifactId)}/download`, {
        headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', ...(signal ? { signal } : {})
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        const code = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
          ? body.error : `HTTP_${response.status}`;
        throw new ApiError(response.status, code);
      }
      const mediaType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
      const disposition = response.headers.get('content-disposition') ?? '';
      const fileName = /^attachment; filename="(echa-(?:response|chart|diagram|document)-[0-9a-f]{8}\.md)"$/u.exec(disposition)?.[1];
      const blob = await response.blob();
      if (mediaType !== 'text/markdown' || !fileName || blob.size < 1 || blob.size > MAX_PROJECT_ARTIFACT_BYTES) {
        throw new ApiError(502, 'PROJECT_ARTIFACT_DOWNLOAD_INVALID');
      }
      return { blob, fileName };
    },
    downloadProjectArtifactMarkdown: async (projectId: string, artifactId: string, version: number, signal?: AbortSignal) => {
      if (!Number.isSafeInteger(version) || version < 1 || version > 1_000_000) {
        throw new ApiError(400, 'PROJECT_ARTIFACT_VERSION_INVALID');
      }
      const idPrefix = artifactId.slice(0, 8);
      if (!/^[a-f0-9]{8}$/u.test(idPrefix)) throw new ApiError(400, 'PROJECT_ARTIFACT_ID_INVALID');
      const response = await fetch(`/v1/projects/${encodeURIComponent(projectId)}/artifacts/${encodeURIComponent(artifactId)}/versions/${version}/export.md`, {
        headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', ...(signal ? { signal } : {})
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        const code = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
          ? body.error : `HTTP_${response.status}`;
        throw new ApiError(response.status, code);
      }
      const mediaType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
      const disposition = response.headers.get('content-disposition') ?? '';
      const match = /^attachment; filename="(echa-(?:response|chart|diagram|document)-([0-9a-f]{8})-v([1-9][0-9]{0,6})\.md)"$/u.exec(disposition);
      const lengthHeader = response.headers.get('content-length');
      const length = lengthHeader && /^[1-9][0-9]*$/u.test(lengthHeader) ? Number(lengthHeader) : NaN;
      if (mediaType !== 'text/markdown' || !match || match[2] !== idPrefix || match[3] !== String(version) ||
          !Number.isSafeInteger(length) || length < 1 || length > MAX_PROJECT_ARTIFACT_BYTES || !response.body) {
        throw new ApiError(502, 'PROJECT_ARTIFACT_DOWNLOAD_INVALID');
      }
      const reader = response.body.getReader(), chunks: ArrayBuffer[] = [];
      let received = 0;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          received += value.byteLength;
          if (received > length) {
            void reader.cancel().catch(() => undefined);
            throw new ApiError(502, 'PROJECT_ARTIFACT_DOWNLOAD_INVALID');
          }
          const chunk = new Uint8Array(value.byteLength); chunk.set(value); chunks.push(chunk.buffer);
        }
      } catch (problem) {
        if (problem instanceof ApiError || signal?.aborted) throw problem;
        throw new ApiError(502, 'PROJECT_ARTIFACT_DOWNLOAD_INVALID');
      } finally { reader.releaseLock(); }
      if (received !== length) throw new ApiError(502, 'PROJECT_ARTIFACT_DOWNLOAD_INVALID');
      return { blob: new Blob(chunks, { type: 'text/markdown' }), fileName: match[1]! };
    },
    downloadProjectArtifactPdf: async (projectId: string, artifactId: string, version: number, signal?: AbortSignal) => {
      if (!Number.isSafeInteger(version) || version < 1 || version > 1_000_000) {
        throw new ApiError(400, 'PROJECT_ARTIFACT_VERSION_INVALID');
      }
      const idPrefix = artifactId.slice(0, 8);
      if (!/^[a-f0-9]{8}$/u.test(idPrefix)) throw new ApiError(400, 'PROJECT_ARTIFACT_ID_INVALID');
      const fileName = `echa-response-${idPrefix}-v${version}.pdf`;
      const response = await fetch(`/v1/projects/${encodeURIComponent(projectId)}/artifacts/${encodeURIComponent(artifactId)}/versions/${version}/export.pdf`, {
        headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', ...(signal ? { signal } : {})
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        const code = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
          ? body.error : `HTTP_${response.status}`;
        throw new ApiError(response.status, code);
      }

      const mediaType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
      const disposition = response.headers.get('content-disposition') ?? '';
      const returnedFileName = /^attachment; filename="(echa-response-[a-f0-9]{8}-v[1-9][0-9]{0,6}\.pdf)"$/u.exec(disposition)?.[1];
      const contentLengthHeader = response.headers.get('content-length');
      const contentLength = contentLengthHeader && /^(?:[1-9][0-9]*)$/u.test(contentLengthHeader)
        ? Number(contentLengthHeader) : Number.NaN;
      if (mediaType !== 'application/pdf' || returnedFileName !== fileName || !Number.isSafeInteger(contentLength) ||
          contentLength < 1 || contentLength > MAX_PROJECT_ARTIFACT_PDF_BYTES || !response.body) {
        throw new ApiError(502, 'PROJECT_ARTIFACT_PDF_INVALID');
      }

      const reader = response.body.getReader();
      const chunks: ArrayBuffer[] = [];
      let received = 0;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          received += value.byteLength;
          if (received > MAX_PROJECT_ARTIFACT_PDF_BYTES || received > contentLength) {
            await reader.cancel().catch(() => undefined);
            throw new ApiError(502, 'PROJECT_ARTIFACT_PDF_INVALID');
          }
          const chunk = new Uint8Array(value.byteLength);
          chunk.set(value);
          chunks.push(chunk.buffer);
        }
      } catch (problem) {
        if (problem instanceof ApiError) throw problem;
        if (signal?.aborted) throw problem;
        throw new ApiError(502, 'PROJECT_ARTIFACT_PDF_INVALID');
      } finally {
        reader.releaseLock();
      }
      if (received !== contentLength) throw new ApiError(502, 'PROJECT_ARTIFACT_PDF_INVALID');
      const blob = new Blob(chunks, { type: 'application/pdf' });
      const signature = new Uint8Array(await blob.slice(0, 5).arrayBuffer());
      if (signature.length !== 5 || String.fromCharCode(...signature) !== '%PDF-') {
        throw new ApiError(502, 'PROJECT_ARTIFACT_PDF_INVALID');
      }
      return { blob, fileName };
    },
    downloadProjectArtifactDocx: async (projectId: string, artifactId: string, version: number, signal?: AbortSignal) => {
      if (!Number.isSafeInteger(version) || version < 1 || version > 1_000_000) {
        throw new ApiError(400, 'PROJECT_ARTIFACT_VERSION_INVALID');
      }
      const idPrefix = artifactId.slice(0, 8);
      if (!/^[a-f0-9]{8}$/u.test(idPrefix)) throw new ApiError(400, 'PROJECT_ARTIFACT_ID_INVALID');
      const fileName = `echa-response-${idPrefix}-v${version}.docx`;
      const response = await fetch(`/v1/projects/${encodeURIComponent(projectId)}/artifacts/${encodeURIComponent(artifactId)}/versions/${version}/export.docx`, {
        headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', ...(signal ? { signal } : {})
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        const code = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
          ? body.error : `HTTP_${response.status}`;
        throw new ApiError(response.status, code);
      }

      const mediaType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
      const disposition = response.headers.get('content-disposition') ?? '';
      const returnedFileName = /^attachment; filename="(echa-response-[a-f0-9]{8}-v[1-9][0-9]{0,6}\.docx)"$/u.exec(disposition)?.[1];
      const contentLengthHeader = response.headers.get('content-length');
      const contentLength = contentLengthHeader && /^(?:[1-9][0-9]*)$/u.test(contentLengthHeader)
        ? Number(contentLengthHeader) : Number.NaN;
      const expectedType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      if (mediaType !== expectedType || returnedFileName !== fileName || !Number.isSafeInteger(contentLength) ||
          contentLength < 4 || contentLength > MAX_PROJECT_ARTIFACT_DOCX_BYTES || !response.body) {
        throw new ApiError(502, 'PROJECT_ARTIFACT_DOCX_INVALID');
      }

      const reader = response.body.getReader();
      const chunks: ArrayBuffer[] = [];
      let received = 0;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          received += value.byteLength;
          if (received > MAX_PROJECT_ARTIFACT_DOCX_BYTES || received > contentLength) {
            await reader.cancel().catch(() => undefined);
            throw new ApiError(502, 'PROJECT_ARTIFACT_DOCX_INVALID');
          }
          const chunk = new Uint8Array(value.byteLength);
          chunk.set(value);
          chunks.push(chunk.buffer);
        }
      } catch (problem) {
        if (problem instanceof ApiError) throw problem;
        if (signal?.aborted) throw problem;
        throw new ApiError(502, 'PROJECT_ARTIFACT_DOCX_INVALID');
      } finally {
        reader.releaseLock();
      }
      if (received !== contentLength) throw new ApiError(502, 'PROJECT_ARTIFACT_DOCX_INVALID');
      const blob = new Blob(chunks, { type: expectedType });
      const signature = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
      if (signature.length !== 4 || signature[0] !== 0x50 || signature[1] !== 0x4b ||
          signature[2] !== 0x03 || signature[3] !== 0x04) {
        throw new ApiError(502, 'PROJECT_ARTIFACT_DOCX_INVALID');
      }
      return { blob, fileName };
    },
    downloadProjectArtifactXlsx: async (projectId: string, artifactId: string, version: number, signal?: AbortSignal) => {
      if (!Number.isSafeInteger(version) || version < 1 || version > 1_000_000) {
        throw new ApiError(400, 'PROJECT_ARTIFACT_VERSION_INVALID');
      }
      const idPrefix = artifactId.slice(0, 8);
      if (!/^[a-f0-9]{8}$/u.test(idPrefix)) throw new ApiError(400, 'PROJECT_ARTIFACT_ID_INVALID');
      const fileName = `echa-response-${idPrefix}-v${version}.xlsx`;
      const response = await fetch(`/v1/projects/${encodeURIComponent(projectId)}/artifacts/${encodeURIComponent(artifactId)}/versions/${version}/export.xlsx`, {
        headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', ...(signal ? { signal } : {})
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        const code = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
          ? body.error : `HTTP_${response.status}`;
        throw new ApiError(response.status, code);
      }

      const mediaType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
      const disposition = response.headers.get('content-disposition') ?? '';
      const returnedFileName = /^attachment; filename="(echa-response-[a-f0-9]{8}-v[1-9][0-9]{0,6}\.xlsx)"$/u.exec(disposition)?.[1];
      const contentLengthHeader = response.headers.get('content-length');
      const contentLength = contentLengthHeader && /^(?:[1-9][0-9]*)$/u.test(contentLengthHeader)
        ? Number(contentLengthHeader) : Number.NaN;
      const expectedType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      if (mediaType !== expectedType || returnedFileName !== fileName || !Number.isSafeInteger(contentLength) ||
          contentLength < 4 || contentLength > MAX_PROJECT_ARTIFACT_XLSX_BYTES || !response.body) {
        throw new ApiError(502, 'PROJECT_ARTIFACT_XLSX_INVALID');
      }

      const reader = response.body.getReader();
      const chunks: ArrayBuffer[] = [];
      let received = 0;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          received += value.byteLength;
          if (received > MAX_PROJECT_ARTIFACT_XLSX_BYTES || received > contentLength) {
            await reader.cancel().catch(() => undefined);
            throw new ApiError(502, 'PROJECT_ARTIFACT_XLSX_INVALID');
          }
          const chunk = new Uint8Array(value.byteLength);
          chunk.set(value);
          chunks.push(chunk.buffer);
        }
      } catch (problem) {
        if (problem instanceof ApiError) throw problem;
        if (signal?.aborted) throw problem;
        throw new ApiError(502, 'PROJECT_ARTIFACT_XLSX_INVALID');
      } finally {
        reader.releaseLock();
      }
      if (received !== contentLength) throw new ApiError(502, 'PROJECT_ARTIFACT_XLSX_INVALID');
      const blob = new Blob(chunks, { type: expectedType });
      const signature = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
      if (signature.length !== 4 || signature[0] !== 0x50 || signature[1] !== 0x4b ||
          signature[2] !== 0x03 || signature[3] !== 0x04) {
        throw new ApiError(502, 'PROJECT_ARTIFACT_XLSX_INVALID');
      }
      return { blob, fileName };
    },
    downloadProjectArtifactPptx: async (projectId: string, artifactId: string, version: number, signal?: AbortSignal) => {
      if (!Number.isSafeInteger(version) || version < 1 || version > 1_000_000) {
        throw new ApiError(400, 'PROJECT_ARTIFACT_VERSION_INVALID');
      }
      const idPrefix = artifactId.slice(0, 8);
      if (!/^[a-f0-9]{8}$/u.test(idPrefix)) throw new ApiError(400, 'PROJECT_ARTIFACT_ID_INVALID');
      const fileName = `echa-response-${idPrefix}-v${version}.pptx`;
      const response = await fetch(`/v1/projects/${encodeURIComponent(projectId)}/artifacts/${encodeURIComponent(artifactId)}/versions/${version}/export.pptx`, {
        headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', ...(signal ? { signal } : {})
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        const code = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
          ? body.error : `HTTP_${response.status}`;
        throw new ApiError(response.status, code);
      }

      const mediaType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
      const disposition = response.headers.get('content-disposition') ?? '';
      const returnedFileName = /^attachment; filename="(echa-response-[a-f0-9]{8}-v[1-9][0-9]{0,6}\.pptx)"$/u.exec(disposition)?.[1];
      const contentLengthHeader = response.headers.get('content-length');
      const contentLength = contentLengthHeader && /^(?:[1-9][0-9]*)$/u.test(contentLengthHeader)
        ? Number(contentLengthHeader) : Number.NaN;
      const expectedType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
      if (mediaType !== expectedType || returnedFileName !== fileName || !Number.isSafeInteger(contentLength) ||
          contentLength < 4 || contentLength > MAX_PROJECT_ARTIFACT_PPTX_BYTES || !response.body) {
        throw new ApiError(502, 'PROJECT_ARTIFACT_PPTX_INVALID');
      }

      const reader = response.body.getReader();
      const chunks: ArrayBuffer[] = [];
      let received = 0;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          received += value.byteLength;
          if (received > MAX_PROJECT_ARTIFACT_PPTX_BYTES || received > contentLength) {
            await reader.cancel().catch(() => undefined);
            throw new ApiError(502, 'PROJECT_ARTIFACT_PPTX_INVALID');
          }
          const chunk = new Uint8Array(value.byteLength);
          chunk.set(value);
          chunks.push(chunk.buffer);
        }
      } catch (problem) {
        if (problem instanceof ApiError) throw problem;
        if (signal?.aborted) throw problem;
        throw new ApiError(502, 'PROJECT_ARTIFACT_PPTX_INVALID');
      } finally { reader.releaseLock(); }
      if (received !== contentLength) throw new ApiError(502, 'PROJECT_ARTIFACT_PPTX_INVALID');
      const blob = new Blob(chunks, { type: expectedType });
      const signature = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
      if (signature.length !== 4 || signature[0] !== 0x50 || signature[1] !== 0x4b ||
          signature[2] !== 0x03 || signature[3] !== 0x04) {
        throw new ApiError(502, 'PROJECT_ARTIFACT_PPTX_INVALID');
      }
      return { blob, fileName };
    },
    deleteProjectArtifact: (projectId: string, artifactId: string) =>
      request<null>(`/v1/projects/${encodeURIComponent(projectId)}/artifacts/${encodeURIComponent(artifactId)}`, { method: 'DELETE' }),
    deleteAttachment: (projectId: string, conversationId: string, attachmentId: string) =>
      request<null>(
        `/v1/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/attachments/${encodeURIComponent(attachmentId)}`, { method: 'DELETE' }),
    retrieveMemories: (projectId: string, query: string) => request<{ memories: MemoryItem[] }>(`/v1/projects/${encodeURIComponent(projectId)}/memories/retrieve?q=${encodeURIComponent(query)}`),
    createMemory: (projectId: string, content: string, signal?: AbortSignal) => request<MemoryItem>(`/v1/projects/${encodeURIComponent(projectId)}/memories`, { method: 'POST', body: JSON.stringify({ content }), ...(signal ? { signal } : {}) }),
    deleteMemory: (projectId: string, memoryId: string) => request<{ deleted: true }>(`/v1/projects/${encodeURIComponent(projectId)}/memories/${encodeURIComponent(memoryId)}`, { method: 'DELETE' }),
    correctMemory: (projectId: string, memoryId: string, revision: number, content: string, signal?: AbortSignal) =>
      request<MemoryItem>(`/v1/projects/${encodeURIComponent(projectId)}/memories/${encodeURIComponent(memoryId)}`, {
        method: 'PUT', signal, body: JSON.stringify({ revision, content })
      }),
    getMemory: (projectId: string, memoryId: string, signal?: AbortSignal) =>
      request<MemoryItem>(`/v1/projects/${encodeURIComponent(projectId)}/memories/${encodeURIComponent(memoryId)}`, { signal }),
    memorySource: (projectId: string, memoryId: string, signal?: AbortSignal) =>
      request<{ conversationId: string; messageId: string; view: 'active' | 'archived' }>(
        `/v1/projects/${encodeURIComponent(projectId)}/memories/${encodeURIComponent(memoryId)}/source`, { signal }),
    createProject: (name: string) => request<Project>('/v1/projects', { method: 'POST', body: JSON.stringify({ name }) }),
    conversations: (projectId: string, view: ConversationView = 'active', signal?: AbortSignal) =>
      request<{ conversations: Conversation[] }>(`/v1/projects/${encodeURIComponent(projectId)}/conversations?${new URLSearchParams({ view })}`, { signal }),
    renameConversation: (projectId: string, conversationId: string, title: string) =>
      request<Conversation>(`/v1/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}`, {
        method: 'PATCH', body: JSON.stringify({ title })
      }),
    archiveConversation: (projectId: string, conversationId: string) =>
      request<Conversation>(`/v1/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/archive`, { method: 'POST' }),
    restoreConversation: (projectId: string, conversationId: string) =>
      request<Conversation>(`/v1/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/restore`, { method: 'POST' }),
    deleteConversation: (projectId: string, conversationId: string) =>
      request<Conversation | null>(`/v1/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}`, { method: 'DELETE' }),
    undeleteConversation: (projectId: string, conversationId: string) =>
      request<Conversation>(`/v1/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/undelete`, { method: 'POST' }),
    conversationPurgeReview: (projectId: string, conversationId: string, signal?: AbortSignal) =>
      request<ConversationPurgeReview>(`/v1/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/purge-review`, { signal }),
    permanentlyDeleteConversation: (projectId: string, conversationId: string, linkedTask?: { id: string; revision: number }) =>
      request<null>(`/v1/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/permanent`, {
        method: 'DELETE', body: JSON.stringify({ confirmId: conversationId, ...(linkedTask ? { linkedTask } : {}) })
      }),
    searchConversationMessages: (projectId: string, query: string, view: ConversationView = 'active', signal?: AbortSignal) =>
      request<{ matches: Array<{ messageId: string; conversationId: string; title: string; createdAt: string; excerpt: string }>; truncated: boolean }>(
        `/v1/projects/${encodeURIComponent(projectId)}/conversations/search?${new URLSearchParams({ q: query, view })}`, { signal }),
    createConversation: (projectId: string, title: string, options: { parentId?: string; temporary?: boolean; mode?: ConversationMode } = {}) => request<Conversation>(`/v1/projects/${encodeURIComponent(projectId)}/conversations`, {
      method: 'POST', body: JSON.stringify({ title, parentId: options.parentId ?? null, temporary: options.temporary ?? false, ...(options.mode ? { mode: options.mode } : {}) })
    }),
    updateConversationMode: (projectId: string, conversationId: string, mode: ConversationMode) =>
      request<Conversation>(`/v1/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/mode`, {
        method: 'PUT', body: JSON.stringify({ mode })
      }),
    messages: (projectId: string, conversationId: string, before?: string, signal?: AbortSignal) =>
      request<{ messages: Message[]; nextBefore: string | null }>(
        `/v1/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/messages?${new URLSearchParams({ limit: '50', ...(before ? { before } : {}) })}`, { signal }),
    messageWindow: (projectId: string, conversationId: string, messageId: string, signal?: AbortSignal, view: 'active' | 'archived' = 'active') =>
      request<{ messages: Message[]; nextBefore: string | null; nextAfter: string | null }>(
        `/v1/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/window${view === 'archived' ? '?view=archived' : ''}`, { signal }),
    messagesAfter: (projectId: string, conversationId: string, messageId: string, signal?: AbortSignal, view: 'active' | 'archived' = 'active') =>
      request<{ messages: Message[]; nextAfter: string | null }>(
        `/v1/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/messages/after/${encodeURIComponent(messageId)}${view === 'archived' ? '?view=archived' : ''}`, { signal }),
    createMessage: (projectId: string, conversationId: string, role: Message['role'], content: string, key: string,
      citationReceipt?: CitationReceipt, attachmentIds: readonly string[] = []) => request<Message>(`/v1/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/messages`, {
      method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify({ role, content,
        ...(role === 'user' && attachmentIds.length > 0 ? { attachmentIds: [...new Set(attachmentIds)] } : {}),
        ...(role === 'assistant' && safeCitationReceipt(citationReceipt) ? { citationReceipt: safeCitationReceipt(citationReceipt) } : {}) })
    }),
    createConversationEngineeringTask: (projectId: string, conversationId: string, messageId: string, idempotencyKey: string, signal?: AbortSignal) =>
      request<Task>(`/v1/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/engineering-task`, {
        method: 'POST', headers: { 'Idempotency-Key': idempotencyKey }, signal
      }),
    saveMessageFeedback: (projectId: string, conversationId: string, messageId: string, rating: MessageFeedbackRating, key: string) =>
      request<{ feedback: MessageFeedback | null }>(`/v1/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/feedback`, {
        method: 'PUT', headers: { 'Idempotency-Key': key }, body: JSON.stringify({ rating })
      }),
    clearMessageFeedback: (projectId: string, conversationId: string, messageId: string, key: string) =>
      request<{ feedback: MessageFeedback | null }>(`/v1/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/feedback`, {
        method: 'DELETE', headers: { 'Idempotency-Key': key }
      }),
    editMessage: (projectId: string, conversationId: string, messageId: string, content: string, key: string) =>
      request<{ conversation: Conversation; message: Message }>(
        `/v1/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/edit`, {
          method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify({ content })
        }),
    tasks: (projectId: string, signal?: AbortSignal) => request<{ tasks: Task[] }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks`, { signal }),
    projectInbox: (projectId: string, signal?: AbortSignal) => request<{ items: ProjectInboxItem[]; truncated: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/inbox`, { signal }),
    saveNotificationLocalReceipt: (projectId: string, eventId: string) => request<{ state: 'delivered' | 'conflict' }>(
      `/v1/projects/${encodeURIComponent(projectId)}/inbox/notifications/${encodeURIComponent(eventId)}/local-receipt`,
      { method: 'POST', body: JSON.stringify({ confirmLocalSave: true }) }),
    cleanNotificationLocalReceipt: (projectId: string, eventId: string) => request<{ state: 'pending' | 'cleaned' | 'conflict' }>(
      `/v1/projects/${encodeURIComponent(projectId)}/inbox/notifications/${encodeURIComponent(eventId)}/local-receipt/cleanup`,
      { method: 'POST', body: JSON.stringify({ confirmLocalCleanup: true }) }),
    orphanNotificationReceipts: (signal?: AbortSignal) => request<{ receipts: Array<{ projectId: string; eventId: string; state: 'pending' | 'cleaned' | 'conflict' }> }>(
      '/v1/system/notification-receipts/orphans', { signal }),
  answerTaskQuestion: (projectId: string, taskId: string, questionId: string, answer: string, revision: number,
    idempotencyKey: string = crypto.randomUUID(), signal?: AbortSignal) =>
      request<AgentQuestionAnswerResult>('/v1/projects/' + encodeURIComponent(projectId) + '/tasks/' + encodeURIComponent(taskId) +
        '/questions/' + encodeURIComponent(questionId) + '/answer', {
        method: 'POST', headers: { 'Idempotency-Key': idempotencyKey }, signal, body: JSON.stringify({ answer, revision })
      }),
    dismissTaskQuestion: (projectId: string, taskId: string, questionId: string, revision: number, signal?: AbortSignal) =>
      request<AgentQuestionDismissResult>('/v1/projects/' + encodeURIComponent(projectId) + '/tasks/' + encodeURIComponent(taskId) +
        '/questions/' + encodeURIComponent(questionId) + '/dismiss', {
        method: 'POST', signal, body: JSON.stringify({ revision })
      }),
    recentEvents: (projectId: string, limit = 50, signal?: AbortSignal) => request<{ events: ProjectEvent[] }>(
      `/v1/projects/${encodeURIComponent(projectId)}/events/recent?limit=${encodeURIComponent(String(limit))}`, { signal }),
    eventHistory: (projectId: string, limit = 50, beforeSequence?: number, signal?: AbortSignal) => {
      const params = new URLSearchParams({ limit: String(limit) });
      if (beforeSequence !== undefined) params.set('beforeSequence', String(beforeSequence));
      return request<ProjectEventHistoryPage>(
        `/v1/projects/${encodeURIComponent(projectId)}/events/history?${params.toString()}`, { signal });
    },
    taskPlan: (projectId: string, taskId: string, signal?: AbortSignal) =>
      request<TaskPlanResponse>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/plan`, { signal }),
    agentAssignments: (projectId: string, taskId: string, signal?: AbortSignal) =>
      request<AgentAssignmentList>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/assignments`, { signal }),
    agentSupervisorRuns: (projectId: string, taskId: string, signal?: AbortSignal) =>
      request<{ runs: AgentSupervisorRun[] }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/supervisor-runs`, { signal }),
    startAgentSupervisorRun: (projectId: string, taskId: string, idempotencyKey: string) =>
      request<{ run: AgentSupervisorRun; created: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/supervisor-runs`, {
        method: 'POST', headers: { 'Idempotency-Key': idempotencyKey }
      }),
    cancelAgentSupervisorRun: (projectId: string, taskId: string, runId: string) =>
      request<{ run: AgentSupervisorRun; cancellationRequested: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/supervisor-runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST' }),
    retryAgentSupervisorChild: (projectId: string, taskId: string, runId: string, assignmentId: string, idempotencyKey: string) =>
      request<{ run: AgentSupervisorRun; created: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/supervisor-runs/${encodeURIComponent(runId)}/children/${encodeURIComponent(assignmentId)}/retry`, {
        method: 'POST', headers: { 'Idempotency-Key': idempotencyKey }
      }),
    agentSupervisorRecoveryPreview: (projectId: string, taskId: string, runId: string, signal?: AbortSignal) =>
      request<AgentSupervisorRecoveryPreview>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/supervisor-runs/${encodeURIComponent(runId)}/recovery`, { signal }),
    prepareAgentSupervisorParentRecovery: (projectId: string, taskId: string, runId: string, fingerprint: string, idempotencyKey: string) =>
      request<AgentSupervisorRecoveryPrepared>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/supervisor-runs/${encodeURIComponent(runId)}/recovery`, {
        method: 'POST', headers: { 'Idempotency-Key': idempotencyKey }, body: JSON.stringify({ fingerprint })
      }),
    agentSupervisorSynthesis: (projectId: string, taskId: string, runId: string, signal?: AbortSignal) =>
      request<AgentSupervisorSynthesisView>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/supervisor-runs/${encodeURIComponent(runId)}/synthesis`, { signal }),
    synthesizeAgentSupervisorReports: (projectId: string, taskId: string, runId: string, fingerprint: string, idempotencyKey: string) =>
      request<AgentSupervisorSynthesisRecord>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/supervisor-runs/${encodeURIComponent(runId)}/synthesis`, {
        method: 'POST', headers: { 'Idempotency-Key': idempotencyKey }, body: JSON.stringify({ fingerprint })
      }),
    createAgentAssignment: (projectId: string, taskId: string,
      input: { specialist: AgentAssignmentRole; objective: string; acceptance: string; budget: AgentAssignmentBudget }, idempotencyKey: string) =>
      request<{ assignment: AgentAssignment; created: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/assignments`, {
        method: 'POST', headers: { 'Idempotency-Key': idempotencyKey }, body: JSON.stringify(input)
      }),
    retryAgentAssignment: (projectId: string, taskId: string, assignmentId: string) =>
      request<{ assignment: AgentAssignment }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/assignments/${encodeURIComponent(assignmentId)}/retry`, { method: 'POST' }),
    reviewAgentAssignmentConflict: (projectId: string, taskId: string, claimKey: string, input: AgentAssignmentConflictReview, idempotencyKey: string) =>
      request<{ conflict: AgentAssignmentConflict }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/assignments/conflicts/${encodeURIComponent(claimKey)}/disposition`, {
        method: 'POST', headers: { 'Idempotency-Key': idempotencyKey }, body: JSON.stringify(input)
      }),
    saveTaskPlan: (projectId: string, taskId: string, revision: number, steps: TaskPlanStep[], reuseCompletedStepIds: string[] = []) =>
      request<TaskPlanResponse>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/plan`, {
        method: 'PUT', body: JSON.stringify({ revision, steps, reuseCompletedStepIds })
      }),
    unresolvedTaskEffects: (projectId: string, taskId: string, signal?: AbortSignal) =>
      request<{ effects: Array<{ id: string; toolId: string; state: 'pending' | 'uncertain'; createdAt: string; updatedAt: string;
        disposition: EffectDisposition | null; deliveryState: 'pending' | 'dispatching' | 'delivered' | 'uncertain' | null; deliveryAttempts: number }>; truncated: boolean }>(
        `/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/unresolved-effects`, { signal }),
    reviewTaskEffect: (projectId: string, taskId: string, effectId: string, disposition: EffectDisposition) =>
      request<{ disposition: EffectDisposition }>(
        `/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/unresolved-effects/${encodeURIComponent(effectId)}/review`,
        { method: 'PUT', body: JSON.stringify({ disposition }) }),
    terminalSessions: (projectId: string, limit = 20) => request<{ sessions: TerminalSessionSummary[] }>(`/v1/projects/${encodeURIComponent(projectId)}/terminal/sessions?limit=${limit}`),
    startTerminalSession: (projectId: string) => request<TerminalSession>(`/v1/projects/${encodeURIComponent(projectId)}/terminal/sessions`, { method: 'POST', body: JSON.stringify({ command: 'git-object-check' }) }),
    terminalSession: (projectId: string, sessionId: string, after = 0) => request<TerminalSession>(`/v1/projects/${encodeURIComponent(projectId)}/terminal/sessions/${encodeURIComponent(sessionId)}?after=${after}`),
    terminalSessionInput: (projectId: string, sessionId: string, objectId: string) => request<{ accepted: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/terminal/sessions/${encodeURIComponent(sessionId)}/input`, { method: 'POST', body: JSON.stringify({ objectId }) }),
    terminalSessionObjects: (projectId: string, sessionId: string, objectIds: string[]) => request<{ accepted: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/terminal/sessions/${encodeURIComponent(sessionId)}/input`, { method: 'POST', body: JSON.stringify({ objectIds }) }),
    resizeTerminalSession: (projectId: string, sessionId: string, cols: number, rows: number) => request<{ resized: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/terminal/sessions/${encodeURIComponent(sessionId)}/resize`, { method: 'POST', body: JSON.stringify({ cols, rows }) }),
    stopTerminalSession: (projectId: string, sessionId: string) => request<{ stopped: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/terminal/sessions/${encodeURIComponent(sessionId)}/stop`, { method: 'POST' }),
    mcpTools: (projectId: string) => request<{ tools: McpTool[] }>(`/v1/projects/${encodeURIComponent(projectId)}/mcp/tools`),
    mcpContent: (projectId: string, signal?: AbortSignal) => request<McpContentCatalog>(`/v1/projects/${encodeURIComponent(projectId)}/mcp/content`, { signal }),
    readMcpResource: (projectId: string, uri: string, signal?: AbortSignal) => request<Record<string, unknown>>(`/v1/projects/${encodeURIComponent(projectId)}/mcp/content/read`, { method: 'POST', body: JSON.stringify({ uri }), signal }),
    subscribeMcpResource: async (projectId: string, uri: string): Promise<string> => {
      const result = await request<unknown>(`/v1/projects/${encodeURIComponent(projectId)}/mcp/subscriptions`, { method: 'POST', body: JSON.stringify({ uri }) });
      if (!result || typeof result !== 'object' || !('id' in result) || typeof result.id !== 'string' || !/^[0-9a-f-]{36}$/u.test(result.id))
        throw new ApiError(502, 'MCP_SUBSCRIPTION_RESPONSE_INVALID');
      return result.id;
    },
    unsubscribeMcpResource: (projectId: string, id: string) => request<null>(`/v1/projects/${encodeURIComponent(projectId)}/mcp/subscriptions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    watchMcpResource: (projectId: string, id: string, onUpdate: () => void, signal: AbortSignal, onConnected?: () => void) => watchMcpSubscription(token, projectId, id, onUpdate, signal, onConnected),
    getMcpPrompt: (projectId: string, name: string, args: Record<string, string>, signal?: AbortSignal) => request<Record<string, unknown>>(`/v1/projects/${encodeURIComponent(projectId)}/mcp/content/prompt`, { method: 'POST', body: JSON.stringify({ name, arguments: args }), signal }),
    callMcpTool: (projectId: string, name: string, args: Record<string, unknown>) => request<McpToolResult>(`/v1/projects/${encodeURIComponent(projectId)}/mcp/tools/${encodeURIComponent(name)}/call`, { method: 'POST', body: JSON.stringify(args) }),
    pluginCatalog: () => request<{ plugins: PluginCatalogEntry[] }>('/v1/plugins/catalog'),
    pluginSettings: (projectId: string, pluginId: string, signal?: AbortSignal) =>
      request<PluginSettings>(pluginSettingsPath(projectId, pluginId), { signal }),
    savePluginSettings: (projectId: string, pluginId: string, configuration: PluginConfiguration) =>
      request<PluginSettings>(pluginSettingsPath(projectId, pluginId), {
        method: 'PUT', body: JSON.stringify({ configuration })
      }),
    projectPlugins: (projectId: string) => request<{ plugins: ProjectPlugin[] }>(`/v1/projects/${encodeURIComponent(projectId)}/plugins`),
    previewPluginImport: (projectId: string, manifest: unknown, signal?: AbortSignal) => request<PluginImportPreview>(`/v1/projects/${encodeURIComponent(projectId)}/plugins/import/preview`, { method: 'POST', body: JSON.stringify({ manifest }), signal }),
    importPlugin: (projectId: string, preview: PluginImportPreview, action: 'install' | 'update') => request<PluginMutation>(`/v1/projects/${encodeURIComponent(projectId)}/plugins/import`, { method: 'POST', body: JSON.stringify({ ...preview, action }) }),
    exportPlugin: (projectId: string, pluginId: string, signal?: AbortSignal) => request<PluginImportPreview>(`/v1/projects/${encodeURIComponent(projectId)}/plugins/${encodeURIComponent(pluginId)}/export`, { signal }),
    installPlugin: (projectId: string, pluginId: string) => request<PluginMutation>(`/v1/projects/${encodeURIComponent(projectId)}/plugins/install`, { method: 'POST', body: JSON.stringify({ pluginId }) }),
    enablePlugin: (projectId: string, pluginId: string, permissions: readonly PluginPermission[]) => request<{ id: string; status: 'enabled'; permissions: PluginPermission[]; grantedPermissions: PluginPermission[] }>(`/v1/projects/${encodeURIComponent(projectId)}/plugins/${encodeURIComponent(pluginId)}/enable`, { method: 'POST', body: JSON.stringify({ permissions: [...permissions] }) }),
    pluginAction: (projectId: string, pluginId: string, action: 'disable' | 'revoke' | 'uninstall') => request<{ id?: string; status?: ProjectPlugin['status']; uninstalled?: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/plugins/${encodeURIComponent(pluginId)}/${action}`, { method: 'POST' }),
    updatePlugin: (projectId: string, pluginId: string, version: string) => request<PluginMutation>(`/v1/projects/${encodeURIComponent(projectId)}/plugins/${encodeURIComponent(pluginId)}/update`, { method: 'POST', body: JSON.stringify({ version }) }),
    pluginSkill: (projectId: string, pluginId: string, skillId: string) => request<PluginSkill>(`/v1/projects/${encodeURIComponent(projectId)}/plugins/${encodeURIComponent(pluginId)}/skills/${encodeURIComponent(skillId)}`),
    callPluginTool: (projectId: string, pluginId: string, toolName: string, args: Record<string, unknown>) => request<McpToolResult>(`/v1/projects/${encodeURIComponent(projectId)}/plugins/${encodeURIComponent(pluginId)}/mcp-tools/${encodeURIComponent(toolName)}`, { method: 'POST', body: JSON.stringify({ args }) }),
    approveTerminal: (projectId: string) => request<{ id: string; command: string; cwd: string; expiresAt: string }>(`/v1/projects/${encodeURIComponent(projectId)}/terminal/approvals`, {
      method: 'POST', body: JSON.stringify({ command: 'git-log' })
    }),
    runTerminal: (projectId: string, command: 'git-status' | 'git-diff-stat' | 'node-version' | 'git-log', cwd?: string, approvalId?: string) => request<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean; cancelled: boolean; outputTruncated: boolean; terminationUncertain: boolean; outcome: 'uncertain' | 'cancelled' | 'timed-out' | 'output-capped' | 'succeeded' | 'failed' }>(`/v1/projects/${encodeURIComponent(projectId)}/terminal/run`, {
      method: 'POST', body: JSON.stringify({ command, ...(cwd ? { cwd } : {}), ...(approvalId ? { approvalId } : {}) })
    }),
    createTask: (projectId: string, objective: string, idempotencyKey: string = crypto.randomUUID()) => request<Task>(`/v1/projects/${encodeURIComponent(projectId)}/tasks`, {
        method: 'POST', headers: { 'Idempotency-Key': idempotencyKey }, body: JSON.stringify({ objective })
    }),
    transitionTask: (projectId: string, task: Task, state: TaskState) => request<Task>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(task.id)}/transition`, {
      method: 'POST', body: JSON.stringify({ state, revision: task.revision })
    }),
    runReviewedVoiceTask: (projectId: string, taskId: string, model: string, providerId: string, signal?: AbortSignal) =>
      request<Task>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/run-next`, {
        method: 'POST', signal, body: JSON.stringify({ reviewedVoiceRun: true, privacy: 'local-only', engine: 'native', taskId, model, providerId })
      }),
    runNextTask: (projectId: string, privacy: Privacy, model?: string, providerId?: string, workspaceRoot?: string, pluginSkill?: { pluginId: string; skillId: string }, taskId?: string, signal?: AbortSignal, engine: TaskExecutionEngine = 'native', recoveryPacketId?: string, synthesisPacketId?: string, browserUrl?: string, browserAction?: BrowserAction, browserScreenshotConsent?: boolean, browserUpload?: BrowserUploadRequest, securityReviewAuthorized?: boolean, useProjectRepository?: boolean, isolatedTestsAuthorized?: boolean) => request<BrowserTaskResponse>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/run-next`, {
      signal,
      method: 'POST', body: JSON.stringify({ privacy, model, providerId, workspaceRoot, pluginSkill, ...(taskId ? { taskId } : {}),
        ...(recoveryPacketId ? { recoveryPacketId } : {}),
        ...(synthesisPacketId ? { synthesisPacketId } : {}),
        ...(browserUrl ? { browserUrl } : {}),
        ...(browserAction ? { browserAction } : {}),
        ...(browserUrl && browserScreenshotConsent === true ? { browserScreenshotConsent: true } : {}),
        ...(browserUrl && browserUpload ? { browserUpload } : {}),
        ...(securityReviewAuthorized === true ? { securityReviewAuthorized: true } : {}),
        ...(isolatedTestsAuthorized === true ? { isolatedTestsAuthorized: true } : {}),
        ...(useProjectRepository === true ? { useProjectRepository: true } : {}),
        ...(engine === 'native' ? {} : { engine }) })
    }),
    downloadBrowserFile: async (projectId: string, taskId: string, receipt: BrowserDownloadReceipt, signal?: AbortSignal) => {
      const extensionTypes: Readonly<Record<string, BrowserDownloadMediaType>> = {
        txt: 'text/plain', csv: 'text/csv', json: 'application/json', pdf: 'application/pdf'
      };
      const extension = receipt.fileName.split('.').at(-1)?.toLowerCase() ?? '';
      if (!/^[A-Za-z0-9_-]{43}$/u.test(receipt.id) || !/^[A-Za-z0-9][A-Za-z0-9 _().-]{0,119}\.(?:txt|csv|json|pdf)$/iu.test(receipt.fileName) ||
          extensionTypes[extension] !== receipt.mediaType || !Number.isSafeInteger(receipt.byteLength) || receipt.byteLength < 1 ||
          receipt.byteLength > MAX_BROWSER_TASK_DOWNLOAD_BYTES || !Number.isFinite(Date.parse(receipt.expiresAt)) ||
          Date.parse(receipt.expiresAt) <= Date.now()) throw new ApiError(502, 'BROWSER_DOWNLOAD_RECEIPT_INVALID');
      const headers = new Headers({ Authorization: `Bearer ${token}` });
      const response = await fetch(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/browser-downloads/${encodeURIComponent(receipt.id)}`,
        { headers, cache: 'no-store', ...(signal ? { signal } : {}) });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        const code = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
          ? body.error : `HTTP_${response.status}`;
        throw new ApiError(response.status, code);
      }
      const type = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
      const length = response.headers.get('content-length');
      const disposition = response.headers.get('content-disposition');
      if (type !== receipt.mediaType || length !== String(receipt.byteLength) ||
          disposition !== `attachment; filename="${receipt.fileName}"` || !response.body) {
        await response.body?.cancel().catch(() => undefined);
        throw new ApiError(502, 'BROWSER_DOWNLOAD_RESPONSE_INVALID');
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          received += value.byteLength;
          if (received > receipt.byteLength || received > MAX_BROWSER_TASK_DOWNLOAD_BYTES) {
            value.fill(0);
            await reader.cancel().catch(() => undefined);
            throw new ApiError(502, 'BROWSER_DOWNLOAD_RESPONSE_INVALID');
          }
          chunks.push(new Uint8Array(value));
          value.fill(0);
        }
      } catch (problem) {
        for (const chunk of chunks) chunk.fill(0);
        if (problem instanceof ApiError || signal?.aborted) throw problem;
        throw new ApiError(502, 'BROWSER_DOWNLOAD_RESPONSE_INVALID');
      } finally { reader.releaseLock(); }
      if (received !== receipt.byteLength) {
        for (const chunk of chunks) chunk.fill(0);
        throw new ApiError(502, 'BROWSER_DOWNLOAD_RESPONSE_INVALID');
      }
      const bytes = new Uint8Array(received);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; chunk.fill(0); }
      if (receipt.mediaType === 'application/pdf') {
        if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') { bytes.fill(0); throw new ApiError(502, 'BROWSER_DOWNLOAD_RESPONSE_INVALID'); }
      } else {
        let text: string;
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
        catch { bytes.fill(0); throw new ApiError(502, 'BROWSER_DOWNLOAD_RESPONSE_INVALID'); }
        if (text.includes('\u0000')) { bytes.fill(0); throw new ApiError(502, 'BROWSER_DOWNLOAD_RESPONSE_INVALID'); }
        if (receipt.mediaType === 'application/json') {
          try { JSON.parse(text); } catch { bytes.fill(0); throw new ApiError(502, 'BROWSER_DOWNLOAD_RESPONSE_INVALID'); }
        }
      }
      const blob = new Blob([bytes], { type: receipt.mediaType });
      bytes.fill(0);
      return { blob, fileName: receipt.fileName };
    },
    cancelTaskRun: (projectId: string, taskId: string) => request<{ cancellationRequested: boolean; task?: Task }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/cancel-run`, { method: 'POST' }),
    verifyTask: (projectId: string, taskId: string, evidence: string, claims: Array<{ kind: 'workspace.readText'; path: string; sha256: string }>, assignmentDecision?: 'accept' | 'reject', manualReviewDecision?: 'accept' | 'reject', workspaceEvidenceIds?: string[], workspaceReview?: WorkspaceReviewAcknowledgment) => request<Task>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/verify`, { method: 'POST', body: JSON.stringify({ evidence, claims, ...(assignmentDecision ? { assignmentDecision } : {}), ...(manualReviewDecision ? { manualReviewDecision } : {}), ...(workspaceEvidenceIds ? { workspaceEvidenceIds } : {}), ...(workspaceReview ? { workspaceReview } : {}) }) }),
    approveWorkspaceWrite: (projectId: string, taskId: string, path: string, originalSha256: string, updatedSha256: string) => request<{ approvalId: string }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/approvals/workspace-write`, { method: 'POST', body: JSON.stringify({ path, originalSha256, updatedSha256 }) }),
    patchProposal: (projectId: string, proposalId: string) => request<{ id: string; taskId: string; path: string; operation: 'replace' | 'create'; oldContent: string; newContent: string; originalSha256: string; updatedSha256: string; expiresAt: string; state: 'pending' | 'approved'; grantExpiresAt: string | null }>(`/v1/projects/${encodeURIComponent(projectId)}/patch-proposals/${encodeURIComponent(proposalId)}`),
    verifyPatchProposal: (projectId: string, proposalId: string, signal?: AbortSignal) => request<WorkspaceProposalVerification>(`/v1/projects/${encodeURIComponent(projectId)}/patch-proposals/${encodeURIComponent(proposalId)}/verify`, { method: 'POST', ...(signal ? { signal } : {}) }),
    taskPatchProposals: (projectId: string, taskId: string, cursor?: string) => request<{ items: Array<{ id: string; path: string; originalSha256: string; updatedSha256: string; createdAt: string; expiresAt: string; state: 'pending' | 'approved' | 'applying' | 'rolling-back'; grantExpiresAt: string | null }>; nextCursor: string | null }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/patch-proposals${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`),
    workspaceDirectory: (projectId: string, taskId: string, path: string, signal?: AbortSignal) => {
      const query = new URLSearchParams({ path });
      return request<WorkspaceBrowserDirectory>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/files?${query}`, { signal });
    },
    searchWorkspace: (projectId: string, taskId: string, query: string, signal?: AbortSignal) => {
      const params = new URLSearchParams({ q: query });
      return request<WorkspaceBrowserSearch>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/search?${params}`, { signal });
    },
    readWorkspaceFile: (projectId: string, taskId: string, path: string, signal?: AbortSignal) => {
      const query = new URLSearchParams({ path });
      return request<WorkspaceBrowserFile>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/file?${query}`, { signal });
    },
    reviewWorkspace: (projectId: string, taskId: string, signal?: AbortSignal) =>
      request<IndependentWorkspaceReview>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/independent-review`, { method: 'POST', signal }),
    workspaceEvidence: (projectId: string, taskId: string, signal?: AbortSignal) =>
      request<{ entries: WorkspaceEvidence[] }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/evidence`, { signal }),
    workspaceVerificationReceipt: (projectId: string, taskId: string, signal?: AbortSignal) =>
      request<WorkspaceVerificationReceipt>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace-verification-receipt`, { signal }),
    workspaceVerificationFreshness: (projectId: string, taskId: string, signal?: AbortSignal) =>
      request<WorkspaceVerificationFreshness>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace-verification-freshness`, { signal }),
    workspaceContext: (projectId: string, taskId: string, signal?: AbortSignal) =>
      request<{ workspace: string; location: 'local'; git: { available: boolean; branch: string | null; commit: string | null };
        execution: { location: 'local'; host: string; os: string; release: string; architecture: string; logicalParallelism: number;
          memoryTotalBytes: number; memoryFreeBytes: number; workingDirectory: string;
          permissions: { workspaceRead: true; fileChanges: 'review-required'; terminal: 'explicit-approval' } } }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/context`, { signal }),
    workspaceEnvironments: (projectId: string, taskId: string, signal?: AbortSignal) =>
      request<{ environments: Array<{ id: string; available: boolean; operations: string[]; reason: string }> }>(
        `/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/environments`, { signal }),
    previewWorkspaceHtml: async (projectId: string, taskId: string, path: string, signal?: AbortSignal) => {
      const query = new URLSearchParams({ path });
      const result = await request<{ url: string; expiresAt: string }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/preview?${query}`, { method: 'POST', signal });
      if (!/^\/sandbox-apps\/[A-Za-z0-9_-]{43}$/u.test(result.url) || !Number.isFinite(Date.parse(result.expiresAt)) || Date.parse(result.expiresAt) <= Date.now()) throw new ApiError(502, 'SANDBOX_APP_RESPONSE_INVALID');
      return result.url;
    },
    workspaceCheckpoints: (projectId: string, taskId: string, signal?: AbortSignal) =>
      request<{ checkpoints: Array<{ id: string; path: string; operation: 'replace' | 'create'; originalSha256: string; updatedSha256: string; createdAt: string }> }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/checkpoints`, { signal }),
    restoreWorkspaceCheckpoint: (projectId: string, taskId: string, id: string) =>
      request<WorkspacePatchProposal>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/checkpoints/${encodeURIComponent(id)}/restore`, { method: 'POST' }),
    testWorkspace: (projectId: string, taskId: string, signal?: AbortSignal, paths: string[] = []) => {
      const query = new URLSearchParams({ environment: 'container' });
      for (const path of paths) query.append('path', path);
      return request<IsolatedTestResult>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/test?${query}`, { method: 'POST', signal });
    },
    buildWorkspace: (projectId: string, taskId: string, signal?: AbortSignal) =>
      request<WorkspaceValidation>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/build`, { method: 'POST', signal }),
    validateWorkspace: (projectId: string, taskId: string, signal?: AbortSignal) =>
      request<WorkspaceValidation>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/validate`, { method: 'POST', signal }),
    lintWorkspace: (projectId: string, taskId: string, signal?: AbortSignal) =>
      request<WorkspaceValidation>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/lint`, { method: 'POST', signal }),
    workspaceGitStatus: (projectId: string, taskId: string, signal?: AbortSignal) =>
      request<{ branch: string | null; head: string | null; branches: string[]; worktreeCount: number;
        entries: Array<{ path: string; index: string; working: string; conflict: boolean }>; conflicts: number; hiddenEntries: number; stagedEntries: number }>(
        `/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/git-status`, { signal }),
    workspaceGitHistory: (projectId: string, taskId: string, offset: number, head: string | null, signal?: AbortSignal) => {
      const query = new URLSearchParams({ offset: String(offset) });
      if (head) query.set('head', head);
      return request<{ head: string; commits: Array<{ hash: string; parents: string[]; author: string | null; date: string; subject: string | null }>; nextOffset: number | null }>(
        `/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/git-history?${query}`, { signal });
    },
    workspaceGitCommitFiles: (projectId: string, taskId: string, commit: string, head: string, signal?: AbortSignal) => {
      const query = new URLSearchParams({ commit, head });
      return request<{ head: string; commit: string; firstParent: string | null; files: Array<{ path: string; status: 'A' | 'D' | 'M' | 'T' }>; withheld: number }>(
        `/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/git-commit-files?${query}`, { signal });
    },
    workspaceGitHistoricalDiff: (projectId: string, taskId: string, commit: string, head: string, path: string, signal?: AbortSignal) => {
      const query = new URLSearchParams({ commit, head, path });
      return request<{ head: string; commit: string; firstParent: string | null; path: string; status: 'A' | 'D' | 'M';
        lines: Array<{ kind: 'context' | 'removed' | 'added'; oldLine: number | null; newLine: number | null; text: string; ending: 'lf' | 'crlf' | 'none' }>;
        truncated: boolean; beforeEndsWithNewline: boolean; afterEndsWithNewline: boolean }>(
        `/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/git-historical-diff?${query}`, { signal });
    },
    workspaceGitWorktrees: (projectId: string, taskId: string, signal?: AbortSignal) =>
      request<{ worktrees: Array<{ number: number; current: boolean; head: string | null; branch: string | null;
        detached: boolean; bare: boolean; locked: boolean; prunable: boolean }>; truncated: boolean }>(
        `/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/git-worktrees`, { signal }),
    workspaceGitDivergence: (projectId: string, taskId: string, signal?: AbortSignal) =>
      request<{ state: 'detached' | 'no-upstream' | 'tracking-missing' | 'ready'; head: string; branch: string | null;
        upstream: string | null; upstreamHead: string | null; ahead: number | null; behind: number | null }>(
        `/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/git-divergence`, { signal }),
    workspaceLocalFetchPreview: (projectId: string, taskId: string, signal?: AbortSignal) =>
      request<{ branch: string; workspaceHead: string; sourceHead: string; previous: string | null; targetRef: string; fingerprint: string }>(
        `/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/git-local-fetch-preview`, { signal }),
    approveWorkspaceLocalFetch: (projectId: string, taskId: string, fingerprint: string) =>
      request<{ approvalId: string; expiresInSeconds: number }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/git-local-fetch-approvals`,
        { method: 'POST', body: JSON.stringify({ fingerprint }) }),
    revokeWorkspaceLocalFetch: (projectId: string, taskId: string, approvalId: string) =>
      request<{ revoked: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/git-local-fetch-approvals/${encodeURIComponent(approvalId)}`, { method: 'DELETE' }),
    executeWorkspaceLocalFetch: (projectId: string, taskId: string, approvalId: string) =>
      request<{ status: 'updated' | 'uncertain'; head?: string }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/git-local-fetch`,
        { method: 'POST', body: JSON.stringify({ approvalId }) }),
    prepareWorkspaceGitCommit: (projectId: string, taskId: string, patchIds: string[], signal?: AbortSignal) =>
      request<{ head: string; files: Array<{ patchId: string; path: string; originalSha256: string; updatedSha256: string }>;
        branch: string; fingerprint: string; indexUnmodified: true }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/git-prepare`, {
        method: 'POST', signal, body: JSON.stringify({ patchIds })
      }),
    approveWorkspaceGitCommit: (projectId: string, taskId: string, patchIds: string[], fingerprint: string, message: string) =>
      request<{ approvalId: string; expiresInSeconds: number }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/git-commit-approvals`, {
        method: 'POST', body: JSON.stringify({ patchIds, fingerprint, message })
      }),
    commitWorkspaceGit: (projectId: string, taskId: string, approvalId: string) =>
      request<{ status: 'committed' | 'uncertain'; commit?: string }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/git-commit`, {
        method: 'POST', body: JSON.stringify({ approvalId })
      }),
    revokeWorkspaceGitApproval: (projectId: string, taskId: string, approvalId: string) =>
      request<{ revoked: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/git-commit-approvals/${encodeURIComponent(approvalId)}`, { method: 'DELETE' }),
    workspaceGitDiff: (projectId: string, taskId: string, path: string, signal?: AbortSignal) => {
      const query = new URLSearchParams({ path });
      return request<{ path: string; original: string; modified: string; originalSha256: string | null; modifiedSha256: string | null; tracked: boolean }>(
        `/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/git-diff?${query}`, { signal });
    },
    createWorkspacePatchProposal: (projectId: string, taskId: string, input: { path: string; originalSha256: string; content: string } | { path: string; create: true; content: string }) =>
      request<WorkspacePatchProposal>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/workspace/patch-proposals`, {
        method: 'POST', body: JSON.stringify(input)
      }),
    taskFollowUpEligibility: async (projectId: string, taskId: string, signal?: AbortSignal) =>
      parseFollowUpEligibility(await request<unknown>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/follow-up-eligibility`, { signal })),
    createTaskFollowUp: (projectId: string, taskId: string, instruction: string, key: string) =>
      request<Task>(`/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/follow-ups`, {
        method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify({ instruction })
      }),
    approvePatchProposal: (projectId: string, proposalId: string) => request<{ approvalId: string; expiresInSeconds: number }>(`/v1/projects/${encodeURIComponent(projectId)}/patch-proposals/${encodeURIComponent(proposalId)}/approve`, { method: 'POST' }),
    rejectPatchProposal: (projectId: string, proposalId: string) => request<{ id: string; state: 'rejected' }>(`/v1/projects/${encodeURIComponent(projectId)}/patch-proposals/${encodeURIComponent(proposalId)}/reject`, { method: 'POST' }),
    reconcilePatchProposal: (projectId: string, proposalId: string) => request<{ id: string; state: 'approved' | 'applied' | 'rolled-back' }>(`/v1/projects/${encodeURIComponent(projectId)}/patch-proposals/${encodeURIComponent(proposalId)}/reconcile`, { method: 'POST' }),
    applyPatchProposal: (projectId: string, proposalId: string) => request<{ applied: boolean; path: string; rollbackAvailable: boolean }>(`/v1/projects/${encodeURIComponent(projectId)}/patch-proposals/${encodeURIComponent(proposalId)}/apply`, { method: 'POST' }),
    rollbackPatchProposal: (projectId: string, proposalId: string) => request<{ rolledBack: boolean; path: string }>(`/v1/projects/${encodeURIComponent(projectId)}/patch-proposals/${encodeURIComponent(proposalId)}/rollback`, { method: 'POST' }),
    modelRoutingObservations: (privacy: 'local-only' | 'cloud-assisted', signal?: AbortSignal) =>
      request<{ observations: ModelRoutingObservation[] }>(`/v1/models/routing-observations?privacy=${privacy}`, { signal }),
    modelCapabilityReport: (privacy: 'local-only' | 'cloud-assisted', providerId: string, modelId: string, signal?: AbortSignal) =>
      request<{ report: ModelCapabilityReport | null }>(`/v1/models/capability-check?${new URLSearchParams({ privacy, providerId, modelId })}`, { signal }),
    verifyModelCapabilities: (privacy: 'local-only' | 'cloud-assisted', providerId: string, modelId: string, signal?: AbortSignal) =>
      request<{ report: ModelCapabilityReport }>('/v1/models/capability-check', { method: 'POST', signal,
        body: JSON.stringify({ privacy, providerId, modelId, consent: true }) }),
    models: (privacy: 'local-only' | 'cloud-assisted' = 'local-only', signal?: AbortSignal, refresh = false) =>
      request<{ providers: Probe[] }>(`/v1/models?privacy=${encodeURIComponent(privacy)}${refresh ? '&refresh=true' : ''}`, { signal }),
    visionModels: (signal?: AbortSignal) => request<{ models: LocalVisionModel[] }>('/v1/vision/models', { signal }),
    codexEngineeringStatus: (signal?: AbortSignal) => request<CodexEngineeringStatus>('/v1/system/codex-engine/status', { signal }),
    probeCodexAppServer: (signal?: AbortSignal) => request<CodexAppServerStatus>('/v1/system/codex-app-server/probe', { method: 'POST', signal }),
    windowsUiaStatus: (signal?: AbortSignal) => request<WindowsUiaStatus>('/v1/system/windows-uia/status', { signal }),
    stopWindowsUia: (projectId: string) => request<{ stopped: true; revokedApprovals: number; cancelledRequests: number; actionOutcomeUnknown: boolean }>(
      `/v1/projects/${encodeURIComponent(projectId)}/computer/windows/emergency-stop`, { method: 'POST' }),
    browserRuntimeStatus: (signal?: AbortSignal) => request<BrowserRuntimeStatus>('/v1/system/browser/status', { signal }),
    listWindows: (projectId: string, signal?: AbortSignal) => request<{ windows: WindowsUiaTarget[]; truncated: boolean }>(
      `/v1/projects/${encodeURIComponent(projectId)}/computer/windows`, { method: 'POST', signal }),
    inspectWindow: (projectId: string, targetId: string, signal?: AbortSignal) => request<{ tree: WindowsUiaTree }>(
      `/v1/projects/${encodeURIComponent(projectId)}/computer/windows/${encodeURIComponent(targetId)}/tree`, { method: 'POST', signal }),
    approveWindowAction: (projectId: string, targetId: string, action: WindowsUiaAction) => request<{ approvalId: string; expiresInSeconds: number }>(
      `/v1/projects/${encodeURIComponent(projectId)}/computer/windows/${encodeURIComponent(targetId)}/action-approvals`,
      { method: 'POST', body: JSON.stringify({ action }) }),
    revokeWindowAction: (projectId: string, approvalId: string) => request<{ revoked: boolean }>(
      `/v1/projects/${encodeURIComponent(projectId)}/computer/windows/action-approvals/${encodeURIComponent(approvalId)}`, { method: 'DELETE' }),
    performWindowAction: (projectId: string, approvalId: string, signal?: AbortSignal) => request<{ kind: WindowsUiaAction['kind']; performed: true }>(
      `/v1/projects/${encodeURIComponent(projectId)}/computer/windows/actions`, { method: 'POST', body: JSON.stringify({ approvalId }), signal }),
    approveWindowCapture: (projectId: string, targetId: string) => request<{ approvalId: string; expiresInSeconds: number }>(
      `/v1/projects/${encodeURIComponent(projectId)}/computer/windows/${encodeURIComponent(targetId)}/capture-approvals`, { method: 'POST' }),
    revokeWindowCapture: (projectId: string, approvalId: string) => request<{ revoked: boolean }>(
      `/v1/projects/${encodeURIComponent(projectId)}/computer/windows/capture-approvals/${encodeURIComponent(approvalId)}`, { method: 'DELETE' }),
    captureWindow: (projectId: string, approvalId: string, signal?: AbortSignal) => request<WindowsUiaCapture>(
      `/v1/projects/${encodeURIComponent(projectId)}/computer/windows/captures`, { method: 'POST', body: JSON.stringify({ approvalId }), signal }),
    events: async (projectId: string, after: number, signal: AbortSignal, onEvent: (event: unknown) => void,
      onConnect?: () => void) => {
      const response = await fetch(`/v1/projects/${encodeURIComponent(projectId)}/events/stream?after=${after}`, {
        headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal
      });
      if (!response.ok || !response.body) {
        const retry = response.headers.get('retry-after');
        const retryAfterMs = response.status === 429 && retry && /^(?:[1-9]|[1-5][0-9]|60)$/u.test(retry)
          ? Number(retry) * 1000 : undefined;
        throw new ApiError(response.status, 'EVENT_STREAM_FAILED', retryAfterMs);
      }
      if (!response.headers.get('content-type')?.includes('text/event-stream')) throw new Error('ECHA_EVENT_STREAM_INVALID');
      onConnect?.();
      await readProjectEventStream(response.body, onEvent, projectId);
    },
    chat: (messages: Array<{ role: Message['role']; content: string }>, privacy: Privacy, model?: string, providerId?: string, signal?: AbortSignal,
      scope?: { projectId: string; conversationId: string; userMessageId: string }, reasoningEffort?: ReasoningEffort) => request<ChatResponse>('/v1/chat', {
      method: 'POST', body: JSON.stringify({ messages: messages.map(({ role, content }) => ({ role, content })), privacy,
        ...(model ? { model } : {}), ...(providerId ? { providerId } : {}), ...(scope ?? {}), ...(reasoningEffort ? { reasoningEffort } : {}) }), signal
    }),
    findChatRun: async (scope: { projectId: string; conversationId: string; userMessageId: string }, privacy: Privacy, signal?: AbortSignal): Promise<RecoverableChatRun | null> => {
      try {
        const run = await request<RecoverableChatRun>(`/v1/projects/${encodeURIComponent(scope.projectId)}/conversations/${encodeURIComponent(scope.conversationId)}/chat-runs/by-message/${encodeURIComponent(scope.userMessageId)}?privacy=${privacy}`, { signal, cache: 'no-store' });
        if (!run || typeof run.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(run.id) ||
            !['running', 'complete', 'failed', 'cancelled', 'expired'].includes(run.state)) throw new Error('Invalid saved chat run.');
        return run;
      } catch (error) { if (error instanceof ApiError && error.status === 404) return null; throw error; }
    },
    finalizeChatRun: async (scope: { projectId: string; conversationId: string }, privacy: Privacy, runId: string, signal?: AbortSignal) => {
      signal?.throwIfAborted();
      const path = `/v1/projects/${encodeURIComponent(scope.projectId)}/conversations/${encodeURIComponent(scope.conversationId)}/chat-runs/${encodeURIComponent(runId)}`;
      const cancel = () => {
        if (signal?.reason instanceof DOMException && signal.reason.name === 'ChatDisconnected') return;
        void fetch(`${path}?privacy=${privacy}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', keepalive: true }).catch(() => {});
      };
      signal?.addEventListener('abort', cancel, { once: true });
      try { return await request<Message>(`${path}/finalize?privacy=${privacy}`, { method: 'POST', signal, cache: 'no-store' }); }
      finally { signal?.removeEventListener('abort', cancel); }
    },
    streamChat: async (messages: Array<{ role: Message['role']; content: string }>, privacy: Privacy,
      onDelta: (text: string) => void, model?: string, providerId?: string, signal?: AbortSignal,
      scope?: { projectId: string; conversationId: string; userMessageId: string }, reasoningEffort?: ReasoningEffort,
      temporary = false, resumeRunId?: string): Promise<StreamChatResult> => {
      const payload = { messages: messages.map(({ role, content }) => ({ role, content })), privacy,
        ...(model ? { model } : {}), ...(providerId ? { providerId } : {}), ...(reasoningEffort ? { reasoningEffort } : {}) };
      if (resumeRunId && (!scope || temporary || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(resumeRunId))) throw new Error('Invalid saved chat run.');
      const runId = scope && !temporary ? resumeRunId ?? crypto.randomUUID() : undefined;
      const runPath = scope && runId ? `/v1/projects/${encodeURIComponent(scope.projectId)}/conversations/${encodeURIComponent(scope.conversationId)}/chat-runs/${runId}` : null;
      const headers = { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' };
      const cancelRun = () => {
        if (signal?.reason instanceof DOMException && signal.reason.name === 'ChatDisconnected') return;
        if (runPath) void fetch(`${runPath}?privacy=${privacy}`, { method: 'DELETE', headers, cache: 'no-store', keepalive: true }).catch(() => {});
      };
      signal?.addEventListener('abort', cancelRun, { once: true });
      try {
      signal?.throwIfAborted();
      const start = () => resumeRunId ? fetch(`${runPath}?privacy=${privacy}&after=0`, { headers, signal, cache: 'no-store' }) : fetch(runPath ?? '/v1/chat/stream', {
        method: 'POST', cache: 'no-store', signal,
        headers, body: JSON.stringify(runPath ? { ...payload, userMessageId: scope!.userMessageId } : { ...payload, ...(scope ?? {}) })
      });
      let response: Response;
      try { response = await start(); }
      catch (error) {
        if (!runPath || signal?.aborted || !(error instanceof TypeError)) throw error;
        // The same run ID makes an uncertain initial POST safe to repeat.
        response = await start();
      }
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        const code = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
          ? body.error : `HTTP_${response.status}`;
        throw new ApiError(response.status, code);
      }
      if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
        throw new Error('Provider returned no event stream. The request was not retried automatically.');
      }
      let answer = '';
      let sawDone = false;
      let citations: MessageCitation[] = [];
      let citationReceipt: CitationReceipt = null;
      let modelProvenance: ModelProvenance | null = null;
      let cursor = 0, retries = 0;
      const consume = async (current: Response) => {
      if (!current.body || !current.headers.get('content-type')?.includes('text/event-stream')) throw new Error('Invalid chat stream.');
      await readBoundedChatEvents(current.body, (eventName, payload, id) => {
        if (eventName === 'echa.stream-error') throw new Error('The saved chat run failed or was cancelled. The partial response was not saved.');
        if (runPath) {
          if (!id || !/^[1-9][0-9]{0,5}$/u.test(id) || Number(id) !== cursor + 1) throw new Error('Invalid chat replay cursor.');
          cursor = Number(id);
        }
        if (eventName === 'echa.citations') {
          try {
            const envelope = readCitationEnvelope(payload);
            citations = envelope.citations;
            citationReceipt = envelope.citationReceipt;
            modelProvenance = envelope.modelProvenance;
          } catch { citations = []; citationReceipt = null; modelProvenance = null; }
          return true;
        }
        const delta = readOpenAiEvent(payload);
        if (delta === null) { sawDone = true; return false; }
        if (delta) {
          if (answer.length + delta.length > MAX_CHAT_RESPONSE_CHARACTERS) throw new Error('Chat response exceeded the size limit.');
          answer += delta; onDelta(answer);
        }
        return true;
      });
      };
      for (;;) {
        try { await consume(response); }
        catch (error) {
          if (!runPath || signal?.aborted || !(error instanceof TypeError) || retries >= 3) throw error;
        }
        if (sawDone || !runPath || retries >= 3) break;
        signal?.throwIfAborted();
        retries++;
        for (;;) {
          try {
            response = await fetch(`${runPath}?privacy=${privacy}&after=${cursor}`, { headers, signal, cache: 'no-store' });
            if (!response.ok) throw new ApiError(response.status, 'CHAT_RUN_UNAVAILABLE');
            break;
          } catch (error) {
            if (signal?.aborted || !(error instanceof TypeError) || retries >= 3) throw error;
            retries++;
          }
        }
      }
      if (!sawDone) throw new Error('Provider stream ended without completion. The partial response was not saved.');
      if (!answer.trim()) throw new Error('Provider returned no usable text response. Your message was saved.');
      return { content: answer, citations, citationReceipt, ...(modelProvenance ? { modelProvenance } : {}), ...(runId ? { runId } : {}) };
      } finally { signal?.removeEventListener('abort', cancelRun); }
    }
  };
}
