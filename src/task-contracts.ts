import { Type, type Static } from 'typebox';
import { personalAgentMemoryOpenApiPaths } from './personal-agent-memory.js';
import { realtimeStatusSchema, realtimeSessionSchema } from './openai-realtime.js';
import { workspaceVerificationReceiptSchema } from './workspace-verification-receipt.js';
import { workspaceVerificationFreshnessSchema } from './workspace-verification-freshness.js';
import { artifactVerificationResponseSchema } from './artifact-verification-contracts.js';
import { artifactChartSchema, artifactDiagramSchema } from './artifact-visual-contracts.js';
import { artifactSecretScanResponseSchema } from './artifact-secret-scan-api.js';
import { workspaceExportRequestSchema, workspaceExportResponseSchema } from './project-workspace-export.js';
import { localDatasetProfileResponseSchema, localVideoFrameStatusSchema } from './local-media-contracts.js';
import { localImageOpenApiPaths } from './local-image-contracts.js';
import { researchOpenApiPaths } from './research-api-contracts.js';
import { knowledgeRefreshOpenApiPaths } from './knowledge-refresh-contracts.js';
import { agentRunActivityResponseSchema } from './agent-activity.js';
import { imageProcessingOpenApiPaths } from './local-image-processing-contracts.js';
import { documentOpenApiPaths } from './document-api-contracts.js';
import { taskFollowUpOpenApiPaths } from './task-follow-up-contracts.js';
import { workspacePatchOpenApiPaths } from './workspace-patch-contracts.js';
import { projectArtifactOpenApiPaths } from './project-artifact-api-contracts.js';
import { projectImageAssetOpenApiPaths } from './project-image-assets-api.js';
import { projectImageAnalysisOpenApiPaths } from './project-image-analysis-api.js';
import { projectEventOpenApiPaths, projectEventCursorSchema, parseProjectEventCursor } from './project-event-contracts.js';
import { workspaceGitOpenApiPaths } from './workspace-git-contracts.js';
import { workspaceProposalVerificationOpenApiPaths } from './workspace-proposal-verification-api.js';
import { workspaceExecutionOpenApiPaths } from './workspace-execution-contracts.js';
import { workspaceInspectionOpenApiPaths, workspaceBrowserPathSchema, workspaceBrowserDirectoryPage, workspaceBrowserFile, workspaceBrowserSearch } from './workspace-inspection-contracts.js';
import { projectModelPreferenceSchema, projectModelPreferenceRequestSchema } from './project-model-preferences.js';
import { projectPermissionsUpdateSchema } from './project-permissions.js';
import { projectExecutionSettingsUpdateSchema } from './project-execution-settings.js';
import { projectRepositoryBindingResponseSchema, projectRepositoryBindingUpdateSchema } from './project-repository-binding.js';
import { projectAttachmentCursorSchema, projectAttachmentListSchema } from './project-attachment-list.js';
import { skillCatalogRequestSchema, skillCatalogResponseSchema, skillCreateSchema, skillSaveSchema,
  skillSourceResponseSchema, skillWorkspaceResponseSchema, skillWriteResponseSchema } from './skill-api-contracts.js';
import { mcpArgumentsSchema, mcpToolListSchema, mcpToolNameSchema, mcpToolResultSchema, mcpResourceReadSchema,
  mcpPromptGetSchema, mcpContentCatalogSchema, mcpResourceTextSchema, mcpPromptMessagesSchema } from './mcp-api-contracts.js';
import { pluginCatalogResponseSchema, pluginInstallResponseSchema, pluginListResponseSchema, pluginConfigurationResponseSchema,
  pluginStatusResponseSchema, pluginUninstallResponseSchema, pluginSkillResponseSchema, pluginActionSchema } from './plugin-api-contracts.js';
import { pluginInstallSchema, pluginUpdateSchema, pluginPermissionGrantSchema, pluginConfigurationInputSchema, pluginToolCallSchema } from './plugins.js';
import { pluginImportPreviewSchema, pluginImportInstallSchema, pluginImportPreviewResponseSchema } from './plugin-import.js';
import { connectedAppOpenApiPaths } from './connected-app-contracts.js';
import { remoteWorkerOpenApiPaths } from './remote-worker-contracts.js';
import { windowsComputerOpenApiPaths } from './windows-computer-contracts.js';
import { terminalOpenApiPaths } from './terminal-api-contracts.js';
import { modelOpenApiPaths } from './model-api-contracts.js';
import { artifactSearchOpenApiPaths } from './artifact-library-search.js';
import { codexOpenApiPaths } from './codex-api-contracts.js';
import { systemRuntimeOpenApiPaths } from './system-runtime-contracts.js';
import { daemonRuntimeOpenApiPaths } from './daemon-runtime-contracts.js';
import { diagnosticOtlpSchema, diagnosticSettingSchema, diagnosticSnapshotSchema, diagnosticTaskSchema, diagnosticTraceIdSchema, diagnosticTraceSchema, projectExportSchema, projectMemorySchema, projectPrivacyPolicySchema, projectPrivacyUpdateSchema } from './privacy-contracts.js';
import { memoryCorrectionSchema, memorySettingsSchema, memorySettingsResponseSchema, memoryPipelineResponseSchema,
  memoryCreateSchema, memoryListResponseSchema, memoryRetrievalResponseSchema, memoryDeletedResponseSchema,
  semanticMemoryStatusResponseSchema } from './api-schemas.js';
import { MAX_BROWSER_UPLOAD_BASE64_CHARACTERS } from './browser-upload.js';
import { MAX_BROWSER_DOWNLOAD_BYTES } from './browser-download.js';
import { Value } from 'typebox/value';
import { taskPlanSchema, taskPlanUpdateSchema } from './task-plan.js';
import { agentAssignmentClaimSchema, agentAssignmentConflictReviewSchema, agentAssignmentConflictSchema, agentAssignmentCreateSchema, agentAssignmentIdempotencyKeySchema, agentAssignmentRoleSchema,
  MAX_AGENT_ASSIGNMENT_ATTEMPTS } from './agent-assignments.js';
import { agentSupervisorRunIdempotencyKeySchema, agentSupervisorRunSchema } from './agent-supervisor.js';
import { agentSupervisorRecoveryPacketIdSchema, agentSupervisorRecoveryPrepareSchema, agentSupervisorRecoveryPreparedSchema,
  agentSupervisorRecoveryPreviewSchema } from './agent-supervisor-recovery.js';
import { agentSupervisorSynthesisPacketIdSchema, agentSupervisorSynthesisPrepareSchema,
  agentSupervisorSynthesisRecordSchema, agentSupervisorSynthesisViewSchema } from './agent-supervisor-synthesis.js';

const nonblank = (maxLength: number) => Type.String({ minLength: 1, maxLength, pattern: '\\S' });
export const MAX_TASK_OBJECTIVE_LENGTH = 10_000;
export const MAX_HUMAN_REVIEWED_REPORT_LENGTH = 20_100;
export const MAX_AGENT_QUESTION_LENGTH = 2_000;
export const MAX_AGENT_ANSWER_LENGTH = 4_000;
const agentQuestionText = Type.String({ minLength: 1, maxLength: MAX_AGENT_QUESTION_LENGTH,
  pattern: '^[^\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F-\\x9F]*\\S[^\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F-\\x9F]*$' });
const agentAnswerText = Type.String({ minLength: 1, maxLength: MAX_AGENT_ANSWER_LENGTH,
  pattern: '^[^\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F-\\x9F]*\\S[^\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F-\\x9F]*$' });
export const taskAskUserSchema = Type.Object({ question: agentQuestionText }, { additionalProperties: false });
export const taskQuestionAnswerSchema = Type.Object({ answer: agentAnswerText, revision: Type.Integer({ minimum: 1, maximum: 2_147_483_647 }) },
  { additionalProperties: false });
export const taskQuestionDismissSchema = Type.Object({ revision: Type.Integer({ minimum: 1, maximum: 2_147_483_647 }) },
  { additionalProperties: false });
export const createTaskSchema = Type.Object({ objective: nonblank(MAX_TASK_OBJECTIVE_LENGTH) });
export const taskFollowUpSchema = Type.Object({ instruction: Type.String({ minLength: 1, maxLength: 4000, pattern: '\\S' }) }, { additionalProperties: false });
export const taskIdempotencyKeySchema = nonblank(128);
export const createProjectSchema = Type.Object({ name: nonblank(200) });
export const MAX_PROJECT_INSTRUCTIONS_CHARACTERS = 8_000;
export function countUnicodeCodePoints(value: string): number {
  let count = 0;
  for (const _codePoint of value) count += 1;
  return count;
}
const projectInstructionsText = Type.String({ maxLength: MAX_PROJECT_INSTRUCTIONS_CHARACTERS,
  pattern: '^[^\\x00\\x01-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F-\\x9F]*$' });
const projectInstructionsRevision = Type.Integer({ minimum: 0, maximum: 2_147_483_647 });
export const updateProjectInstructionsSchema = Type.Object({
  instructions: projectInstructionsText,
  revision: projectInstructionsRevision
}, { additionalProperties: false });
export const projectInstructionsResponseSchema = Type.Object({
  instructions: projectInstructionsText,
  revision: Type.Integer({ minimum: 0, maximum: 2_147_483_647 }),
  updatedAt: Type.Union([Type.String({ format: 'date-time' }), Type.Null()])
}, { additionalProperties: false });
const projectInstructionsRevisionConflictSchema = Type.Union([
  Type.Object({ error: Type.Literal('REVISION_CONFLICT') }, { additionalProperties: false }),
  Type.Object({ error: Type.Literal('PROJECT_INSTRUCTIONS_REVISION_EXHAUSTED') }, { additionalProperties: false })
]);
export const MAX_SANDBOX_HTML_APP_CHARACTERS = 20_000;
export const createSandboxHtmlAppSchema = Type.Object({ html: Type.String({ minLength: 1, maxLength: MAX_SANDBOX_HTML_APP_CHARACTERS }) }, { additionalProperties: false });
export const sandboxHtmlAppCreatedSchema = Type.Object({ url: Type.String({ minLength: 1, maxLength: 128 }), expiresAt: Type.String({ format: 'date-time' }) }, { additionalProperties: false });
export const personalAgentPrivacySchema = Type.Union([Type.Literal('local-only'), Type.Literal('cloud-assisted')]);
export const personalAgentStateSchema = Type.Union([Type.Literal('active'), Type.Literal('paused'), Type.Literal('archived')]);
export const personalAgentScheduleStateSchema = Type.Union([
  Type.Literal('scheduled'), Type.Literal('promoted'), Type.Literal('skipped'), Type.Literal('disabled')
]);
export const personalAgentScheduleMisfirePolicySchema = Type.Union([Type.Literal('run_once'), Type.Literal('skip')]);
export const personalAgentScheduleDisambiguationSchema = Type.Union([Type.Literal('earlier'), Type.Literal('later')]);
export const personalAgentScheduleRecurrenceSchema = Type.Union([
  Type.Object({ frequency: Type.Literal('daily') }, { additionalProperties: false }),
  Type.Object({ frequency: Type.Literal('weekly'), weekdays: Type.Array(Type.Integer({ minimum: 1, maximum: 7 }),
    { minItems: 1, maxItems: 7, uniqueItems: true }) }, { additionalProperties: false })
]);
export type PersonalAgentScheduleRecurrence = Static<typeof personalAgentScheduleRecurrenceSchema>;
export const personalAgentEventTriggerTypeSchema = Type.Union([Type.Literal('task.failed'), Type.Literal('task.blocked')]);
const quietHoursInputSchema = Type.Union([Type.Null(), Type.Object({
  start: Type.String({ minLength: 5, maxLength: 5, pattern: '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$' }),
  end: Type.String({ minLength: 5, maxLength: 5, pattern: '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$' }),
  timeZone: Type.String({ minLength: 1, maxLength: 128, pattern: '\\S' })
}, { additionalProperties: false })]);
export const createPersonalAgentEventTriggerSchema = Type.Object({
  eventType: personalAgentEventTriggerTypeSchema,
  objective: Type.String({ minLength: 1, maxLength: 8_000, pattern: '\\S' }),
  backgroundAllowed: Type.Boolean(),
  notificationsEnabled: Type.Boolean(),
  quietHours: quietHoursInputSchema
}, { additionalProperties: false });
export type CreatePersonalAgentEventTriggerInput = Static<typeof createPersonalAgentEventTriggerSchema>;
export const personalAgentTriggerNotificationsSchema = Type.Object({ notificationsEnabled: Type.Boolean(), quietHours: quietHoursInputSchema }, { additionalProperties: false });
export type PersonalAgentTriggerNotifications = Static<typeof personalAgentTriggerNotificationsSchema>;
export const createPersonalAgentScheduleSchema = Type.Object({
  objective: nonblank(MAX_TASK_OBJECTIVE_LENGTH),
  localDateTime: Type.String({ minLength: 16, maxLength: 16, pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$' }),
  timeZone: Type.String({ minLength: 1, maxLength: 128, pattern: '\\S' }),
  disambiguation: Type.Optional(personalAgentScheduleDisambiguationSchema),
  recurrence: Type.Optional(personalAgentScheduleRecurrenceSchema),
  misfirePolicy: personalAgentScheduleMisfirePolicySchema,
  backgroundAllowed: Type.Boolean()
}, { additionalProperties: false });
export type CreatePersonalAgentScheduleInput = Static<typeof createPersonalAgentScheduleSchema>;
const personalAgentName = nonblank(100);
const personalAgentGoal = nonblank(10_000);
const personalAgentPersonality = Type.String({ maxLength: 4_000, pattern: '^[^\\x00]*$' });
const personalAgentInstructions = Type.String({ maxLength: 8_000, pattern: '^[^\\x00]*$' });
export const createPersonalAgentSchema = Type.Object({
  name: personalAgentName,
  goal: personalAgentGoal,
  personality: Type.Optional(personalAgentPersonality),
  instructions: Type.Optional(personalAgentInstructions),
  privacy: Type.Optional(personalAgentPrivacySchema)
}, { additionalProperties: false });
export const personalAgentTaskContextSchema = Type.Object({
  name: personalAgentName, goal: personalAgentGoal, personality: personalAgentPersonality,
  instructions: personalAgentInstructions, privacy: personalAgentPrivacySchema
}, { additionalProperties: false });
export const updatePersonalAgentSchema = Type.Object({
  name: Type.Optional(personalAgentName),
  goal: Type.Optional(personalAgentGoal),
  personality: Type.Optional(personalAgentPersonality),
  instructions: Type.Optional(personalAgentInstructions),
  privacy: Type.Optional(personalAgentPrivacySchema),
  state: Type.Optional(personalAgentStateSchema)
}, { additionalProperties: false, minProperties: 1 });
export type CreatePersonalAgentInput = Static<typeof createPersonalAgentSchema>;
export type UpdatePersonalAgentInput = Static<typeof updatePersonalAgentSchema>;
export const conversationModeSchema = Type.Union([
  Type.Literal('chat'), Type.Literal('engineering'), Type.Literal('research'),
  Type.Literal('computer'), Type.Literal('personal-agent')
]);
export const createConversationSchema = Type.Object({
  title: nonblank(200), parentId: Type.Optional(Type.Union([Type.String(), Type.Null()])), temporary: Type.Optional(Type.Boolean()),
  mode: Type.Optional(conversationModeSchema)
});
export const updateConversationModeSchema = Type.Object({ mode: conversationModeSchema }, { additionalProperties: false });
export const renameConversationSchema = Type.Object({
  title: Type.String({ minLength: 1, maxLength: 200, pattern: '^\\S(?:[\\s\\S]{0,198}\\S)?$' })
}, { additionalProperties: false });
export const permanentConversationPurgeSchema = Type.Object({ confirmId: nonblank(128),
  linkedTask: Type.Optional(Type.Object({ id: nonblank(128), revision: Type.Integer({ minimum: 0, maximum: 2147483647 }) }, { additionalProperties: false }))
}, { additionalProperties: false });
export const conversationPurgeReviewSchema = Type.Object({ conversationId: nonblank(128),
  task: Type.Union([Type.Null(), Type.Object({ id: nonblank(128), objective: Type.String({ maxLength: MAX_TASK_OBJECTIVE_LENGTH }),
    revision: Type.Integer({ minimum: 0 }), state: Type.String(), evidence: Type.Union([Type.String({ maxLength: 10000 }), Type.Null()]) }, { additionalProperties: false })]),
  eligible: Type.Boolean(), reason: Type.Union([Type.Null(), ...['multiple-tasks', 'cancel-first', 'dependent-records', 'unexpected-history'].map(reason => Type.Literal(reason))])
}, { additionalProperties: false });
const messageRole = Type.Union([Type.Literal('user'), Type.Literal('assistant'), Type.Literal('system')]);
const messageCitationSchema = Type.Object({
  sourceId: Type.String({ pattern: '^[1-9][0-9]{0,15}$', maxLength: 16 }),
  sha256: Type.String({ pattern: '^[a-f0-9]{64}$', maxLength: 64 }),
  startLine: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
  endLine: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })
}, { additionalProperties: false });
const citationReceiptSchema = Type.String({
  minLength: 36, maxLength: 36,
  pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
});
const attachmentIdSchema = Type.String({
  minLength: 36, maxLength: 36,
  pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
});
export const createConversationAttachmentSchema = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 255 }),
  contentBase64: Type.String({ minLength: 4, maxLength: 2_666_668,
    pattern: '^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$' })
}, { additionalProperties: false });
export const createMessageSchema = Type.Object({
  role: messageRole,
  content: nonblank(100_000),
  citationReceipt: Type.Optional(citationReceiptSchema),
  attachmentIds: Type.Optional(Type.Array(attachmentIdSchema, { minItems: 1, maxItems: 10, uniqueItems: true }))
}, { additionalProperties: false });
export const editUserMessageSchema = Type.Object({ content: nonblank(100_000) }, { additionalProperties: false });
export const setMessageFeedbackSchema = Type.Object({
  rating: Type.Union([Type.Literal('positive'), Type.Literal('negative')])
}, { additionalProperties: false });
export const eventCursorSchema = projectEventCursorSchema;
export const knowledgeQuerySchema = Type.String({ maxLength: 200, pattern: '^[^\\x00]*$' });
const disposition = Type.Union([Type.Literal('observed'), Type.Literal('not-observed'), Type.Literal('inconclusive')]);
export const effectReviewSchema = Type.Object({ disposition }, { additionalProperties: false });
const taskState = Type.Union([
  Type.Literal('queued'), Type.Literal('paused'), Type.Literal('running'), Type.Literal('waiting'), Type.Literal('verifying'),
  Type.Literal('completed'), Type.Literal('failed'), Type.Literal('blocked'), Type.Literal('cancelled'), Type.Literal('recovering')
]);
export const taskReviewModeSchema = Type.Union([
  Type.Literal('workspace-evidence'), Type.Literal('personal-agent-report'),
  Type.Literal('specialist-assignment'), Type.Literal('managed-review')
]);
export const workspaceReadClaimSchema = Type.Object({
  kind: Type.Literal('workspace.readText'),
  path: Type.String({ minLength: 1, maxLength: 1000, pattern: '^[^\\x00-\\x1f\\x7f]+$' }),
  sha256: Type.String({ pattern: '^[a-fA-F0-9]{64}$' })
}, { additionalProperties: false });
export const workspaceReadClaimsSchema = Type.Array(workspaceReadClaimSchema, { maxItems: 20 });
export type WorkspaceReadClaim = Static<typeof workspaceReadClaimSchema>;
export const transitionTaskSchema = Type.Object({
  state: taskState, revision: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
  evidence: Type.Optional(nonblank(10_000))
});
export const workspaceReviewAcknowledgmentSchema = Type.Object({
  reviewFingerprint: Type.String({ pattern: '^[a-f0-9]{64}$' }),
  acknowledgments: Type.Array(Type.Object({
    path: Type.String({ minLength: 1, maxLength: 1000, pattern: '^[^\\x00-\\x1f\\x7f]+$' }),
    line: Type.Integer({ minimum: 1, maximum: 1_000_000 }),
    rule: Type.String({ minLength: 1, maxLength: 80, pattern: '^[a-z0-9-]+$' }),
    rationale: Type.String({ minLength: 20, maxLength: 1000, pattern: '\\S' })
  }, { additionalProperties: false }), { maxItems: 100 })
}, { additionalProperties: false });
export type WorkspaceReviewAcknowledgment = Static<typeof workspaceReviewAcknowledgmentSchema>;
export const verifyTaskSchema = Type.Object({
  evidence: nonblank(10_000),
  assignmentDecision: Type.Optional(Type.Union([Type.Literal('accept'), Type.Literal('reject')])),
  manualReviewDecision: Type.Optional(Type.Union([Type.Literal('accept'), Type.Literal('reject')])),
  workspaceEvidenceIds: Type.Optional(Type.Array(Type.String({ minLength: 36, maxLength: 36, pattern: '^[a-f0-9-]{36}$' }), { minItems: 2, maxItems: 3, uniqueItems: true })),
  workspaceReview: Type.Optional(workspaceReviewAcknowledgmentSchema),
  claims: Type.Optional(workspaceReadClaimsSchema)
}, { additionalProperties: false });
export const runTaskFields = {
  privacy: Type.Union([Type.Literal('local-only'), Type.Literal('cloud-assisted')]),
  model: nonblank(200), providerId: nonblank(100), approvalId: nonblank(100),
  engine: Type.Union([Type.Literal('native'), Type.Literal('codex-app-server')]),
  workspaceRoot: Type.String(), useProjectRepository: Type.Literal(true), taskId: nonblank(128), recoveryPacketId: agentSupervisorRecoveryPacketIdSchema,
  synthesisPacketId: agentSupervisorSynthesisPacketIdSchema,
  browserUrl: Type.String({ minLength: 1, maxLength: 2048 }),
  browserScreenshotConsent: Type.Boolean(),
  securityReviewAuthorized: Type.Boolean(),
  isolatedTestsAuthorized: Type.Boolean(),
  reviewedVoiceRun: Type.Boolean(),
  browserUpload: Type.Object({
    formId: Type.String({ minLength: 1, maxLength: 64, pattern: '^[A-Za-z][A-Za-z0-9_-]{0,63}$' }),
    inputId: Type.String({ minLength: 1, maxLength: 64, pattern: '^[A-Za-z][A-Za-z0-9_-]{0,63}$' }),
    fieldName: Type.String({ minLength: 1, maxLength: 64, pattern: '^[A-Za-z][A-Za-z0-9_.:-]{0,63}$' }),
    submitButtonId: Type.String({ minLength: 1, maxLength: 64, pattern: '^[A-Za-z][A-Za-z0-9_-]{0,63}$' }),
    destinationUrl: Type.String({ minLength: 1, maxLength: 2048 }),
    fileName: Type.String({ minLength: 1, maxLength: 128 }),
    mediaType: Type.Union([Type.Literal('text/plain'), Type.Literal('text/csv'), Type.Literal('application/json'), Type.Literal('application/pdf')]),
    contentBase64: Type.String({ minLength: 4, maxLength: MAX_BROWSER_UPLOAD_BASE64_CHARACTERS,
      pattern: '^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$' })
  }, { additionalProperties: false }),
  browserAction: Type.Union([
    Type.Object({
      kind: Type.Literal('submit-form'),
      formId: Type.String({ minLength: 1, maxLength: 64, pattern: '^[A-Za-z][A-Za-z0-9_-]{0,63}$' }),
      fieldName: Type.String({ minLength: 1, maxLength: 64, pattern: '^[A-Za-z][A-Za-z0-9_.:-]{0,63}$' }),
      value: Type.String({ maxLength: 2000 }),
      submitButtonId: Type.String({ minLength: 1, maxLength: 64, pattern: '^[A-Za-z][A-Za-z0-9_-]{0,63}$' }),
      destinationUrl: Type.String({ minLength: 1, maxLength: 2048 })
    }, { additionalProperties: false }),
    Type.Object({
      kind: Type.Literal('navigate-link'),
      anchorId: Type.String({ minLength: 1, maxLength: 64, pattern: '^[A-Za-z][A-Za-z0-9_-]{0,63}$' }),
      destinationUrl: Type.String({ minLength: 1, maxLength: 2048 })
    }, { additionalProperties: false }),
    Type.Object({
      kind: Type.Literal('download-link'),
      anchorId: Type.String({ minLength: 1, maxLength: 64, pattern: '^[A-Za-z][A-Za-z0-9_-]{0,63}$' }),
      destinationUrl: Type.String({ minLength: 1, maxLength: 2048 }),
      fileName: Type.String({ minLength: 5, maxLength: 128, pattern: '^[A-Za-z0-9][A-Za-z0-9 _().-]{0,119}\\.(?:txt|csv|json|pdf)$' }),
      mediaType: Type.Union([Type.Literal('text/plain'), Type.Literal('text/csv'), Type.Literal('application/json'), Type.Literal('application/pdf')]),
      maxBytes: Type.Integer({ minimum: 1, maximum: MAX_BROWSER_DOWNLOAD_BYTES })
    }, { additionalProperties: false })
  ]),
  pluginSkill: Type.Object({ pluginId: nonblank(96), skillId: nonblank(64) })
};
const runTaskSchema = Type.Partial(Type.Object(runTaskFields));

export function isTaskTransition(value: unknown): value is Static<typeof transitionTaskSchema> {
  return Value.Check(transitionTaskSchema, value);
}

export function isTaskVerification(value: unknown): value is Static<typeof verifyTaskSchema> {
  return Value.Check(verifyTaskSchema, value);
}

export function isCreateTask(value: unknown): value is Static<typeof createTaskSchema> {
  return Value.Check(createTaskSchema, value);
}

export function isEffectReview(value: unknown): value is Static<typeof effectReviewSchema> {
  return Value.Check(effectReviewSchema, value);
}

export const parseEventCursor = parseProjectEventCursor;

const text = Type.String();
const nullableText = Type.Union([text, Type.Null()]);
const project = Type.Object({ id: text, name: text, createdAt: text });
const conversation = Type.Object({
  id: text, projectId: text, title: text, parentId: nullableText, createdAt: text, archivedAt: nullableText,
  deletedAt: nullableText, isTemporary: Type.Boolean(), expiresAt: nullableText, mode: conversationModeSchema
});
const conversationView = Type.Union([Type.Literal('active'), Type.Literal('archived'), Type.Literal('trash'), Type.Literal('temporary')]);
const messageFeedback = Type.Object({
  rating: Type.Union([Type.Literal('positive'), Type.Literal('negative')]), updatedAt: text
}, { additionalProperties: false });
const message = Type.Object({
  id: text, conversationId: text, role: messageRole, content: text, createdAt: text,
  citations: Type.Array(messageCitationSchema, { maxItems: 20 }),
  attachments: Type.Optional(Type.Array(Type.Object({
    id: attachmentIdSchema, name: text, format: text, byteLength: Type.Integer({ minimum: 0 }),
    sha256: Type.String({ pattern: '^[a-f0-9]{64}$' }), createdAt: text
  }, { additionalProperties: false }), { maxItems: 10 })),
  feedback: Type.Optional(messageFeedback)
}, { additionalProperties: false });
const messageFeedbackResult = Type.Object({ feedback: Type.Union([messageFeedback, Type.Null()]) }, { additionalProperties: false });
const documentReference = Type.Union([
  Type.Object({ kind: Type.Literal('line'), line: Type.Integer({ minimum: 1 }) }, { additionalProperties: false }),
  Type.Object({ kind: Type.Literal('section'), title: text, line: Type.Integer({ minimum: 1 }) }, { additionalProperties: false }),
  Type.Object({ kind: Type.Literal('json-pointer'), pointer: text }, { additionalProperties: false }),
  Type.Object({ kind: Type.Literal('cell'), row: Type.Integer({ minimum: 1 }), column: Type.Integer({ minimum: 1 }), address: text,
    header: Type.Optional(text), sheet: Type.Optional(text), table: Type.Optional(Type.Integer({ minimum: 1 })) }, { additionalProperties: false }),
  Type.Object({ kind: Type.Literal('page'), page: Type.Integer({ minimum: 1 }) }, { additionalProperties: false }),
  Type.Object({ kind: Type.Literal('image'), image: Type.Integer({ minimum: 1 }) }, { additionalProperties: false }),
  Type.Object({ kind: Type.Literal('paragraph'), paragraph: Type.Integer({ minimum: 1 }) }, { additionalProperties: false }),
  Type.Object({ kind: Type.Literal('slide'), slide: Type.Integer({ minimum: 1 }) }, { additionalProperties: false }),
  Type.Object({ kind: Type.Literal('xml-path'), path: text }, { additionalProperties: false })
]);
const attachmentChunk = Type.Object({ index: Type.Integer({ minimum: 0 }), text, references: Type.Array(documentReference, { maxItems: 10_000 }) }, { additionalProperties: false });
const attachmentRecord = Type.Object({
  id: attachmentIdSchema, projectId: text, conversationId: text, name: text,
  format: Type.String({ enum: ['text', 'markdown', 'code', 'html', 'json', 'xml', 'csv', 'tsv', 'pdf', 'docx', 'xlsx', 'pptx', 'image'] }),
  byteLength: Type.Integer({ minimum: 1, maximum: 2_000_000 }), sha256: Type.String({ pattern: '^[a-f0-9]{64}$' }),
  createdAt: text, chunks: Type.Array(attachmentChunk, { maxItems: 512 })
}, { additionalProperties: false });
const editedMessage = Type.Object({ conversation, message }, { additionalProperties: false });
export const taskResponseSchema = Type.Object({
  id: text, projectId: text, objective: text,
  state: taskState,
  revision: Type.Integer({ minimum: 0 }), evidence: nullableText, createdAt: text, updatedAt: text,
  reviewMode: Type.Optional(taskReviewModeSchema),
  requiresInheritedWorkspace: Type.Optional(Type.Literal(true)),
  workspaceClaims: Type.Optional(workspaceReadClaimsSchema),
  personalAgentContextSnapshot: Type.Optional(personalAgentTaskContextSchema),
  conversationId: Type.Optional(text), sourceMessageId: Type.Optional(text),
  browserDownload: Type.Optional(Type.Object({
    id: Type.String({ pattern: '^[A-Za-z0-9_-]{43}$', minLength: 43, maxLength: 43 }),
    fileName: Type.String({ minLength: 5, maxLength: 128, pattern: '^[A-Za-z0-9][A-Za-z0-9 _().-]{0,119}\\.(?:txt|csv|json|pdf)$' }),
    mediaType: Type.Union([Type.Literal('text/plain'), Type.Literal('text/csv'), Type.Literal('application/json'), Type.Literal('application/pdf')]),
    byteLength: Type.Integer({ minimum: 1, maximum: 512 * 1024 }), expiresAt: text
  }, { additionalProperties: false }))
}, { additionalProperties: false });
const task = taskResponseSchema;
const personalAgent = Type.Object({
  id: text, projectId: text, name: personalAgentName, goal: personalAgentGoal,
  personality: personalAgentPersonality, instructions: personalAgentInstructions,
  privacy: personalAgentPrivacySchema, state: personalAgentStateSchema, createdAt: text, updatedAt: text
}, { additionalProperties: false });
const setPersonalAgentTaskBackgroundSchema = Type.Object({ allowed: Type.Boolean() }, { additionalProperties: false });
const personalAgentSchedule = Type.Object({
  id: text, projectId: text, agentId: text, objective: text, localDateTime: text, timeZone: text,
  disambiguation: Type.Union([personalAgentScheduleDisambiguationSchema, Type.Null()]),
  dueAt: text, misfirePolicy: personalAgentScheduleMisfirePolicySchema,
  backgroundAllowed: Type.Boolean(), state: personalAgentScheduleStateSchema, taskId: nullableText,
  createdAt: text, updatedAt: text, promotedAt: nullableText,
  recurrence: Type.Union([personalAgentScheduleRecurrenceSchema, Type.Null()]),
  occurrenceIndex: Type.Integer({ minimum: 0 }), occurrenceCount: Type.Integer({ minimum: 0 }),
  lastTaskId: nullableText,
  terminalReason: Type.Union([Type.Literal('date-range-exhausted'), Type.Null()])
}, { additionalProperties: false });
const personalAgentScheduleList = Type.Object({
  schedules: Type.Array(personalAgentSchedule, { maxItems: 200 }), truncated: Type.Boolean()
}, { additionalProperties: false });
export const personalAgentScheduleOccurrenceList = Type.Object({
  occurrences: Type.Array(Type.Object({ id: text, localDateTime: text, dueAt: nullableText,
    state: Type.Union([Type.Literal('promoted'), Type.Literal('skipped')]), taskId: nullableText,
    coalescedCount: Type.Integer({ minimum: 0 }), coalescedThroughLocalDateTime: nullableText, createdAt: text
  }, { additionalProperties: false }), { maxItems: 25 }), nextBefore: nullableText
}, { additionalProperties: false });
export const personalAgentTriggerFireList = Type.Object({
  fires: Type.Array(Type.Object({ id: text, sourceSequence: Type.Integer({ minimum: 1 }),
    sourceEventType: Type.Union([Type.Literal('task.failed'), Type.Literal('task.blocked')]), sourceTaskId: text, taskId: text,
    notificationState: Type.Union(['disabled', 'pending', 'delivered', 'suppressed'].map(value => Type.Literal(value))),
    notificationDueAt: nullableText, createdAt: text
  }, { additionalProperties: false }), { maxItems: 25 }), nextBefore: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()])
}, { additionalProperties: false });
const personalAgentEventTrigger = Type.Object({
  id: text, projectId: text, agentId: text,
  eventType: personalAgentEventTriggerTypeSchema, objective: text, backgroundAllowed: Type.Boolean(),
  notificationsEnabled: Type.Boolean(), quietHours: quietHoursInputSchema,
  state: Type.Union([Type.Literal('enabled'), Type.Literal('disabled')]),
  lastSequence: Type.Integer({ minimum: 0 }), createdAt: text, updatedAt: text
}, { additionalProperties: false });
const personalAgentEventTriggerList = Type.Object({
  triggers: Type.Array(personalAgentEventTrigger, { maxItems: 200 }), truncated: Type.Boolean()
}, { additionalProperties: false });
const personalAgentTaskActivityItem = Type.Object({ taskId: text, agentName: personalAgentName, state: taskState, updatedAt: text }, { additionalProperties: false });
const personalAgentTaskActivityResponse = Type.Object({ items: Type.Array(personalAgentTaskActivityItem, { maxItems: 100 }), truncated: Type.Boolean() }, { additionalProperties: false });
const inboxTaskReview = Type.Object({ id: text, kind: Type.Literal('task-review'), taskId: text,
  title: Type.String({ maxLength: 300 }), state: Type.Literal('verifying'), reviewMode: taskReviewModeSchema,
  createdAt: text, updatedAt: text }, { additionalProperties: false });
const outboxDeliveryState = Type.Union([Type.Literal('pending'), Type.Literal('dispatching'), Type.Literal('delivered'), Type.Literal('uncertain'), Type.Null()]);
const inboxToolEffectReview = Type.Object({ id: text, kind: Type.Literal('tool-effect-review'), taskId: text,
  title: Type.String({ maxLength: 300 }), effectId: text, toolId: text, state: Type.Literal('uncertain'),
  disposition: Type.Union([Type.Literal('inconclusive'), Type.Null()]), deliveryState: outboxDeliveryState,
  deliveryAttempts: Type.Integer({ minimum: 0, maximum: 1_000_000 }), createdAt: text, updatedAt: text }, { additionalProperties: false });
const inboxPatchReview = Type.Object({ id: text, kind: Type.Literal('patch-review'), taskId: text,
  title: Type.String({ maxLength: 300 }), proposalId: text, path: text,
  originalSha256: Type.String({ pattern: '^[a-f0-9]{64}$' }), updatedSha256: Type.String({ pattern: '^[a-f0-9]{64}$' }),
  createdAt: text, expiresAt: text, state: Type.Union([Type.Literal('pending'), Type.Literal('approved'), Type.Literal('applying'), Type.Literal('rolling-back')]), grantExpiresAt: Type.Union([text, Type.Null()]) }, { additionalProperties: false });
const inboxVerifiedReport = Type.Object({ id: text, kind: Type.Literal('verified-report'), taskId: text,
  title: Type.String({ maxLength: 300 }), state: Type.Literal('completed'),
  evidence: Type.String({ minLength: 10, maxLength: MAX_HUMAN_REVIEWED_REPORT_LENGTH, pattern: '^verified:' }), createdAt: text, updatedAt: text }, { additionalProperties: false });
const inboxPersonalAgentNotification = Type.Object({ id: text, eventId: text, kind: Type.Literal('personal-agent-notification'),
  triggerId: text, agentId: text, agentName: personalAgentName,
  eventType: Type.Union([Type.Literal('task.failed'), Type.Literal('task.blocked')]), sourceTaskId: text,
  title: Type.String({ maxLength: 300 }), taskId: text, createdAt: text,
  localReceiptState: Type.Union([Type.Literal('available'), Type.Literal('pending'), Type.Literal('delivered'), Type.Literal('conflict'),
    Type.Literal('cleaned'), Type.Literal('cleanup-pending'), Type.Literal('cleanup-conflict')]) }, { additionalProperties: false });
export const agentQuestionResponseSchema = Type.Object({ id: text, kind: Type.Literal('agent-question'), taskId: text,
  title: Type.String({ maxLength: 300 }), question: Type.String({ minLength: 1, maxLength: MAX_AGENT_QUESTION_LENGTH }),
  state: Type.Union([Type.Literal('open'), Type.Literal('answered'), Type.Literal('dismissed')]),
  revision: Type.Integer({ minimum: 1, maximum: 2_147_483_647 }), createdAt: text, updatedAt: text,
  answer: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_AGENT_ANSWER_LENGTH })), answeredAt: Type.Optional(text)
}, { additionalProperties: false });
const projectInboxResponse = Type.Object({ items: Type.Array(Type.Union([inboxTaskReview, inboxToolEffectReview, inboxPatchReview,
  inboxVerifiedReport, inboxPersonalAgentNotification, agentQuestionResponseSchema]), { maxItems: 100 }),
  truncated: Type.Boolean() }, { additionalProperties: false });
const effect = Type.Object({
  id: text, toolId: text, state: Type.String({ enum: ['pending', 'uncertain'] }),
  createdAt: text, updatedAt: text, disposition: Type.Union([disposition, Type.Null()]),
  deliveryState: outboxDeliveryState, deliveryAttempts: Type.Integer({ minimum: 0, maximum: 1_000_000 })
}, { additionalProperties: false });
const taskPlanResponse = Type.Object({ plan: Type.Union([Type.Null(), Type.Object({
  revision: Type.Integer({ minimum: 1 }), steps: taskPlanSchema.properties.steps, createdAt: text
})]), readiness: Type.Union([Type.Null(), Type.Record(Type.String(), Type.String({ enum: ['queued', 'ready', 'waiting', 'blocked', 'running', 'completed', 'failed', 'cancelled'] }))]),
  milestones: Type.Optional(Type.Array(Type.Object({
    stepId: Type.String(), state: Type.Union(['queued', 'ready', 'waiting', 'blocked', 'running', 'completed', 'failed', 'cancelled'].map(state => Type.Literal(state))),
    evidence: Type.Union([Type.Null(), Type.Object({ reportSha256: Type.String({ pattern: '^[a-f0-9]{64}$' }),
      checkedFileClaims: Type.Integer({ minimum: 0, maximum: 20 }) }, { additionalProperties: false })]),
    reusedFromRevision: Type.Optional(Type.Integer({ minimum: 1 }))
  }, { additionalProperties: false }), { maxItems: 32 })) });
const agentAssignmentBudget = Type.Object({ maxModelCalls: Type.Integer({ minimum: 1, maximum: 12 }),
  maxToolCalls: Type.Integer({ minimum: 1, maximum: 64 }), timeoutMs: Type.Integer({ minimum: 1000, maximum: 300_000 }) }, { additionalProperties: false });
const agentAssignmentResult = Type.Object({ id: text, attempt: Type.Integer({ minimum: 1, maximum: MAX_AGENT_ASSIGNMENT_ATTEMPTS }),
  evidence: Type.String({ minLength: 1, maxLength: 4000 }),
  claimState: Type.Literal('reported'),
  claims: Type.Array(agentAssignmentClaimSchema, { maxItems: 8 }), reportedAt: text, updatedAt: text }, { additionalProperties: false });
const agentAssignment = Type.Object({ id: text, projectId: text, parentTaskId: text, childTaskId: text,
  specialist: agentAssignmentRoleSchema, objective: text, acceptance: text, budget: agentAssignmentBudget,
  createdAt: text, childTask: task, workspaceBound: Type.Boolean(),
  workspaceClaims: Type.Array(Type.Object({ kind: Type.Literal('workspace.readText'), path: text, sha256: Type.String({ pattern: '^[a-f0-9]{64}$' }) }, { additionalProperties: false }), { maxItems: 20 }),
  results: Type.Array(agentAssignmentResult, { maxItems: MAX_AGENT_ASSIGNMENT_ATTEMPTS }),
  attemptsRemaining: Type.Integer({ minimum: 0, maximum: MAX_AGENT_ASSIGNMENT_ATTEMPTS }) }, { additionalProperties: false });
const agentAssignmentList = Type.Object({ assignments: Type.Array(agentAssignment, { maxItems: 8 }),
  conflicts: Type.Array(agentAssignmentConflictSchema, { maxItems: 64 }), canCreate: Type.Boolean(),
  remaining: Type.Integer({ minimum: 0, maximum: 8 }) }, { additionalProperties: false });
const agentAssignmentCreateResponse = Type.Object({ assignment: agentAssignment, created: Type.Boolean() }, { additionalProperties: false });
const agentAssignmentRetryResponse = Type.Object({ assignment: agentAssignment }, { additionalProperties: false });
const agentAssignmentConflictReviewResponse = Type.Object({ conflict: agentAssignmentConflictSchema }, { additionalProperties: false });
const knowledgeSyncRequest = Type.Object({
  workspaceRoot: Type.String({ minLength: 1, maxLength: 4096, pattern: '^[^\\x00]+$' })
}, { additionalProperties: false });
const knowledgeIndex = Type.Object({ rootPath: nullableText, documentCount: Type.Integer({ minimum: 0 }), indexedAt: nullableText }, { additionalProperties: false });
const knowledgeSyncResult = Type.Object({
  rootPath: text, documentCount: Type.Integer({ minimum: 0 }), indexedAt: nullableText,
  indexed: Type.Integer({ minimum: 0 }), updated: Type.Integer({ minimum: 0 }),
  unchanged: Type.Integer({ minimum: 0 }), deleted: Type.Integer({ minimum: 0 })
}, { additionalProperties: false });
const knowledgeSearchResult = Type.Object({
  sourceId: Type.String({ pattern: '^[1-9][0-9]{0,15}$' }), path: text,
  sha256: Type.String({ pattern: '^[a-f0-9]{64}$' }), excerpt: text,
  bytes: Type.Integer({ minimum: 0 }), modifiedAt: text, indexedAt: text,
  startLine: Type.Integer({ minimum: 1 }), endLine: Type.Integer({ minimum: 1 })
}, { additionalProperties: false });
const knowledgeSource = Type.Object({
  sourceId: Type.String({ pattern: '^[1-9][0-9]{0,15}$' }), path: text,
  sha256: Type.String({ pattern: '^[a-f0-9]{64}$' }), bytes: Type.Integer({ minimum: 1, maximum: 256_000 }),
  modifiedAt: text, indexedAt: text, lineCount: Type.Integer({ minimum: 1 }),
  startLine: Type.Integer({ minimum: 1 }), endLine: Type.Integer({ minimum: 1 }), content: text
}, { additionalProperties: false });
const knowledgeSourceMetadata = Type.Object({
  sourceId: Type.String({ pattern: '^[1-9][0-9]{0,15}$' }),
  path: Type.String({ minLength: 1, maxLength: 1000,
    pattern: '^(?!/)(?![A-Za-z]:)(?!.*(?:^|/)\\.\\.?(/|$))(?!.*\\\\)[^\\x00-\\x1f\\x7f]+$' }),
  sha256: Type.String({ pattern: '^[a-f0-9]{64}$' }),
  bytes: Type.Integer({ minimum: 0, maximum: 256_000 }), modifiedAt: text, indexedAt: text
}, { additionalProperties: false });
const knowledgeSourceList = Type.Object({
  projectId: text, sources: Type.Array(knowledgeSourceMetadata, { maxItems: 100 }), truncated: Type.Boolean()
}, { additionalProperties: false });
const semanticState = Type.Union(['missing', 'ready', 'stale'].map(value => Type.Literal(value)));
const semanticKnowledgeStatus = Type.Object({ state: semanticState, configured: Type.Boolean(), configurationError: Type.Optional(Type.Boolean()),
  model: Type.Optional(text), dimensions: Type.Optional(Type.Integer({ minimum: 1 })), chunks: Type.Optional(Type.Integer({ minimum: 0 })),
  indexedAt: Type.Optional(text) }, { additionalProperties: false });
export const workspacePatchProposalInputSchema = Type.Union([Type.Object({
  path: Type.String({ minLength: 1, maxLength: 1000 }),
  originalSha256: Type.String({ pattern: '^[a-f0-9]{64}$' }),
  content: Type.String({ maxLength: 65_536 })
}, { additionalProperties: false }), Type.Object({
  path: Type.String({ minLength: 1, maxLength: 1000 }), create: Type.Literal(true),
  content: Type.String({ maxLength: 65_536 })
}, { additionalProperties: false })]);
const error = Type.Object({ error: text });
const projectPermissionsResponseSchema = Type.Object({ ...projectPermissionsUpdateSchema.properties,
  updatedAt: Type.Union([Type.String(), Type.Null()]) }, { additionalProperties: false });
const projectExecutionSettingsResponseSchema = Type.Object({ ...projectExecutionSettingsUpdateSchema.properties,
  updatedAt: Type.Union([Type.String(), Type.Null()]) }, { additionalProperties: false });
const response = (description: string, schema: object) => ({
  description, content: { 'application/json': { schema } }
});
const errors = (...codes: number[]) => Object.fromEntries([401, ...codes, 500].map(code => [code, response({
  400: 'Invalid request', 401: 'Authentication required', 403: 'Scope forbidden', 404: 'Resource unavailable', 409: 'State conflict',
  408: 'Export cancelled or request timed out', 410: 'Indexed source version is stale', 413: 'Request body too large', 415: 'Unsupported artifact format',
  500: 'Internal error', 503: 'Harness unavailable'
}[code] ?? 'Request failed', error)]));
const pathParameter = (name: string) => ({ name, in: 'path', required: true, schema: text });
const input = (name: string, location: 'header' | 'query', schema: object) => ({ name, in: location, schema });
const jsonBody = (schema: object) => ({ required: true, content: { 'application/json': { schema } } });

const root = '/v1/projects/{projectId}';
const taskPath = `${root}/tasks/{taskId}`;
const effectsPath = `${taskPath}/unresolved-effects`;
const projectParams = [pathParameter('projectId')];
const taskParams = [...projectParams, pathParameter('taskId')];
const chatRunsPath = `${root}/conversations/{conversationId}/chat-runs`;
const chatRunParams = [...projectParams, pathParameter('conversationId'), pathParameter('runId')];
const chatPrivacyParameter = { ...input('privacy', 'query', Type.Union([Type.Literal('local-only'), Type.Literal('cloud-assisted')])), required: true };
const chatRunId = Type.String({ pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' });
const chatRunDiscovery = Type.Object({ id: chatRunId, state: Type.Union(['running', 'complete', 'failed', 'cancelled', 'expired'].map(value => Type.Literal(value))) }, { additionalProperties: false });
const chatRunSse = { description: 'Durable chat event stream with monotonically increasing IDs', content: { 'text/event-stream': { schema: text } } };
const taskQuestionAnswerPath = root + '/tasks/{taskId}/questions/{questionId}/answer';
const taskQuestionDismissPath = root + '/tasks/{taskId}/questions/{questionId}/dismiss';
const chatRequestSchema = Type.Object({
  messages: Type.Array(Type.Object({ role: messageRole, content: nonblank(100_000) }), { minItems: 1, maxItems: 100 }),
  projectId: Type.Optional(nonblank(128)), conversationId: Type.Optional(nonblank(128)),
  userMessageId: Type.Optional(attachmentIdSchema),
  privacy: Type.Optional(Type.Union([Type.Literal('local-only'), Type.Literal('cloud-assisted')])),
  model: Type.Optional(nonblank(200)), providerId: Type.Optional(nonblank(100)),
  reasoningEffort: Type.Optional(Type.Union([Type.Literal('none'), Type.Literal('minimal'), Type.Literal('low'),
    Type.Literal('medium'), Type.Literal('high'), Type.Literal('xhigh'), Type.Literal('max')])),
  responseFormat: Type.Optional(Type.Unknown())
}, { additionalProperties: false });
const chatResponseSchema = Type.Object({
  choices: Type.Array(Type.Unknown()), citations: Type.Array(messageCitationSchema, { maxItems: 20 }),
  citationReceipt: Type.Union([citationReceiptSchema, Type.Null()])
}, { additionalProperties: true });

export function generateGatewayOpenApi() {
  return {
    openapi: '3.1.0',
    info: { title: 'ECHA project, conversation, task and event API', version: '1.0.0' },
    security: [{ bearerAuth: [] }],
    components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' }, workerBearerAuth: { type: 'http', scheme: 'bearer', description: 'Project-scoped remote worker token' } } },
    paths: {
      '/health': { get: { operationId: 'getHealth', security: [], responses: {
        200: response('Gateway health and database schema version', Type.Object({ status: Type.Literal('ok'),
          schemaVersion: Type.Integer({ minimum: 1 }) }, { additionalProperties: false })) } } },
      '/v1/openapi.json': { get: { operationId: 'getGatewayOpenApi', responses: {
        200: response('Gateway OpenAPI document', Type.Object({ openapi: Type.Literal('3.1.0'),
          info: Type.Object({ title: text, version: text }), security: Type.Array(Type.Unknown()),
          components: Type.Record(Type.String(), Type.Unknown()), paths: Type.Record(Type.String(), Type.Unknown()) },
          { additionalProperties: false })), ...errors(401) } } },
      ...modelOpenApiPaths,
      ...personalAgentMemoryOpenApiPaths,
      ...artifactSearchOpenApiPaths,
      ...codexOpenApiPaths,
      ...systemRuntimeOpenApiPaths,
      ...daemonRuntimeOpenApiPaths,
      ...localImageOpenApiPaths,
      ...researchOpenApiPaths,
      ...knowledgeRefreshOpenApiPaths,
      ...workspaceInspectionOpenApiPaths,
      ...workspaceExecutionOpenApiPaths,
      ...workspaceGitOpenApiPaths,
      ...workspaceProposalVerificationOpenApiPaths,
      ...workspacePatchOpenApiPaths,
      ...taskFollowUpOpenApiPaths(taskResponseSchema),
      ...documentOpenApiPaths,
      ...imageProcessingOpenApiPaths,
      '/v1/projects/{projectId}/agent-activity': { parameters: projectParams, get: {
        operationId: 'listProjectAgentActivity', description: 'Returns specialist assignments in immutable creation order. Continue with the project-bound nextCursor.',
        parameters: [{ name: 'cursor', in: 'query', schema: { type: 'string', maxLength: 512 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } }],
        responses: { 200: response('Project specialist activity', agentRunActivityResponseSchema), ...errors(400, 404, 502) } } },
      ...projectEventOpenApiPaths,
      ...projectArtifactOpenApiPaths,
      ...projectImageAssetOpenApiPaths,
      ...projectImageAnalysisOpenApiPaths,
      ...connectedAppOpenApiPaths,
      ...remoteWorkerOpenApiPaths,
      ...windowsComputerOpenApiPaths,
      ...terminalOpenApiPaths,
      '/v1/sandbox-apps': {
        post: { operationId: 'createSandboxHtmlApp', description: 'Creates a short-lived, one-use URL for a generated HTML app. The returned document runs in an opaque sandbox with no ECHA credentials or host bridge; network-backed resources, forms and nested frames are blocked. The document may navigate its own isolated frame, so users should not enter secrets. The HTML is held in bounded process memory and is not persisted.',
          requestBody: jsonBody(createSandboxHtmlAppSchema), responses: { 201: response('One-use sandbox app URL', sandboxHtmlAppCreatedSchema), ...errors(400, 413, 429) } }
      },
      '/sandbox-apps/{token}': {
        parameters: [{ name: 'token', in: 'path', required: true, schema: Type.String({ pattern: '^[A-Za-z0-9_-]{43}$' }) }],
        get: { operationId: 'consumeSandboxHtmlApp', security: [], description: 'Consumes a short-lived, single-use opaque capability URL. No bearer token or host state is included in the sandbox document.',
          responses: { 200: { description: 'Generated sandboxed HTML document', content: { 'text/html': { schema: { type: 'string' } } } },
            404: response('Expired, invalid or already-consumed capability', error) } }
      },
      '/v1/chat': {
        post: { operationId: 'chat', description: 'For eligible persistent project conversations, the server may retrieve verified indexed sources. Assistant citations are returned with a short-lived server receipt; clients must send that receipt when saving the assistant message.',
          requestBody: jsonBody(chatRequestSchema), responses: { 200: response('Chat completion with verified citation references', chatResponseSchema), ...errors(400, 404, 409, 413, 502, 503) } }
      },
      '/v1/chat/stream': {
        post: { operationId: 'streamChat', description: 'Streams OpenAI-compatible chat deltas. The server emits an echa.citations SSE event with references and a short-lived receipt immediately before [DONE].',
          requestBody: jsonBody(chatRequestSchema), responses: { 200: { description: 'Chat event stream', content: { 'text/event-stream': { schema: text } } }, ...errors(400, 404, 409, 413, 502, 503) } }
      },
      [`${chatRunsPath}/by-message/{messageId}`]: {
        parameters: [...projectParams, pathParameter('conversationId'), pathParameter('messageId')],
        get: { operationId: 'findChatRunByMessage', parameters: [chatPrivacyParameter],
          description: 'Finds an existing scoped run for a saved user message without starting inference.',
          responses: { 200: response('Existing chat run', chatRunDiscovery), ...errors(400, 403, 404) } }
      },
      [`${chatRunsPath}/{runId}`]: {
        parameters: chatRunParams,
        post: { operationId: 'startDurableChatRun', requestBody: jsonBody(chatRequestSchema),
          description: 'Starts or replays an idempotent scoped chat run. Reusing a run ID with different input conflicts.',
          responses: { 200: chatRunSse, ...errors(400, 403, 404, 409, 429, 503) } },
        get: { operationId: 'replayDurableChatRun', parameters: [chatPrivacyParameter, input('after', 'query', Type.Integer({ minimum: 0, maximum: 999999 }))],
          responses: { 200: chatRunSse, ...errors(400, 403, 404) } },
        delete: { operationId: 'cancelDurableChatRun', parameters: [chatPrivacyParameter],
          responses: { 200: response('Cancellation requested', Type.Object({ cancelled: Type.Literal(true) })), ...errors(400, 404) } }
      },
      [`${chatRunsPath}/{runId}/finalize`]: {
        parameters: chatRunParams, post: { operationId: 'finalizeDurableChatRun', parameters: [chatPrivacyParameter],
          description: 'Persists the completed gateway-validated reply once for its saved user turn.',
          responses: { 200: response('Persisted assistant message', message), ...errors(400, 403, 404, 409) } }
      },
      '/v1/projects': {
        get: { operationId: 'listProjects', responses: { 200: response('Projects', Type.Object({ projects: Type.Array(project) })), ...errors() } },
        post: { operationId: 'createProject', requestBody: jsonBody(createProjectSchema),
          responses: { 201: response('Created project', project), ...errors(400, 413) } }
      },
      '/v1/plugins/catalog': {
        get: { operationId: 'listBundledPlugins', description: 'Lists bundled declarative plugin versions and their requested permissions.',
          responses: { 200: response('Bundled plugin catalog', pluginCatalogResponseSchema), ...errors() } }
      },
      [`${root}/plugins`]: {
        parameters: projectParams,
        get: { operationId: 'listProjectPlugins', responses: { 200: response('Installed project plugins', pluginListResponseSchema), ...errors(404) } }
      },
      [`${root}/plugins/import/preview`]: {
        parameters: projectParams,
        post: { operationId: 'previewProjectPluginImport', requestBody: jsonBody(pluginImportPreviewSchema),
          responses: { 200: response('Validated declarative plugin and review hash', pluginImportPreviewResponseSchema), ...errors(400, 404) } }
      },
      [`${root}/plugins/import`]: {
        parameters: projectParams,
        post: { operationId: 'importProjectPlugin', requestBody: jsonBody(pluginImportInstallSchema),
          responses: { 200: response('Updated plugin', pluginInstallResponseSchema), 201: response('Installed plugin, initially disabled', pluginInstallResponseSchema), ...errors(400, 404, 409) } }
      },
      [`${root}/plugins/install`]: {
        parameters: projectParams,
        post: { operationId: 'installProjectPlugin', requestBody: jsonBody(pluginInstallSchema),
          responses: { 201: response('Installed plugin, initially disabled', pluginInstallResponseSchema), ...errors(400, 404, 409) } }
      },
      [`${root}/plugins/{pluginId}/export`]: {
        parameters: [...projectParams, pathParameter('pluginId')],
        get: { operationId: 'exportProjectPlugin', description: 'Exports the validated echa.user declarative manifest and hash. Excludes project configuration and permission grants.',
          responses: { 200: response('Portable declarative plugin manifest and hash', pluginImportPreviewResponseSchema), ...errors(403, 404, 409) } }
      },
      [`${root}/plugins/{pluginId}/configuration`]: {
        parameters: [...projectParams, pathParameter('pluginId')],
        get: { operationId: 'getProjectPluginConfiguration', responses: { 200: response('Plugin configuration and field definitions', pluginConfigurationResponseSchema), ...errors(404) } },
        put: { operationId: 'setProjectPluginConfiguration', requestBody: jsonBody(pluginConfigurationInputSchema),
          responses: { 200: response('Updated plugin configuration', pluginConfigurationResponseSchema), ...errors(400, 404, 409) } }
      },
      [`${root}/plugins/{pluginId}/update`]: {
        parameters: [...projectParams, pathParameter('pluginId')],
        post: { operationId: 'updateProjectPlugin', requestBody: jsonBody(pluginUpdateSchema),
          responses: { 200: response('Updated plugin', pluginInstallResponseSchema), ...errors(400, 404, 409) } }
      },
      [`${root}/plugins/{pluginId}/{action}`]: {
        parameters: [...projectParams, pathParameter('pluginId'), { name: 'action', in: 'path', required: true, schema: pluginActionSchema }],
        post: { operationId: 'changeProjectPluginStatus', description: 'Enable requires an explicit grant of declared permissions. Disable and revoke accept no body. Uninstall returns a boolean. A revoked installation cannot be re-enabled.',
          requestBody: { ...jsonBody(pluginPermissionGrantSchema), required: false },
          responses: { 200: response('Updated plugin status or uninstall result', Type.Union([pluginStatusResponseSchema, pluginUninstallResponseSchema])),
            ...errors(400, 404, 409) } }
      },
      [`${root}/plugins/{pluginId}/skills/{skillId}`]: {
        parameters: [...projectParams, pathParameter('pluginId'), pathParameter('skillId')],
        get: { operationId: 'readProjectPluginSkill', description: 'Requires an enabled plugin and the skills.read permission.',
          responses: { 200: response('Configured skill instructions', pluginSkillResponseSchema), ...errors(403, 404) } }
      },
      [`${root}/plugins/{pluginId}/mcp-tools/{toolName}`]: {
        parameters: [...projectParams, pathParameter('pluginId'), { name: 'toolName', in: 'path', required: true, schema: mcpToolNameSchema }],
        post: { operationId: 'callProjectPluginMcpTool', description: 'Requires an enabled plugin, mcp.read permission and a server-allowlisted read tool.',
          requestBody: jsonBody(pluginToolCallSchema), responses: { 200: response('Bounded MCP result', mcpToolResultSchema), ...errors(400, 403, 404, 502, 503) } }
      },
      '/v1/system/diagnostics': {
        get: { operationId: 'getLocalDiagnostics', description: 'Returns the opt-in, bounded in-memory diagnostic session. No prompts or credentials are collected.',
          responses: { 200: response('Local diagnostic snapshot', diagnosticSnapshotSchema), ...errors() } },
        put: { operationId: 'setLocalDiagnostics', requestBody: jsonBody(diagnosticSettingSchema),
          responses: { 200: response('Updated local diagnostic session', diagnosticSnapshotSchema), ...errors(400) } },
        delete: { operationId: 'clearLocalDiagnostics', description: 'Clears the local buffer and invalidates active trace handles.',
          responses: { 200: response('Cleared local diagnostic session', diagnosticSnapshotSchema), ...errors() } }
      },
      '/v1/system/diagnostics/otlp': {
        get: { operationId: 'exportLocalDiagnosticsOtlp', description: 'Exports retained opt-in local timing spans as OTLP JSON. No remote transmission occurs.',
          responses: { 200: response('Local OTLP JSON trace data', diagnosticOtlpSchema), ...errors(404, 502) } }
      },
      '/v1/system/diagnostics/traces/{traceId}': {
        parameters: [{ name: 'traceId', in: 'path', required: true, schema: diagnosticTraceIdSchema }],
        get: { operationId: 'getLocalDiagnosticTrace', description: 'Returns retained metadata for one local trace. Missing, disabled and invalid traces return 404.',
          responses: { 200: response('Retained local trace', diagnosticTraceSchema), ...errors(404) } }
      },
      [`${taskPath}/diagnostics`]: {
        parameters: taskParams,
        get: { operationId: 'getProjectTaskDiagnostics', description: 'Returns opt-in retained timing metadata for one project task. Raw task content and identifiers are excluded.',
          responses: { 200: response('Retained task diagnostics', diagnosticTaskSchema), ...errors(404, 502) } }
      },
      [`${root}/export`]: {
        parameters: projectParams,
        get: { operationId: 'exportProjectData', description: 'Returns a bounded portable project snapshot including user-authored agent profiles, project settings, relationships and attachment metadata. Temporary and trashed conversations, operational credentials, raw event payloads and attachment bytes are excluded. Export is rejected if the gateway credential occurs in the snapshot.',
          responses: { 200: response('Portable project data', projectExportSchema), ...errors(404, 409, 413) } }
      },
      [`${root}/workspace/export`]: {
        parameters: projectParams,
        post: { operationId: 'exportProjectWorkspaceMetadata', description: 'Exports explicitly selected workspace metadata, excluding message bodies, artifact content, instruction text and agent profile text. Names and titles may contain personal information. Each section is bounded to 500 rows with truncation reported.',
          requestBody: jsonBody(workspaceExportRequestSchema), responses: { 200: response('Workspace metadata attachment', workspaceExportResponseSchema), ...errors(400, 404, 408, 413) } }
      },
      [`${root}/datasets/profile`]: {
        parameters: projectParams,
        post: { operationId: 'profileLocalDataset', description: 'Profiles a header-first UTF-8 CSV or TSV upload up to 2 MiB without persisting it or evaluating formulas. The content type must match the format query parameter.',
          parameters: [{ ...input('format', 'query', Type.Union([Type.Literal('csv'), Type.Literal('tsv')])), required: true }],
          requestBody: { required: true, content: { 'text/csv': { schema: { type: 'string', format: 'binary' } },
            'text/tab-separated-values': { schema: { type: 'string', format: 'binary' } } } },
          responses: { 200: response('Dataset column profiles', localDatasetProfileResponseSchema), ...errors(400, 404, 408, 413) } }
      },
      [`${root}/video/frames/status`]: {
        parameters: projectParams,
        get: { operationId: 'getLocalVideoFrameStatus', description: 'Reports whether the operator-configured local video extractor is enabled.',
          responses: { 200: response('Local extractor configuration status', localVideoFrameStatusSchema), ...errors(400, 404) } }
      },
      [`${root}/video/frames`]: {
        parameters: projectParams,
        post: { operationId: 'extractLocalVideoFrame', description: 'Extracts a bounded PNG frame from an uploaded MP4 up to 32 MiB. Input and output are not persisted. The frame fits within 768 by 768 pixels.',
          parameters: [{ ...input('seconds', 'query', Type.Number({ minimum: 0, maximum: 3600 })), required: true }],
          requestBody: { required: true, content: { 'video/mp4': { schema: { type: 'string', format: 'binary' } } } },
          responses: { 200: { description: 'PNG frame', headers: {
            'X-Image-Width': { schema: Type.Integer({ minimum: 1, maximum: 768 }) },
            'X-Image-Height': { schema: Type.Integer({ minimum: 1, maximum: 768 }) }
          }, content: { 'image/png': { schema: { type: 'string', format: 'binary' } } } }, ...errors(400, 404, 408, 409, 413, 503, 504) } }
      },
      [`${root}/realtime/status`]: {
        parameters: projectParams, get: { operationId: 'getProjectRealtimeStatus',
          responses: { 200: response('Realtime availability and consent status', realtimeStatusSchema), ...errors(404) } }
      },
      [`${root}/realtime/session`]: {
        parameters: projectParams, post: { operationId: 'createProjectRealtimeSession',
          description: 'Creates a short-lived WebRTC client credential for a cloud-assisted project. Requires X-ECHA-Voice-Consent: live-audio-to-openai. Configured transcription also requires X-ECHA-Transcription-Consent: cloud-transcription. No request body is accepted.',
          responses: { 200: response('Ephemeral Realtime client credential', realtimeSessionSchema), ...errors(400, 403, 404, 429, 502, 503) } }
      },
      [`${root}/privacy`]: {
        parameters: projectParams,
        get: { operationId: 'getProjectPrivacy', responses: { 200: response('Project privacy policy', projectPrivacyPolicySchema), ...errors(404) } },
        put: { operationId: 'setProjectPrivacy', requestBody: jsonBody(projectPrivacyUpdateSchema),
          responses: { 200: response('Updated project privacy policy', projectPrivacyPolicySchema), ...errors(400, 404, 409) } }
      },
      [`${root}/model-preference`]: {
        parameters: projectParams,
        get: { operationId: 'getProjectModelPreference', responses: { 200: response('Project model preference', projectModelPreferenceSchema), ...errors(404) } },
        put: { operationId: 'setProjectModelPreference', description: 'Saves a validated routing preference without changing project privacy.',
          requestBody: jsonBody(projectModelPreferenceRequestSchema), responses: { 200: response('Updated model preference', projectModelPreferenceSchema), ...errors(400, 403, 404, 409, 503) } }
      },
      [`${root}/permissions`]: {
        parameters: projectParams,
        get: { operationId: 'getProjectPermissions', responses: { 200: response('Project execution permissions', projectPermissionsResponseSchema), ...errors(404) } },
        put: { operationId: 'setProjectPermissions', description: 'Updates project execution permissions using an expected revision. Disabling terminal access closes active project terminal sessions.',
          requestBody: jsonBody(projectPermissionsUpdateSchema), responses: { 200: response('Updated project execution permissions', projectPermissionsResponseSchema), ...errors(400, 404, 409, 500) } }
      },
      [`${root}/execution-settings`]: {
        parameters: projectParams,
        get: { operationId: 'getProjectExecutionSettings', responses: {
          200: response('Project execution settings', projectExecutionSettingsResponseSchema), ...errors(404) } },
        put: { operationId: 'setProjectExecutionSettings', description: 'Sets the project maximum plan steps using an expected revision.',
          requestBody: jsonBody(projectExecutionSettingsUpdateSchema), responses: {
            200: response('Updated project execution settings', projectExecutionSettingsResponseSchema), ...errors(400, 404, 409) } }
      },
      [`${root}/repository-binding`]: {
        parameters: projectParams,
        get: { operationId: 'getProjectRepositoryBinding', description: 'Returns safe repository binding metadata. Absolute paths and directory identities are excluded.',
          responses: { 200: response('Project repository binding', projectRepositoryBindingResponseSchema), ...errors(404, 500) } },
        put: { operationId: 'setProjectRepositoryBinding', description: 'Binds a Git root within the configured workspace boundary, or clears the binding. Uses an expected revision.',
          requestBody: jsonBody(projectRepositoryBindingUpdateSchema), responses: {
            200: response('Updated project repository binding', projectRepositoryBindingResponseSchema), ...errors(400, 403, 404, 409, 408, 500) } }
      },
      [`${root}/mcp/content`]: {
        parameters: projectParams,
        get: { operationId: 'listProjectMcpContent', description: 'Discovers explicitly allowed MCP resources and prompts. Remote connections require cloud-assisted project privacy.',
          responses: { 200: response('Allowed MCP content catalog', mcpContentCatalogSchema), ...errors(403, 404, 502, 503) } }
      },
      [`${root}/mcp/subscriptions`]: {
        parameters: projectParams,
        post: { operationId: 'subscribeProjectMcpResource', description: 'Starts a bounded, explicit watch of an allowlisted resource. Remote transports require cloud-assisted privacy.',
          requestBody: jsonBody(mcpResourceReadSchema), responses: { 201: response('Resource watch created', Type.Object({
            id: Type.String({ pattern: '^[0-9a-f-]{36}$' }), expiresInSeconds: Type.Number({ minimum: 0, maximum: 300 })
          }, { additionalProperties: false })), ...errors(400, 403, 404, 429, 502, 503) } }
      },
      [`${root}/mcp/subscriptions/{id}/events`]: {
        parameters: [...projectParams, pathParameter('id')],
        get: { operationId: 'watchProjectMcpResourceEvents', description: 'Streams bounded connected and resource-updated events. Resource content is retrieved separately.',
          responses: { 200: { description: 'Resource watch event stream', content: { 'text/event-stream': { schema: Type.String() } } }, ...errors(404) } }
      },
      [`${root}/mcp/subscriptions/{id}`]: {
        parameters: [...projectParams, pathParameter('id')],
        delete: { operationId: 'unsubscribeProjectMcpResource', responses: { 204: { description: 'Resource watch stopped' }, ...errors(404) } }
      },
      [`${root}/mcp/content/read`]: {
        parameters: projectParams,
        post: { operationId: 'readProjectMcpResource', description: 'Reads an explicitly allowed text resource for inspection.',
          requestBody: jsonBody(mcpResourceReadSchema), responses: { 200: response('Text resource contents', mcpResourceTextSchema), ...errors(400, 403, 404, 502, 503) } }
      },
      [`${root}/mcp/content/prompt`]: {
        parameters: projectParams,
        post: { operationId: 'getProjectMcpPrompt', description: 'Retrieves an explicitly allowed prompt as text for inspection. The prompt is never executed automatically.',
          requestBody: jsonBody(mcpPromptGetSchema), responses: { 200: response('Prompt text messages', mcpPromptMessagesSchema), ...errors(400, 403, 404, 502, 503) } }
      },
      [`${root}/mcp/tools`]: {
        parameters: projectParams,
        get: { operationId: 'listProjectMcpTools', description: 'Lists tools exposed by the configured MCP server and permitted by its allowlist. Server availability is required.',
          responses: { 200: response('Allowed MCP tool descriptions and input schemas', mcpToolListSchema), ...errors(404, 502, 503) } }
      },
      [`${root}/mcp/tools/{name}/call`]: {
        parameters: [...projectParams, { name: 'name', in: 'path', required: true, schema: mcpToolNameSchema }],
        post: { operationId: 'callProjectMcpTool', description: 'Calls an allowlisted MCP tool. The JSON argument object is validated against the tool’s discovered input schema before execution. Calls are audited without argument payloads.',
          requestBody: jsonBody(mcpArgumentsSchema), responses: { 200: response('MCP tool result', mcpToolResultSchema), ...errors(400, 403, 404, 502, 503) } }
      },
      [`${root}/skills/catalog`]: {
        parameters: projectParams,
        post: { operationId: 'discoverProjectSkills', description: 'Discovers metadata for skills within authorized project, user and granted plugin scopes. The optional workspace root must be authorized.',
          requestBody: jsonBody(skillCatalogRequestSchema), responses: { 200: response('Scoped skill catalog', skillCatalogResponseSchema), ...errors(400, 403, 404, 503) } }
      },
      [`${root}/skills/authoring-workspace`]: {
        parameters: projectParams,
        get: { operationId: 'getSkillAuthoringWorkspace', description: 'Returns the explicitly bound workspace root and its fingerprint for local review.',
          responses: { 200: response('Authorized workspace binding', skillWorkspaceResponseSchema), ...errors(403, 404, 409, 503) } }
      },
      [`${root}/skills/{name}/source`]: {
        parameters: [...projectParams, pathParameter('name')],
        get: { operationId: 'readProjectSkillSource', description: 'Reads an editable project skill from the bound workspace.',
          responses: { 200: response('Skill source and workspace identity', skillSourceResponseSchema), ...errors(400, 403, 404, 409, 503) } },
        put: { operationId: 'saveProjectSkillSource', description: 'Replaces a validated skill using its expected content hash and workspace fingerprint.',
          requestBody: jsonBody(skillSaveSchema), responses: { 200: response('Saved skill revision', skillWriteResponseSchema), ...errors(400, 403, 404, 409, 503) } },
        post: { operationId: 'createProjectSkillSource', description: 'Creates a validated skill in the bound workspace without overwriting an existing source.',
          requestBody: jsonBody(skillCreateSchema), responses: { 201: response('Created skill revision', skillWriteResponseSchema), ...errors(400, 403, 404, 409, 503) } }
      },
      [`${root}/attachments`]: {
        parameters: projectParams,
        get: { operationId: 'listProjectAttachments', description: 'Lists bounded attachment metadata for active and archived project conversations. Temporary and deleted conversations are excluded. Unbound uploads are omitted one hour after creation; bound attachments remain until their last conversation reference is purged. The earliest bound message ID is returned when present. Cursor is scoped to this project.',
          parameters: [input('limit', 'query', Type.Integer({ minimum: 1, maximum: 100 })), input('cursor', 'query', projectAttachmentCursorSchema)],
          responses: { 200: response('Project attachment metadata page', projectAttachmentListSchema), ...errors(400, 404, 500) } }
      },
      [`${root}/memories/settings`]: {
        parameters: projectParams,
        get: { operationId: 'getProjectMemorySettings', description: 'Returns the project consent and retention settings for automatic memory capture.',
          responses: { 200: response('Project memory settings', memorySettingsResponseSchema), ...errors(404) } },
        put: { operationId: 'setProjectMemorySettings', description: 'Updates project memory capture consent and retention. Enabling capture starts the local processing queue.',
          requestBody: jsonBody(memorySettingsSchema), responses: { 200: response('Updated project memory settings', memorySettingsResponseSchema), ...errors(400, 404) } }
      },
      [`${root}/memories/pipeline`]: {
        parameters: projectParams,
        get: { operationId: 'getProjectMemoryPipelineStatus', description: 'Returns aggregate project-scoped capture job counts. Source messages and job payloads are excluded.',
          responses: { 200: response('Project memory capture pipeline counts', memoryPipelineResponseSchema), ...errors(404) } }
      },
      [`${root}/memories`]: {
        parameters: projectParams,
        get: { operationId: 'listProjectMemories', parameters: [input('q', 'query', Type.String({ maxLength: 200 }))],
          responses: { 200: response('Up to 50 matching active memories and the total active project memory count', memoryListResponseSchema), ...errors(400, 404) } },
        post: { operationId: 'createProjectMemory', requestBody: jsonBody(memoryCreateSchema),
          responses: { 201: response('Saved project memory', projectMemorySchema), ...errors(400, 404) } }
      },
      [`${root}/memories/semantic`]: {
        parameters: projectParams,
        get: { operationId: 'getProjectSemanticMemoryStatus', responses: { 200: response('Local memory index status', semanticMemoryStatusResponseSchema), ...errors(404, 409, 503) } },
        post: { operationId: 'buildProjectSemanticMemory', description: 'Builds the active project memory index using the configured local embedding model.',
          responses: { 200: response('Published local memory index status', semanticMemoryStatusResponseSchema), ...errors(404, 409, 503) } }
      },
      [`${root}/memories/semantic/search`]: {
        parameters: projectParams,
        get: { operationId: 'searchProjectSemanticMemory', parameters: [{ ...input('q', 'query', Type.String({ minLength: 1, maxLength: 200 })), required: true }],
          responses: { 200: response('Up to eight active project memories', memoryRetrievalResponseSchema), ...errors(400, 404, 409, 503) } }
      },
      [`${root}/memories/retrieve`]: {
        parameters: projectParams,
        get: { operationId: 'retrieveProjectMemories', parameters: [input('q', 'query', Type.String({ maxLength: 200 }))],
          responses: { 200: response('Ranked active project memories, up to eight. An unmatched query returns up to three recent memories.', memoryRetrievalResponseSchema), ...errors(400, 404) } }
      },
      [`${root}/knowledge/semantic`]: {
        parameters: projectParams,
        get: { operationId: 'getProjectSemanticKnowledgeStatus', responses: { 200: response('Local knowledge index status', Type.Object({ status: semanticKnowledgeStatus })), ...errors(404, 409, 503) } },
        post: { operationId: 'buildProjectSemanticKnowledge', description: 'Builds the project knowledge index using the configured local embedding model.',
          responses: { 200: response('Published local knowledge index status', Type.Object({ status: semanticKnowledgeStatus })), ...errors(404, 409, 503) } }
      },
      [`${root}/memories/{memoryId}/source`]: {
        parameters: [...projectParams, pathParameter('memoryId')],
        get: { operationId: 'getProjectMemorySource', description: 'Resolves a live project-owned non-temporary source message for an active memory.',
          responses: { 200: response('Source navigation target', Type.Object({ conversationId: Type.String(), messageId: Type.String(),
            view: Type.Union([Type.Literal('active'), Type.Literal('archived')]) }, { additionalProperties: false })), ...errors(400, 404) } }
      },
      [`${root}/memories/{memoryId}`]: {
        parameters: [...projectParams, pathParameter('memoryId')],
        get: { operationId: 'getProjectMemory', responses: { 200: response('Active project memory', projectMemorySchema), ...errors(404) } },
        put: { operationId: 'correctProjectMemory', description: 'Corrects an active memory with an optimistic revision check.',
          requestBody: jsonBody(memoryCorrectionSchema), responses: { 200: response('Corrected memory', projectMemorySchema), ...errors(400, 404, 409) } },
        delete: { operationId: 'deleteProjectMemory', responses: { 200: response('Deleted memory', memoryDeletedResponseSchema), ...errors(404) } }
      },
      '/v1/projects/{projectId}/instructions': {
        parameters: projectParams,
        get: { operationId: 'getProjectInstructions', description: 'Returns the authenticated project instructions and their optimistic-concurrency revision. Projects without saved instructions return an empty string, revision 0, and a null update time.',
          responses: { 200: response('Project instructions', projectInstructionsResponseSchema), ...errors(404) } },
        put: { operationId: 'updateProjectInstructions', description: 'Atomically updates the authenticated project instructions when the submitted revision matches the current revision. Successful changed writes advance the revision by one. Writing the same text is a no-op and preserves the revision and update time. A 409 response indicates either a stale expected revision or that the revision limit has been reached. Instructions are user-authored context, not trusted policy.',
          requestBody: jsonBody(updateProjectInstructionsSchema), responses: { 200: response('Updated project instructions', projectInstructionsResponseSchema),
            ...errors(400, 404, 413), 409: response('The expected revision is stale or the project-instructions revision limit has been reached', projectInstructionsRevisionConflictSchema) } }
      },
      '/v1/projects/{projectId}/artifacts/{artifactId}/versions/{version}/verify': {
        parameters: [pathParameter('projectId'), pathParameter('artifactId'),
          { ...pathParameter('version'), schema: Type.Integer({ minimum: 1, maximum: 1_000_000 }) }],
        post: { operationId: 'verifyProjectArtifactVersion', description: 'Recomputes bounded saved revision integrity and records a local verification receipt.',
          responses: { 200: response('Artifact verification receipt', artifactVerificationResponseSchema), ...errors(400, 404) } }
      },
      '/v1/projects/{projectId}/artifacts/{artifactId}/versions/{version}/verification': {
        parameters: [pathParameter('projectId'), pathParameter('artifactId'),
          { ...pathParameter('version'), schema: Type.Integer({ minimum: 1, maximum: 1_000_000 }) }],
        get: { operationId: 'getProjectArtifactVersionVerification', description: 'Returns the latest retained verification receipt for the exact project artifact revision.',
          responses: { 200: response('Latest artifact verification receipt', artifactVerificationResponseSchema), ...errors(400, 404) } }
      },
      '/v1/projects/{projectId}/artifacts/{artifactId}/versions/{version}/secret-scan': {
        parameters: [pathParameter('projectId'), pathParameter('artifactId'),
          { ...pathParameter('version'), schema: Type.Integer({ minimum: 1, maximum: 1_000_000 }) }],
        post: { operationId: 'scanProjectArtifactVersionForSecrets', description: 'Scans the exact saved revision for known credential patterns. Returns a bounded finding category and SHA-256, without returning matched text. A clean result does not guarantee the absence of secrets.',
          responses: { 200: response('Artifact credential-pattern scan', artifactSecretScanResponseSchema), ...errors(400, 404, 409) } }
      },
      '/v1/projects/{projectId}/artifacts/charts/export.svg': {
        parameters: projectParams,
        post: { operationId: 'exportArtifactChartSvg', description: 'Renders explicit chart data as a self-contained SVG attachment. The request is limited to 32 KiB. Each series must have one value per label.',
          requestBody: jsonBody(artifactChartSchema), responses: {
            200: { description: 'SVG chart attachment', content: { 'image/svg+xml': { schema: { type: 'string', format: 'binary' } } } }, ...errors(400, 404, 408, 413) } }
      },
      '/v1/projects/{projectId}/artifacts/diagrams/export.svg': {
        parameters: projectParams,
        post: { operationId: 'exportArtifactDiagramSvg', description: 'Renders a directed graph as a self-contained SVG attachment. The request is limited to 32 KiB. Node IDs must be unique and edges must reference distinct existing nodes without duplicate directed pairs.',
          requestBody: jsonBody(artifactDiagramSchema), responses: {
            200: { description: 'SVG diagram attachment', content: { 'image/svg+xml': { schema: { type: 'string', format: 'binary' } } } }, ...errors(400, 404, 408, 413) } }
      },
      '/v1/projects/{projectId}/artifacts/charts/export.png': {
        parameters: projectParams,
        post: { operationId: 'exportArtifactChartPng', description: 'Renders explicit chart data as a PNG attachment in a bounded worker. The request is limited to 32 KiB. Each series must have one value per label.',
          requestBody: jsonBody(artifactChartSchema), responses: {
            200: { description: 'PNG chart attachment', content: { 'image/png': { schema: { type: 'string', format: 'binary' } } } }, ...errors(400, 404, 408, 413, 504) } }
      },
      '/v1/projects/{projectId}/artifacts/diagrams/export.png': {
        parameters: projectParams,
        post: { operationId: 'exportArtifactDiagramPng', description: 'Renders a directed graph as a PNG attachment in a bounded worker. The request is limited to 32 KiB. Node IDs must be unique and edges must reference distinct existing nodes without duplicate directed pairs.',
          requestBody: jsonBody(artifactDiagramSchema), responses: {
            200: { description: 'PNG diagram attachment', content: { 'image/png': { schema: { type: 'string', format: 'binary' } } } }, ...errors(400, 404, 408, 413, 504) } }
      },
      '/v1/projects/{projectId}/artifacts/{artifactId}/versions/{version}/export.pdf': {
        parameters: [pathParameter('projectId'), pathParameter('artifactId'),
          { ...pathParameter('version'), schema: Type.Integer({ minimum: 1, maximum: 1_000_000 }) }],
        get: { operationId: 'exportProjectArtifactVersionPdf', description: 'Renders a bounded PDF from the exact immutable Markdown revision in the authenticated project. Raw HTML and external links or images are never executed or fetched.',
          responses: { 200: { description: 'PDF attachment', content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } } },
            ...errors(400, 404, 408, 413, 415) } }
      },
      '/v1/projects/{projectId}/artifacts/{artifactId}/versions/{version}/export.docx': {
        parameters: [pathParameter('projectId'), pathParameter('artifactId'),
          { ...pathParameter('version'), schema: Type.Integer({ minimum: 1, maximum: 1_000_000 }) }],
        get: { operationId: 'exportProjectArtifactVersionDocx', description: 'Renders a bounded, self-contained DOCX from the exact immutable Markdown revision in the authenticated project. Raw HTML is omitted and links or images are not fetched or embedded.',
          responses: { 200: { description: 'DOCX attachment', content: { 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { schema: { type: 'string', format: 'binary' } } } },
            ...errors(400, 404, 408, 413, 415) } }
      },
      '/v1/projects/{projectId}/artifacts/{artifactId}/versions/{version}/export.xlsx': {
        parameters: [pathParameter('projectId'), pathParameter('artifactId'),
          { ...pathParameter('version'), schema: Type.Integer({ minimum: 1, maximum: 1_000_000 }) }],
        get: { operationId: 'exportProjectArtifactVersionXlsx', description: 'Renders a bounded, self-contained XLSX workbook from the exact immutable Markdown revision in the authenticated project. Tables become separate worksheets; raw HTML and external link/image resources are omitted, and all values are written as text rather than formulas.',
          responses: { 200: { description: 'XLSX attachment', content: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { schema: { type: 'string', format: 'binary' } } } },
            ...errors(400, 404, 408, 413, 415) } }
      },
      '/v1/projects/{projectId}/artifacts/{artifactId}/versions/{version}/export.pptx': {
        parameters: [pathParameter('projectId'), pathParameter('artifactId'),
          { ...pathParameter('version'), schema: Type.Integer({ minimum: 1, maximum: 1_000_000 }) }],
        get: { operationId: 'exportProjectArtifactVersionPptx', description: 'Renders a bounded, self-contained PowerPoint presentation from the exact immutable Markdown revision in the authenticated project. Active markup, external links and image resources are omitted; the deck contains text-only slide content.',
          responses: { 200: { description: 'PowerPoint attachment', content: { 'application/vnd.openxmlformats-officedocument.presentationml.presentation': { schema: { type: 'string', format: 'binary' } } } },
            ...errors(400, 404, 408, 413, 415) } }
      },
      [`${root}/conversations`]: {
        parameters: projectParams,
        get: { operationId: 'listConversations', parameters: [input('view', 'query', conversationView)], responses: {
          200: response('Active conversations by default; view selects active, archived, trash, or temporary conversations', Type.Object({ conversations: Type.Array(conversation) })), ...errors(400, 404)
        } },
        post: { operationId: 'createConversation', requestBody: jsonBody(createConversationSchema),
          responses: { 201: response('Created conversation or branch', conversation), ...errors(400, 404, 409, 413) } }
      },
      [`${root}/conversations/{conversationId}`]: {
        parameters: [...projectParams, pathParameter('conversationId')],
        patch: { operationId: 'renameConversation', requestBody: jsonBody(renameConversationSchema),
          responses: { 200: response('Renamed conversation', conversation), ...errors(400, 404, 409, 413) } },
        delete: { operationId: 'deleteConversation', description: 'Moves persistent chats to trash for 30-day recovery; temporary chats are immediately purged from the live database. Branch and edit copies are independent chats and must be deleted separately. Database backups, snapshots, and retained WAL pages are outside this live-database cleanup.',
          responses: { 200: response('Moved conversation to trash', conversation), 204: { description: 'Temporary conversation purged from the live database' }, ...errors(404, 409) } }
      },
      [`${root}/conversations/{conversationId}/mode`]: {
        parameters: [...projectParams, pathParameter('conversationId')],
        put: { operationId: 'updateConversationMode', requestBody: jsonBody(updateConversationModeSchema),
          responses: { 200: response('Conversation with persisted mode', conversation), ...errors(400, 404, 409) } }
      },
      [`${root}/conversations/{conversationId}/messages/{messageId}/engineering-task`]: {
        parameters: [...projectParams, pathParameter('conversationId'), pathParameter('messageId')],
        post: { operationId: 'createConversationEngineeringTask', parameters: [input('Idempotency-Key', 'header', taskIdempotencyKeySchema)],
          description: 'Creates an idempotent task linked to a saved user message in an active Engineering-mode conversation. It does not bypass workspace authorization, tool permissions, approval, cancellation or independent verification.',
          responses: { 201: response('Created or replayed linked Engineering task', task), ...errors(400, 404, 409, 413) } }
      },
      [`${root}/conversations/{conversationId}/undelete`]: {
        parameters: [...projectParams, pathParameter('conversationId')],
        post: { operationId: 'undeleteConversation', responses: { 200: response('Restored conversation from trash', conversation), ...errors(404, 409) } }
      },
      [`${root}/conversations/{conversationId}/permanent`]: {
        parameters: [...projectParams, pathParameter('conversationId')],
        delete: { operationId: 'permanentlyDeleteConversation', requestBody: jsonBody(permanentConversationPurgeSchema),
          description: 'Requires confirmId to equal the path conversation ID. A linked task requires its exact ID and revision from purge review. Only terminal tasks with no dependent records and a verified lifecycle-only history are eligible. Other tasks return 409. Independent branch and edit copies remain and must be purged separately. Physical deletion from SQLite backups, snapshots, or retained WAL pages is not guaranteed.',
          responses: { 204: { description: 'Conversation purged from the live database; repeated purge is idempotent' }, ...errors(400, 404, 409, 413) } }
      },
      [`${root}/conversations/{conversationId}/purge-review`]: {
        parameters: [...projectParams, pathParameter('conversationId')],
        get: { operationId: 'reviewConversationPurge', description: 'Reviews a trashed conversation and its linked task before permanent deletion.',
          responses: { 200: response('Scoped purge eligibility and linked task', conversationPurgeReviewSchema), ...errors(404) } }
      },
      [`${root}/conversations/{conversationId}/archive`]: {
        parameters: [...projectParams, pathParameter('conversationId')],
        post: { operationId: 'archiveConversation', responses: { 200: response('Archived conversation', conversation), ...errors(404, 409) } }
      },
      [`${root}/conversations/{conversationId}/restore`]: {
        parameters: [...projectParams, pathParameter('conversationId')],
        post: { operationId: 'restoreConversation', responses: { 200: response('Restored conversation', conversation), ...errors(404, 409) } }
      },
      [`${root}/conversations/search`]: {
        parameters: projectParams,
        get: { operationId: 'searchConversationMessages', description: 'Literal substring search over the most recent 2,000 messages in the selected view; defaults to active and excludes temporary and trashed chats.',
          parameters: [{ ...input('q', 'query', nonblank(120)), required: true }, input('view', 'query', conversationView)],
          responses: { 200: response('Matching message excerpts', Type.Object({
            matches: Type.Array(Type.Object({ messageId: text, conversationId: text, title: text, createdAt: text, excerpt: text }), { maxItems: 30 }),
            truncated: Type.Boolean()
          })), ...errors(400, 404) } }
      },
      [`${root}/conversations/{conversationId}/messages`]: {
        parameters: [...projectParams, pathParameter('conversationId')],
        get: { operationId: 'listMessages', description: 'Supply limit or before for a page. Messages are chronological. Pass nextBefore as before to fetch older messages.',
          parameters: [input('limit', 'query', Type.Integer({ minimum: 1, maximum: 100 })),
            input('before', 'query', nonblank(64))], responses: {
          200: response('Conversation messages', Type.Object({ messages: Type.Array(message), nextBefore: Type.Optional(nullableText) })), ...errors(400, 404)
        } },
        post: { operationId: 'createMessage', description: 'The Idempotency-Key header is required when saving an assistant message with a server-issued citationReceipt or a user message with attachmentIds; retries must reuse the same key, body, and attachment IDs.',
          parameters: [input('Idempotency-Key', 'header', taskIdempotencyKeySchema)],
          requestBody: jsonBody(createMessageSchema),
          responses: { 201: response('Created or previously created message', message), ...errors(400, 404, 409, 410, 413) } }
      },
      [`${root}/conversations/{conversationId}/messages/{messageId}/window`]: {
        parameters: [...projectParams, pathParameter('conversationId'), pathParameter('messageId')],
        get: { operationId: 'getConversationMessageWindow', description: 'Reads a bounded chronological window around a message in the selected active or archived project conversation. Temporary and deleted conversations are excluded. Defaults to active.',
          parameters: [input('view', 'query', Type.Union([Type.Literal('active'), Type.Literal('archived')]))],
          responses: { 200: response('Message window and pagination cursors', Type.Object({ messages: Type.Array(message, { maxItems: 50 }),
            nextBefore: nullableText, nextAfter: nullableText }, { additionalProperties: false })), ...errors(400, 404) } }
      },
      [`${root}/conversations/{conversationId}/messages/after/{messageId}`]: {
        parameters: [...projectParams, pathParameter('conversationId'), pathParameter('messageId')],
        get: { operationId: 'getConversationMessagesAfter', description: 'Reads the next bounded page after a message in the selected active or archived conversation. Temporary and deleted conversations are excluded. Defaults to active.',
          parameters: [input('view', 'query', Type.Union([Type.Literal('active'), Type.Literal('archived')]))],
          responses: { 200: response('Next message page', Type.Object({ messages: Type.Array(message, { maxItems: 50 }), nextAfter: nullableText },
            { additionalProperties: false })), ...errors(400, 404) } }
      },
      [`${root}/conversations/{conversationId}/attachments`]: {
        parameters: [...projectParams, pathParameter('conversationId')],
        post: { operationId: 'createConversationAttachment', description: 'Parses and stores a bounded local attachment. The Idempotency-Key header is required; retries with the same file return the original record.',
          parameters: [{ ...input('Idempotency-Key', 'header', agentAssignmentIdempotencyKeySchema), required: true }],
          requestBody: jsonBody(createConversationAttachmentSchema), responses: {
            201: response('Created attachment', Type.Object({ attachment: attachmentRecord })),
            200: response('Previously created attachment', Type.Object({ attachment: attachmentRecord })), ...errors(400, 404, 409, 413, 415, 422)
          } }
      },
      [`${root}/conversations/{conversationId}/attachments/{attachmentId}`]: {
        parameters: [...projectParams, pathParameter('conversationId'), pathParameter('attachmentId')],
        get: { operationId: 'getConversationAttachment', responses: {
          200: response('Conversation attachment', Type.Object({ attachment: attachmentRecord })), ...errors(404)
        } },
        delete: { operationId: 'deleteConversationAttachment', description: 'Deletes only an unbound attachment owned by this conversation. Bound or branch-shared attachments must first be unbound by purging the referencing conversations.',
          responses: { 204: { description: 'Unbound attachment removed' }, ...errors(404, 409) } }
      },
      [`${root}/conversations/{conversationId}/messages/{messageId}/edit`]: {
        parameters: [...projectParams, pathParameter('conversationId'), pathParameter('messageId')],
        post: { operationId: 'editUserMessage', parameters: [{ ...input('Idempotency-Key', 'header', taskIdempotencyKeySchema), required: true }],
          requestBody: jsonBody(editUserMessageSchema), responses: {
            200: response('Previously created edited-message branch', editedMessage),
            201: response('Created edited-message branch', editedMessage), ...errors(400, 404, 409, 413)
          } }
      },
      [`${root}/conversations/{conversationId}/messages/{messageId}/feedback`]: {
        parameters: [...projectParams, pathParameter('conversationId'), pathParameter('messageId')],
        put: { operationId: 'setAssistantMessageFeedback', description: 'Sets the current vote on a persisted assistant message. Idempotency keys are scoped to this conversation; an exact retry returns its original result even after a later vote.',
          parameters: [{ ...input('Idempotency-Key', 'header', taskIdempotencyKeySchema), required: true }],
          requestBody: jsonBody(setMessageFeedbackSchema), responses: {
            200: response('Current feedback or the original result for an exact retry', messageFeedbackResult),
            ...errors(400, 404, 409)
          } },
        delete: { operationId: 'clearAssistantMessageFeedback', description: 'Clears the current vote. An exact idempotent retry returns the original cleared result.',
          parameters: [{ ...input('Idempotency-Key', 'header', taskIdempotencyKeySchema), required: true }],
          responses: { 200: response('Cleared feedback result', messageFeedbackResult), ...errors(400, 404, 409) } }
      },
      [`${root}/knowledge`]: {
        parameters: projectParams,
        get: { operationId: 'getProjectKnowledgeIndex', responses: {
          200: response('Current local knowledge index', Type.Object({ index: knowledgeIndex })), ...errors(404)
        } },
        delete: { operationId: 'clearProjectKnowledgeIndex', responses: {
          200: response('Whether a stored index was removed', Type.Object({ cleared: Type.Boolean() })), ...errors(404)
        } }
      },
      [`${root}/knowledge/sync`]: {
        parameters: projectParams,
        post: { operationId: 'syncProjectKnowledge', requestBody: jsonBody(knowledgeSyncRequest), responses: {
          200: response('Completed bounded workspace index', Type.Object({ index: knowledgeSyncResult })),
          ...errors(400, 403, 404, 408, 409, 413)
        } }
      },
      [`${root}/knowledge/search`]: {
        parameters: projectParams,
        get: { operationId: 'searchProjectKnowledge', parameters: [input('q', 'query', knowledgeQuerySchema),
          { ...input('mode', 'query', Type.Union([Type.Literal('lexical'), Type.Literal('semantic'), Type.Literal('hybrid')])),
            description: 'Defaults to lexical. Semantic and hybrid require a ready local embedding index. Hybrid fuses verified keyword and meaning results.' }], responses: {
          200: response('Verified current source excerpts', Type.Object({
            results: Type.Array(knowledgeSearchResult, { maxItems: 20 }),
            staleCount: Type.Integer({ minimum: 0 }), needsSync: Type.Boolean()
          })), ...errors(400, 404, 408, 409, 503)
        } }
      },
      [`${root}/knowledge/sources`]: {
        parameters: projectParams,
        get: { operationId: 'listProjectKnowledgeSources', responses: {
          200: response('Up to 100 indexed source metadata records for this project; source contents and workspace roots are excluded', knowledgeSourceList),
          ...errors(404)
        } }
      },
      [`${root}/knowledge/sources/{sourceId}`]: {
        parameters: [...projectParams, { name: 'sourceId', in: 'path', required: true,
          schema: Type.String({ pattern: '^[1-9][0-9]{0,15}$' }) }],
        get: { operationId: 'openProjectKnowledgeSource', parameters: [
          { ...input('sha256', 'query', Type.String({ pattern: '^[a-f0-9]{64}$' })), required: true },
          { ...input('startLine', 'query', Type.Integer({ minimum: 1, maximum: 999_999_999 })),
            description: 'Optional one-based first line. The resolved inclusive range must be ordered and limited to 200 lines; if omitted, the range starts at line 1.' },
          { ...input('endLine', 'query', Type.Integer({ minimum: 1, maximum: 999_999_999 })),
            description: 'Optional one-based last line. It must not be less than the resolved startLine, and the inclusive range is limited to 200 lines; if omitted, the range ends at most 199 lines after startLine.' }
        ], responses: {
          200: response('Verified excerpt from the current indexed source version, without an absolute path', Type.Object({ source: knowledgeSource })),
          ...errors(400, 404, 408, 410)
        } }
      },
      [`${root}/tasks`]: {
        parameters: projectParams,
        get: { operationId: 'listTasks', responses: { 200: response('Project tasks', Type.Object({ tasks: Type.Array(task) })), ...errors(404) } },
        post: { operationId: 'createTask', parameters: [input('Idempotency-Key', 'header', taskIdempotencyKeySchema)],
          requestBody: jsonBody(createTaskSchema), responses: { 201: response('Created or previously created task', task), ...errors(400, 404, 409, 413) } }
      },
      [`${root}/personal-agents`]: {
        parameters: projectParams,
        get: { operationId: 'listPersonalAgents', responses: {
          200: response('Personal-agent profiles for this project', Type.Object({ agents: Type.Array(personalAgent) })), ...errors(404)
        } },
        post: { operationId: 'createPersonalAgent', requestBody: jsonBody(createPersonalAgentSchema), responses: {
          201: response('Created project-scoped personal-agent profile', Type.Object({ agent: personalAgent })), ...errors(400, 404, 413)
        } }
      },
      [`${root}/personal-agent-activity`]: {
        parameters: projectParams,
        get: { operationId: 'listProjectPersonalAgentTaskActivity', description: 'Returns a bounded, project-scoped summary of active personal-agent tasks using their immutable task-time identity snapshot.',
          responses: { 200: response('Current active personal-agent tasks', personalAgentTaskActivityResponse), ...errors(404) } }
      },
      [`${root}/personal-agents/{agentId}`]: {
        parameters: [...projectParams, pathParameter('agentId')],
        get: { operationId: 'getPersonalAgent', responses: {
          200: response('Project-scoped personal-agent profile', Type.Object({ agent: personalAgent })), ...errors(404)
        } },
        patch: { operationId: 'updatePersonalAgent', requestBody: jsonBody(updatePersonalAgentSchema), responses: {
          200: response('Updated project-scoped personal-agent profile and active-task cancellation request result', Type.Object({
            agent: personalAgent, cancellationRequested: Type.Boolean()
          })), ...errors(400, 404, 413)
        } }
      },
      [`${root}/personal-agents/{agentId}/tasks`]: {
        parameters: [...projectParams, pathParameter('agentId')],
        get: { operationId: 'listPersonalAgentTasks', responses: {
          200: response('Durable task history for this personal agent', Type.Object({ tasks: Type.Array(task) })), ...errors(404)
        } },
        post: { operationId: 'createPersonalAgentTask', parameters: [input('Idempotency-Key', 'header', taskIdempotencyKeySchema)],
          requestBody: jsonBody(createTaskSchema), responses: {
            201: response('Created task associated durably with this personal agent', Type.Object({ task })), ...errors(400, 404, 409, 413)
          } }
      },
      [`${root}/personal-agents/{agentId}/schedules`]: {
        parameters: [...projectParams, pathParameter('agentId')],
        get: { operationId: 'listPersonalAgentSchedules', responses: {
          200: response('One-time and recurring schedules with occurrence summaries for this personal agent', personalAgentScheduleList), ...errors(404)
        } },
        post: { operationId: 'createPersonalAgentSchedule', description: 'Creates an idempotent schedule in an IANA time zone. Recurrence supports daily or weekly with ISO weekdays Monday=1 through Sunday=7; localDateTime is an inclusive start boundary and the first weekly occurrence moves to the next selected weekday when needed. Each DST spring-forward gap is recorded as skipped without inventing a replacement time. Recurring schedules require an explicit earlier/later choice for fall-back overlaps. run_once creates at most one task for the due occurrence and records later missed dates as coalesced; skip records overdue dates without creating tasks. Background permission is a separate explicit per-schedule grant and requires a local-only agent.',
          parameters: [{ ...input('Idempotency-Key', 'header', taskIdempotencyKeySchema), required: true }],
          requestBody: jsonBody(createPersonalAgentScheduleSchema), responses: {
            201: response('Created personal-agent schedule', Type.Object({ schedule: personalAgentSchedule })),
            200: response('Previously created idempotent schedule', Type.Object({ schedule: personalAgentSchedule })),
            ...errors(400, 404, 409, 413)
          } }
      },
      [`${root}/personal-agents/{agentId}/schedules/{scheduleId}`]: {
        parameters: [...projectParams, pathParameter('agentId'), pathParameter('scheduleId')],
        delete: { operationId: 'disablePersonalAgentSchedule', description: 'Disables a scheduled one-time or recurring schedule. Already created occurrence tasks and their history remain available; manage queued tasks in task history.',
          responses: { 200: response('Disabled personal-agent schedule', Type.Object({ schedule: personalAgentSchedule })), ...errors(404, 409) } }
      },
      [`${root}/personal-agents/{agentId}/schedules/{scheduleId}/occurrences`]: {
        parameters: [...projectParams, pathParameter('agentId'), pathParameter('scheduleId')],
        get: { operationId: 'listPersonalAgentScheduleOccurrences', parameters: [{ name: 'before', in: 'query', required: false,
          schema: Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$' }) }],
          responses: { 200: response('Recent recorded schedule occurrences with an exclusive continuation cursor', personalAgentScheduleOccurrenceList), ...errors(400, 404) } }
      },
      [`${root}/personal-agents/{agentId}/event-triggers`]: {
        parameters: [...projectParams, pathParameter('agentId')],
        get: { operationId: 'listPersonalAgentEventTriggers', responses: {
          200: response('Project-scoped event triggers for a personal agent', personalAgentEventTriggerList), ...errors(404)
        } },
        post: { operationId: 'createPersonalAgentEventTrigger', description: 'Creates an idempotent project-scoped trigger that watches only the selected project event type. Unattended background execution requires a separate explicit grant and a local-only agent. Notification quiet hours use the saved IANA time zone.',
          parameters: [{ ...input('Idempotency-Key', 'header', taskIdempotencyKeySchema), required: true }],
          requestBody: jsonBody(createPersonalAgentEventTriggerSchema), responses: {
            201: response('Created personal-agent event trigger', Type.Object({ trigger: personalAgentEventTrigger })),
            200: response('Previously created idempotent trigger', Type.Object({ trigger: personalAgentEventTrigger })),
            ...errors(400, 404, 409, 413)
          } }
      },
      [`${root}/personal-agents/{agentId}/event-triggers/{triggerId}/fires`]: {
        parameters: [...projectParams, pathParameter('agentId'), pathParameter('triggerId')],
        get: { operationId: 'listPersonalAgentTriggerFires', parameters: [{ name: 'before', in: 'query', required: false,
          schema: Type.Integer({ minimum: 1 }) }], responses: {
          200: response('Project-scoped trigger firing history, excluding temporary and deleted conversations', personalAgentTriggerFireList), ...errors(400, 404) } }
      },
      [`${root}/personal-agents/{agentId}/event-triggers/{triggerId}`]: {
        parameters: [...projectParams, pathParameter('agentId'), pathParameter('triggerId')],
        patch: { operationId: 'updatePersonalAgentTriggerNotifications', description: 'Changes notification settings for an enabled trigger. Suppressed notifications are never replayed.',
          requestBody: jsonBody(personalAgentTriggerNotificationsSchema), responses: { 200: response('Updated trigger', Type.Object({ trigger: personalAgentEventTrigger })), ...errors(400, 404, 409) } },
        delete: { operationId: 'revokePersonalAgentEventTrigger', description: 'Immediately revokes a trigger, suppresses pending notifications, cancels unstarted triggered tasks and removes their background authorization.',
          responses: { 200: response('Revoked personal-agent event trigger', Type.Object({ trigger: personalAgentEventTrigger, cancellationRequested: Type.Boolean() })), ...errors(404) } }
      },
      [`${root}/personal-agents/{agentId}/tasks/{taskId}/background`]: {
        parameters: [...projectParams, pathParameter('agentId'), pathParameter('taskId')],
        patch: { operationId: 'setPersonalAgentTaskBackgroundAuthorization', description: 'Grants or revokes background execution for this exact queued, local-only personal-agent task. This grant does not enable the global daemon.',
          requestBody: jsonBody(setPersonalAgentTaskBackgroundSchema), responses: {
            200: response('Task and cancellation status after changing the per-task background grant', Type.Object({ task, cancellationRequested: Type.Boolean() })),
            ...errors(400, 404, 409)
          } }
      },
      [`${root}/inbox`]: {
        parameters: projectParams,
        get: { operationId: 'listProjectInbox', description: 'Returns project-scoped tasks awaiting independent verification, uncertain tool effects whose latest finding is inconclusive or absent, pending and approved patch proposals (including expired proposals) and in-progress patch mutations requiring reconciliation, independently verified completed-task reports, delivered personal-agent follow-up notifications, and persistent agent clarification questions with their human response state.',
          responses: { 200: response('Current reviews, agent clarification questions, reports and delivered notifications', projectInboxResponse), ...errors(404) } }
      },
      [`${root}/inbox/notifications/{eventId}/local-receipt`]: {
        parameters: [...projectParams, pathParameter('eventId')],
        post: { operationId: 'saveNotificationLocalReceipt', description: 'Explicitly save a metadata-only notification receipt in the managed private local spool. Exact retries reconcile a previously linked receipt. No task content or user-selected path is written.',
          requestBody: jsonBody(Type.Object({ confirmLocalSave: Type.Literal(true) }, { additionalProperties: false })),
          responses: { 200: response('Local receipt outcome', Type.Object({ state: Type.Union([Type.Literal('delivered'), Type.Literal('conflict')]) })),
            ...errors(400, 404, 409, 503) } }
      },
      [`${root}/inbox/notifications/{eventId}/local-receipt/cleanup`]: {
        parameters: [...projectParams, pathParameter('eventId')],
        post: { operationId: 'cleanNotificationLocalReceipt', description: 'Explicitly remove only an exact hash-matching managed receipt. Conflicting files are preserved. Can also retry cleanup for an orphan listed by the system endpoint.',
          requestBody: jsonBody(Type.Object({ confirmLocalCleanup: Type.Literal(true) }, { additionalProperties: false })),
          responses: { 200: response('Cleanup outcome', Type.Object({ state: Type.Union([Type.Literal('pending'), Type.Literal('cleaned'), Type.Literal('conflict')]) })),
            ...errors(400, 404, 409, 503) } }
      },
      '/v1/system/notification-receipts/orphans': { get: { operationId: 'listOrphanNotificationReceipts',
        description: 'Lists up to 100 orphaned managed receipt cleanup records, without paths or content.',
        responses: { 200: response('Orphaned receipt metadata', Type.Object({ receipts: Type.Array(Type.Object({ projectId: text,
          eventId: text, state: Type.Union([Type.Literal('pending'), Type.Literal('cleaned'), Type.Literal('conflict')]) }), { maxItems: 100 }) })) } } },
      [taskQuestionAnswerPath]: {
        parameters: [...taskParams, pathParameter('questionId')],
        post: { operationId: 'answerTaskQuestion', description: 'Stores one bounded human response for the exact open question and project task, then returns that task to the queue. The answer is supplied only to a later exact-task run as untrusted user context.',
          parameters: [{ ...input('Idempotency-Key', 'header', taskIdempotencyKeySchema), required: true }],
          requestBody: jsonBody(taskQuestionAnswerSchema),
          responses: { 200: response('Saved answer and queued exact task', Type.Object({ question: agentQuestionResponseSchema, task, replayed: Type.Boolean() })),
            ...errors(400, 404, 409) } }
      },
      [taskQuestionDismissPath]: {
        parameters: [...taskParams, pathParameter('questionId')],
        post: { operationId: 'dismissTaskQuestion', description: 'Dismisses the exact open question and blocks its waiting task without supplying an answer or resuming execution.',
          requestBody: jsonBody(taskQuestionDismissSchema),
          responses: { 200: response('Dismissed question and blocked exact task', Type.Object({ question: agentQuestionResponseSchema, task, replayed: Type.Boolean() })),
            ...errors(400, 404, 409) } }
      },
      [taskPath]: {
        parameters: taskParams,
        get: { operationId: 'getTask', responses: { 200: response('Task', task), ...errors(404) } }
      },
      [`${taskPath}/plan`]: {
        parameters: taskParams,
        get: { operationId: 'getTaskPlan', responses: { 200: response('Current plan or null', taskPlanResponse), ...errors(404) } },
        put: { operationId: 'saveTaskPlan', description: 'Revision zero creates the first plan. Later writes must match the current revision.',
          requestBody: jsonBody(taskPlanUpdateSchema),
          responses: { 200: response('Saved plan revision', taskPlanResponse), ...errors(400, 404, 409, 413) } }
      },
      [`${taskPath}/assignments`]: {
        parameters: taskParams,
        get: { operationId: 'listAgentAssignments', responses: { 200: response('Bounded specialist assignments and child task states', agentAssignmentList), ...errors(404) } },
        post: { operationId: 'createAgentAssignment', description: 'Creates one durable, depth-one specialist task. Assignment roles do not grant additional permissions; child work runs through the normal task harness and its approval policy.',
          parameters: [{ ...input('Idempotency-Key', 'header', taskIdempotencyKeySchema), required: true }],
          requestBody: jsonBody(agentAssignmentCreateSchema), responses: { 201: response('Created bounded specialist assignment', agentAssignmentCreateResponse),
            200: response('Previously created specialist assignment', agentAssignmentCreateResponse), ...errors(400, 404, 409, 413) } }
      },
      [`${taskPath}/assignments/{assignmentId}/retry`]: {
        parameters: [...taskParams, pathParameter('assignmentId')],
        post: { operationId: 'retryAgentAssignment', description: 'Starts a fresh bounded attempt for a rejected specialist result while retaining prior reports and clearing stale workspace completion evidence.',
          responses: { 200: response('Specialist assignment queued for a fresh attempt', agentAssignmentRetryResponse), ...errors(404, 409) } }
      },
      [`${taskPath}/assignments/conflicts/{claimKey}/disposition`]: {
        parameters: [...taskParams, pathParameter('claimKey')],
        post: { operationId: 'reviewAgentAssignmentConflict', description: 'Records an authenticated human selection or keep-unresolved decision for the exact current conflict snapshot. A selected specialist report remains unverified and a changed report snapshot invalidates this disposition.',
          parameters: [{ ...input('Idempotency-Key', 'header', taskIdempotencyKeySchema), required: true }],
          requestBody: jsonBody(agentAssignmentConflictReviewSchema),
          responses: { 200: response('Persisted conflict disposition with specialist claims still unverified', agentAssignmentConflictReviewResponse),
            ...errors(400, 404, 409) } }
      },
      [`${taskPath}/supervisor-runs`]: {
        parameters: taskParams,
        get: { operationId: 'listAgentSupervisorRuns', responses: {
          200: response('Durable supervisor runs and child states', Type.Object({ runs: Type.Array(agentSupervisorRunSchema, { maxItems: 10 }) })), ...errors(404)
        } },
        post: { operationId: 'startAgentSupervisorRun', description: 'Starts queued depth-one specialist assignments with a server-enforced concurrency limit of two and a twenty-minute deadline. Requires an available local model that advertises tool calling. Children run local-only without parent transcript, workspace, plugin, MCP, or approval context. Each task remains subject to independent review.',
          parameters: [{ ...input('Idempotency-Key', 'header', agentSupervisorRunIdempotencyKeySchema), required: true }],
          responses: { 202: response('Supervisor run accepted for background execution', Type.Object({ run: agentSupervisorRunSchema, created: Type.Boolean() })), ...errors(400, 404, 409, 503) } }
      },
      [`${taskPath}/supervisor-runs/{runId}`]: {
        parameters: [...taskParams, pathParameter('runId')],
        get: { operationId: 'getAgentSupervisorRun', responses: {
          200: response('Durable supervisor run state', Type.Object({ run: agentSupervisorRunSchema })), ...errors(404)
        } }
      },
      [`${taskPath}/supervisor-runs/{runId}/cancel`]: {
        parameters: [...taskParams, pathParameter('runId')],
        post: { operationId: 'cancelAgentSupervisorRun', description: 'Stops scheduling queued children and signals active children. The parent task is not cancelled by this operation.',
          responses: { 200: response('Durable cancellation request state', Type.Object({ run: agentSupervisorRunSchema, cancellationRequested: Type.Boolean() })), ...errors(404, 503) } }
      },
      [`${taskPath}/supervisor-runs/{runId}/children/{assignmentId}/retry`]: {
        parameters: [...taskParams, pathParameter('runId'), pathParameter('assignmentId')],
        post: { operationId: 'retryFailedAgentSupervisorChild', description: 'Retries one failed child from a settled supervisor run in a fresh run containing only that child. The service rejects active leases, pending or uncertain effects, stale plans, unsafe workspace bindings, and exhausted attempt budgets. Prior reports and run state remain available; interrupted work is never replayed automatically.',
          parameters: [{ ...input('Idempotency-Key', 'header', agentSupervisorRunIdempotencyKeySchema), required: true }],
          responses: { 202: response('One-child retry accepted in a fresh supervisor run', Type.Object({ run: agentSupervisorRunSchema, created: Type.Boolean() })), ...errors(400, 404, 409, 503) } }
      },
      [`${taskPath}/supervisor-runs/{runId}/recovery`]: {
        parameters: [...taskParams, pathParameter('runId')],
        get: { operationId: 'previewAgentSupervisorParentRecovery', description: 'Returns a fingerprint for a bounded parent-recovery packet when all child tasks are settled and at least one failed. The preview exposes no report text.',
          responses: { 200: response('Parent-recovery eligibility and current fingerprint', agentSupervisorRecoveryPreviewSchema), ...errors(404) } },
        post: { operationId: 'prepareAgentSupervisorParentRecovery', description: 'Persists the current report, child-state, conflict-review and parent-plan snapshot as an approved, fingerprint-bound, one-use packet. The next exact parent task run can consume it only in local-only native mode.',
          parameters: [{ ...input('Idempotency-Key', 'header', agentSupervisorRunIdempotencyKeySchema), required: true }],
          requestBody: jsonBody(agentSupervisorRecoveryPrepareSchema),
          responses: { 201: response('Approved one-use parent-recovery packet metadata', agentSupervisorRecoveryPreparedSchema),
            200: response('Idempotent replay of approved packet metadata', agentSupervisorRecoveryPreparedSchema), ...errors(400, 404, 409) } }
      },
      [`${taskPath}/supervisor-runs/{runId}/synthesis`]: {
        parameters: [...taskParams, pathParameter('runId')],
        get: { operationId: 'previewAgentSupervisorSynthesis', description: 'Returns eligibility and the current evidence fingerprint for a structured synthesis of a settled successful specialist run. The preview contains no report text.',
          responses: { 200: response('Synthesis eligibility, fingerprint, and current saved draft', agentSupervisorSynthesisViewSchema), ...errors(404) } },
        post: { operationId: 'synthesizeAgentSupervisorReports', description: 'Runs one local-only, no-tools structured synthesis over the current settled child reports. Every finding must reference known report IDs, unresolved conflict keys are preserved by the server, and the result remains unverified.',
          parameters: [{ ...input('Idempotency-Key', 'header', agentSupervisorRunIdempotencyKeySchema), required: true }],
          requestBody: jsonBody(agentSupervisorSynthesisPrepareSchema),
          responses: { 201: response('Persisted structured synthesis draft', agentSupervisorSynthesisRecordSchema),
            200: response('Existing idempotent synthesis draft', agentSupervisorSynthesisRecordSchema), ...errors(400, 404, 409, 502, 503) } }
      },
      [`${root}/tasks/run-next`]: {
        parameters: projectParams,
        post: { operationId: 'runNextTask', description: 'With taskId, claims only that queued task; without taskId, claims the oldest queued task. Recovery or synthesis packet IDs are accepted only for an exact local-only native parent run and are bound to its task lease. browserUrl enables one isolated loopback-only page for an exact local-only native task. browserScreenshotConsent explicitly permits one bounded in-memory screenshot to be analyzed by a local Ollama vision model; screenshot bytes are never sent to cloud or stored in events/effects. browserAction is one explicit user-reviewed same-origin form POST, main-frame link navigation, or file download from an observed link. Downloads use a bounded direct CDP response stream and a short-lived authenticated one-use file handoff; content and URLs are not written to task history or model context. browserUpload is one user-selected bounded file submitted through an exact reviewed file input and multipart form to the same loopback origin. The runtime validates observed DOM identity and destination, keeps file bytes out of events/effects and model context, stages the file only for the action, and never exposes browser write/upload tools to the model.', requestBody: { ...jsonBody(runTaskSchema), required: false },
          responses: { 200: response('Task after execution', task), ...errors(400, 403, 404, 409, 413, 503) } }
      },
      [`${taskPath}/browser-downloads/{downloadId}`]: {
        parameters: [...taskParams, pathParameter('downloadId')],
        get: { operationId: 'consumeBrowserDownload', description: 'Consumes a short-lived, one-use file handoff created by one reviewed local browser download. Access is authenticated and bound to the exact project and task. Bytes are not persisted in SQLite, events, effects, or model context.',
          responses: { 200: { description: 'Downloaded file bytes', content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } },
            ...errors(404) } }
      },
      [`${taskPath}/workspace/files`]: {
        parameters: [...taskParams, { ...input('path', 'query', workspaceBrowserPathSchema), description: 'Optional slash-separated path within the selected task workspace; omitted or empty selects its root.' }],
        get: { operationId: 'listTaskWorkspaceDirectory', description: 'Returns a bounded, authenticated directory page from the exact workspace identity bound to this project task. Private/ignored entries and reparse points are omitted; absolute roots are never returned.',
          responses: { 200: response('Bounded workspace directory page', workspaceBrowserDirectoryPage), ...errors(400, 403, 404, 408, 409, 502, 503) } }
      },
      [`${taskPath}/workspace/search`]: {
        parameters: [...taskParams, { ...input('q', 'query', Type.String({ minLength: 1, maxLength: 200 })), required: true }],
        get: { operationId: 'searchTaskWorkspace', description: 'Searches a bounded number of text files through the selected task workspace capability. Likely secrets and private paths are withheld.',
          responses: { 200: response('Bounded workspace search results', workspaceBrowserSearch), ...errors(400, 403, 404, 408, 409, 502, 503) } }
      },
      [`${taskPath}/workspace/file`]: {
        parameters: [...taskParams, { ...input('path', 'query', Type.String({ minLength: 1, maxLength: 1000 })), required: true }],
        get: { operationId: 'readTaskWorkspaceTextFile', description: 'Reads at most 64 KiB of a supported UTF-8 text file in the exact task workspace. Binary, private, secret-like and unsupported files are refused; the response includes a SHA-256 version.',
          responses: { 200: response('Safe workspace text preview and current hash', workspaceBrowserFile), ...errors(400, 403, 404, 408, 409, 413, 415, 502, 503) } }
      },
      [`${taskPath}/workspace/patch-proposals`]: {
        parameters: taskParams,
        post: { operationId: 'createTaskWorkspacePatchProposal', description: 'Stores a user-edited replacement as a pending exact-hash patch proposal for a running task. It does not write the workspace; separate approval and apply operations remain required.',
          requestBody: jsonBody(workspacePatchProposalInputSchema),
          responses: { 201: response('Pending reviewed patch proposal', Type.Object({ id: text,
            originalSha256: Type.String({ pattern: '^[a-f0-9]{64}$' }), updatedSha256: Type.String({ pattern: '^[a-f0-9]{64}$' }) }, { additionalProperties: false })),
            ...errors(400, 403, 404, 408, 409, 413, 415, 503) } }
      },
      [`${taskPath}/transition`]: {
        parameters: taskParams,
        post: { operationId: 'transitionTask', description: 'Queued tasks may be paused and resumed with revision-checked transitions. Running tasks cannot be paused safely and must use cancellation. Completion uses the independent verification endpoint.',
          requestBody: jsonBody(transitionTaskSchema),
          responses: { 200: response('Updated task', task), ...errors(400, 404, 409, 413) } }
      },
      [`${taskPath}/workspace-verification-receipt`]: {
        parameters: taskParams,
        get: { operationId: 'getTaskWorkspaceVerificationReceipt', description: 'Returns the historical workspace verification attestation for this project task. It does not establish current filesystem freshness.',
          responses: { 200: response('Historical workspace verification receipt', workspaceVerificationReceiptSchema), ...errors(404) } } },
      [`${taskPath}/workspace-verification-freshness`]: {
        parameters: taskParams,
        get: { operationId: 'inspectTaskWorkspaceVerificationFreshness', description: 'Compares bounded current runner inputs with the historical receipt. The observation is non-atomic and does not execute tests.',
          responses: { 200: response('Current input observation', workspaceVerificationFreshnessSchema), ...errors(404, 408, 409, 429, 503) } } },
      [`${taskPath}/verify`]: {
        parameters: taskParams,
        post: { operationId: 'verifyTask', description: 'Re-reads and hash-checks the task workspace claims. For an unbound personal-agent report only, manualReviewDecision records the user’s explicit approve or request-more-work decision and evidence note; it cannot complete workspace-bound, specialist-assignment, or supervisor-managed tasks.', requestBody: jsonBody(verifyTaskSchema),
          responses: { 200: response('Task after independent verification', task), ...errors(400, 404, 409, 413, 503) } }
      },
      [`${taskPath}/cancel-run`]: {
        parameters: taskParams,
        post: { operationId: 'cancelTaskRun', responses: {
          200: response('Cancellation request result', Type.Object({ cancellationRequested: Type.Boolean(), task: Type.Optional(task) })),
          ...errors(404, 503)
        } }
      },
      [effectsPath]: {
        parameters: taskParams,
        get: { operationId: 'listUnresolvedTaskEffects', responses: {
          200: response('Unresolved effects and review findings', Type.Object({ effects: Type.Array(effect, { maxItems: 100 }), truncated: Type.Boolean() })),
          ...errors(404)
        } }
      },
      [`${effectsPath}/{effectId}/review`]: {
        parameters: [...taskParams, pathParameter('effectId')],
        put: { operationId: 'reviewUncertainTaskEffect', requestBody: jsonBody(effectReviewSchema),
          responses: { 200: response('Recorded finding', effectReviewSchema), ...errors(400, 404, 409, 413) } }
      },

    }
  };
}
