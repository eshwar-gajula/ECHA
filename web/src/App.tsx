import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type CSSProperties } from 'react';
import { safeModelProvenance } from './model-provenance';
import { developerNewFileDrafts } from './ui/developer-new-file-drafts';
import { developerFileDraftStore } from './ui/developer-file-draft-store';
import { ComposerSendPreferences, composerShortcutHint, MessageDraftInput, readComposerSendMode, saveComposerSendMode, type ComposerSendMode } from './ui/message-draft-input';
import { useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Code2, FolderKanban, Home, MessageSquare, PanelLeftClose, PanelLeftOpen, PanelRightOpen, Plus, FileText, FolderSync, Paperclip, Search, ThumbsDown, ThumbsUp, Trash2, X } from 'lucide-react';
import { readSidebarCollapsed, saveSidebarCollapsed, WORKSPACE_SIDEBAR_STORAGE_KEY } from './ui/workspace-sidebar-preference';
import { WorkspaceNavigation, workspaceNavigation as workspaceNavItems } from './ui/workspace-navigation';
import { NotificationReceiptSettings } from './ui/notification-receipt-settings';
import { ApiError, createApi, effectiveTaskExecutionEngine, MAX_ENGINEERING_TASK_CHARACTERS, MAX_VISION_IMAGES, MAX_VISION_TOTAL_BYTES, safeMessageCitations, safeCitationReceipt, taskExecutionRequiresModel } from './api';
import { saveAssistantMessage } from './assistant-message-save';
import type { AttachmentSummary, BrowserAction, BrowserUploadRequest, CodexAppServerStatus, Conversation, ConversationMode, ConversationView, DocumentReference, KnowledgeIndex, KnowledgeSearchResult, KnowledgeSource, LocalVisionModel, McpTool, MemoryCaptureStatus, MemoryItem, MemorySettings, Message, MessageCitation, MessageFeedbackRating, Model, ParsedDocument, PersonalAgentSchedule, PluginCatalogEntry, PluginPermission, PluginSkill, Privacy, Probe, Project, ProjectArtifactMetadata, ProjectEvent, ProjectInboxItem, ProjectInstructions, ProjectPlugin, ReasoningEffort, StoredAttachment, Task, TaskExecutionEngine, TerminalSession, TerminalSessionSummary } from './api';
import { MAX_ATTACHMENT_UPLOAD_BYTES, MAX_DOCUMENT_UPLOAD_BYTES } from './api';
import { canCommitProjectInstructionsCache, decideProjectInstructionsNavigation, shouldGuardProjectInstructionsUnload } from './project-instructions-guards';
import { agentRunActivityQueryOptions, personalAgentActivityQueryOptions, personalAgentDaemonQueryOptions, personalAgentSchedulesQueryOptions, personalAgentsQueryOptions, projectArtifactsQueryOptions, projectConversationsQueryOptions, projectEventHistoryQueryOptions, projectInboxQueryOptions, projectInstructionsQueryOptions, projectKnowledgeSourcesQueryOptions, projectTasksQueryOptions, projectsQueryOptions, queryKeys, recentProjectEventsQueryOptions, updateQueryList } from './query';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { KnowledgeSearchControls, semanticKnowledgeKey, type KnowledgeSearchMode } from './ui/knowledge-search-controls';
import { knowledgeIndexChanged, knowledgeRefreshChanged } from './ui/knowledge-index-events';
import { KnowledgeSearchFeedback } from './ui/knowledge-search-feedback';
import { KnowledgeRefreshControls } from './ui/knowledge-refresh-controls';
import { PluginScopeConfirmation } from './ui/plugin-scope-confirmation';
import { CloudProcessingDisclosure } from './ui/cloud-processing-disclosure';
import { CommandPalette, type CommandPaletteHandle } from './ui/command-palette';
import { JumpToLatest, useConversationViewport } from './ui/conversation-viewport';
import { ChatSidePanel, PanelDivider } from './ui/chat-side-panel';
import { readPanelPercent, savePanelPercent } from './ui/chat-panel-preferences';
import { ConversationSearch } from './ui/conversation-search';
import { ConversationExport } from './ui/conversation-export';
import { VirtualConversationList, type ConversationListHandle } from './ui/virtual-conversation-list';
import { ConversationAnnouncements } from './ui/conversation-announcements';
import { MessageCopy } from './ui/message-copy';
import { createFrameCoalescedTextSink } from './ui/frame-coalesced-text';
import { createStreamingResponseStore } from './ui/streaming-response-store';
import { createWorkspaceNavigationStore, startupWorkspaceView, useWorkspaceNavigation, type PrimaryView } from './workspace-navigation-store';
import { useConversationDraft } from './conversation-drafts';
import { useHomeTaskDraft } from './home-task-drafts';
import { workspaceConnectionLabels, workspaceConnectionStatus } from './workspace-connection-status';
import { inboxAttentionCount } from './ui/workspace-navigation-counts';
import { personalAgentPresence } from './ui/personal-agent-presence';
import { createTaskCreationKeys } from './task-creation-keys';
import { useTaskReviewRecovery } from './use-task-review-recovery';
import { TaskPatchReviews } from './ui/task-patch-reviews';
import type { ActivityCenterProps, ActivityInboxItem, ActivityStreamStatus } from './ui/activity-center';
import { HomeWorkspace } from './ui/home-workspace';
import { ModelRoutingObservations } from './ui/model-routing-observations';
import { ModelCapabilityPanel } from './ui/model-capability-check';
import { ThemeControl } from './ui/theme-control';
import type { TasksWorkspaceProps } from './ui/tasks-workspace';
import type { VoiceTaskReviewProps } from './ui/voice-task-review';
import { DeveloperFollowUp } from './ui/developer-follow-up';
import { advanceProjectScope, matchesProjectScope, type ProjectScopeVersion } from './project-scope';
import { createMemoryListRequests } from './ui/memory-list-requests';
import { ProjectEventCursor } from './project-event-cursor';
import { projectActivityPages } from './project-activity-pages';
import { isProjectEvent } from './project-event-validation';
import { ProjectStreamRetry } from './project-stream-retry';
import { modelSelectionKey, projectModelPreferenceQueryOptions, selectProjectModel } from './project-model-preference';
import { projectRepositoryBindingQueryOptions } from './project-repository-binding';
import { ProjectModelPreferenceControl } from './ui/project-model-preference-control';
import type { GenerativeUIAction } from './ui/generative-ui.js';
import { parseTerminalObjectIds } from './terminal-object-input';
import { PatchProposalVerification } from './ui/patch-proposal-verification';

const personalViews = new Set<PrimaryView>(['home', 'activity', 'tasks', 'projects', 'memory', 'artifacts', 'apps', 'inbox', 'agents', 'developer', 'settings']);

function inboxItemForActivity(item: ProjectInboxItem): ActivityInboxItem {
  const description = item.kind === 'task-review' ? item.reviewMode === 'personal-agent-report'
    ? 'ECHA has prepared a report. Review the recorded result, then approve it or request more work.'
    : item.reviewMode === 'specialist-assignment' ? 'Review the specialist report and its evidence in the task details.'
      : item.reviewMode === 'managed-review' ? 'Review the coordinated agent run and its evidence before deciding.'
        : 'Re-check the saved workspace evidence before completing this task.'
    : item.kind === 'tool-effect-review' ? item.deliveryAttempts > 0
      ? `Review the uncertain ${item.toolId} side effect after ${item.deliveryAttempts} dispatch attempt${item.deliveryAttempts === 1 ? '' : 's'}; confirm what happened before retrying.`
      : `No ${item.toolId} side-effect dispatch is recorded. Review its outcome before retrying.`
      : item.kind === 'patch-review' ? `Review the proposed change to ${item.path}. The proposal contains hash-bound content.`
        : item.kind === 'verified-report' ? item.evidence.slice(0, 500)
          : item.kind === 'agent-question' ? 'ECHA is waiting for your answer before this task can continue.'
            : `${item.agentName} created a follow-up task after a ${item.eventType === 'task.failed' ? 'task failure' : 'blocked task'} notification.`;
  return { id: item.id, kind: item.kind, title: item.title, description, projectId: undefined, taskId: item.taskId,
    ...(item.kind === 'task-review' ? { reviewMode: item.reviewMode } : {}),
    ...(item.kind === 'agent-question' ? { question: item.question, answer: item.answer, revision: item.revision, answeredAt: item.answeredAt } : {}),
    ...(item.kind === 'personal-agent-notification' ? { localReceiptState: item.localReceiptState } : {}),
    createdAt: item.kind === 'patch-review' || item.kind === 'personal-agent-notification' || item.kind === 'agent-question' ? item.createdAt : item.updatedAt,
    state: item.kind === 'task-review' || item.kind === 'tool-effect-review' || item.kind === 'patch-review' ? 'pending'
      : item.kind === 'agent-question' ? item.state
        : item.kind === 'verified-report' ? 'completed' : 'notification', actionable: true };
}

const MarkdownRenderer = lazy(() => import('./ui/markdown-view').then(module => ({ default: module.MarkdownRenderer })));
const LazyActivityCenter = lazy(() => import('./ui/activity-center').then(module => ({ default: module.ActivityCenter })));
const LazyTasksWorkspace = lazy(() => import('./ui/tasks-workspace').then(module => ({ default: module.TasksWorkspace })));
const LazyVoiceTaskReview = lazy(() => import('./ui/voice-task-review').then(module => ({ default: module.VoiceTaskReview })));
const LazyTerminalOutput = lazy(() => import('./ui/terminal-output').then(module => ({ default: module.TerminalOutput })));
// Voice and media controls load when their workspace is opened.
const LocalSpeechOutput = lazy(() => import('./ui/local-speech-output').then(module => ({ default: module.LocalSpeechOutput })));
const PushToTalk = lazy(() => import('./ui/push-to-talk').then(module => ({ default: module.PushToTalk })));
const WakePhraseListener = lazy(() => import('./ui/wake-phrase-listener').then(module => ({ default: module.WakePhraseListener })));
const OpenAIRealtimeVoice = lazy(() => import('./ui/openai-realtime-voice').then(module => ({ default: module.OpenAIRealtimeVoicePanel })));
const AudioTranscriptionImport = lazy(() => import('./ui/audio-transcription-import').then(module => ({ default: module.AudioTranscriptionImport })));
const MediaCapture = lazy(() => import('./ui/media-capture').then(module => ({ default: module.MediaCapture })));
const VideoFrameCapture = lazy(() => import('./ui/video-frame-capture').then(module => ({ default: module.VideoFrameCapture })));
const ProjectImageAttachmentPicker = lazy(() => import('./ui/project-image-attachment-picker').then(module => ({ default: module.ProjectImageAttachmentPicker })));
const ProjectArtifactActions = lazy(() => import('./ui/project-artifact-actions').then(module => ({ default: module.ProjectArtifactActions })));
// Load secondary workspaces when opened so the conversation and Home can start independently.
const ProjectsWorkspace = lazy(() => import('./ui/projects-workspace').then(module => ({ default: module.ProjectsWorkspace })));
const MemoryWorkspace = lazy(() => import('./ui/memory-workspace').then(module => ({ default: module.MemoryWorkspace })));
const AppsWorkspace = lazy(() => import('./ui/apps-workspace').then(module => ({ default: module.AppsWorkspace })));
const PersonalAgentsWorkspace = lazy(() => import('./ui/personal-agents-workspace').then(module => ({ default: module.PersonalAgentsWorkspace })));
const ArtifactsWorkspace = lazy(() => import('./ui/artifacts-workspace').then(module => ({ default: module.ArtifactsWorkspace })));
const DeveloperWorkspace = lazy(() => import('./ui/developer-workspace').then(module => ({ default: module.DeveloperWorkspace })));
const RemoteWorkersPanel = lazy(() => import('./ui/remote-workers-panel').then(module => ({ default: module.RemoteWorkersPanel })));
const DeveloperFilesPanel = lazy(() => import('./ui/developer-files').then(module => ({ default: module.DeveloperFilesPanel })));
const PluginSettings = lazy(() => import('./ui/plugin-settings').then(module => ({ default: module.PluginSettings })));
const WindowsUiaPanel = lazy(() => import('./ui/windows-uia-panel').then(module => ({ default: module.WindowsUiaPanel })));
const DiagnosticsControl = lazy(() => import('./ui/diagnostics-control').then(module => ({ default: module.DiagnosticsControl })));
const LazyTaskPlanPanel = lazy(() => import('./ui/task-plan').then(module => ({ default: module.TaskPlanPanel })));
const LazyAgentAssignmentsPanel = lazy(() => import('./ui/agent-assignments').then(module => ({ default: module.AgentAssignmentsPanel })));
const LazyTaskEffects = lazy(() => import('./ui/task-effects').then(module => ({ default: module.TaskEffects })));
const LazyModelCatalogDetails = lazy(() => import('./ui/model-catalog-details').then(module => ({ default: module.ModelCatalogDetails })));
function WorkspaceLoading() { return <p className="help-text" role="status">Loading workspace…</p>; }
function ActivityCenter(props: ActivityCenterProps) {
  return <Suspense fallback={<WorkspaceLoading />}><LazyActivityCenter {...props} /></Suspense>;
}
function TasksWorkspace(props: TasksWorkspaceProps) {
  return <Suspense fallback={<WorkspaceLoading />}><LazyTasksWorkspace {...props} /></Suspense>;
}
function VoiceTaskReview(props: VoiceTaskReviewProps) {
  return <Suspense fallback={<WorkspaceLoading />}><LazyVoiceTaskReview {...props} /></Suspense>;
}
function TerminalOutput(props: ComponentProps<typeof LazyTerminalOutput>) {
  return <Suspense fallback={<p className="help-text" role="status">Loading terminal output…</p>}><LazyTerminalOutput {...props} /></Suspense>;
}
function TaskPlanPanel(props: ComponentProps<typeof LazyTaskPlanPanel>) {
  return <Suspense fallback={<WorkspaceLoading />}><LazyTaskPlanPanel {...props} /></Suspense>;
}
function AgentAssignmentsPanel(props: ComponentProps<typeof LazyAgentAssignmentsPanel>) {
  return <Suspense fallback={<WorkspaceLoading />}><LazyAgentAssignmentsPanel {...props} /></Suspense>;
}
function TaskEffects(props: ComponentProps<typeof LazyTaskEffects>) {
  return <Suspense fallback={<WorkspaceLoading />}><LazyTaskEffects {...props} /></Suspense>;
}
function ModelCatalogDetails(props: ComponentProps<typeof LazyModelCatalogDetails>) {
  return <Suspense fallback={<p className="help-text" role="status">Loading model details…</p>}><LazyModelCatalogDetails {...props} /></Suspense>;
}
const reasoningEffortLabels: Record<ReasoningEffort, string> = {
  none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Maximum'
};

type StagedAttachment = {
  idempotencyKey: string;
  file: File;
  status: 'pending' | 'uploading' | 'uploaded' | 'error';
  attachment: StoredAttachment | null;
  error: string;
};

type AttachmentPreview = {
  attachment: StoredAttachment | null;
  loading: boolean;
  error: string;
};

type MessageFeedbackState = {
  status: 'saving' | 'clearing' | 'saved' | 'error';
  rating?: MessageFeedbackRating | null;
  error?: string;
};

export function EngineeringEngineControl({ engine, privacy, codexAvailable, checkingAvailability = false, availabilityReason, projectInstructions, onChange }: {
  engine: TaskExecutionEngine;
  privacy: Privacy;
  codexAvailable: boolean;
  checkingAvailability?: boolean;
  availabilityReason?: string;
  projectInstructions?: string;
  onChange: (engine: TaskExecutionEngine) => void;
}) {
  const canUseCodex = privacy === 'cloud-assisted' && codexAvailable;
  const selectedEngine = canUseCodex ? effectiveTaskExecutionEngine(privacy, engine) : 'native';
  const hasSavedProjectInstructions = typeof projectInstructions === 'string' && projectInstructions.trim().length > 0;
  return <div className="composer-mode-control" data-engine-control>
    <label htmlFor="engineering-engine">Engineering engine</label>
    <select id="engineering-engine" value={selectedEngine} aria-describedby="engineering-engine-help"
      onChange={event => onChange(event.target.value === 'codex-app-server' && canUseCodex ? 'codex-app-server' : 'native')}>
      <option value="native">ECHA native providers</option>
      <option value="codex-app-server" disabled={!canUseCodex}>Codex App Server · cloud-assisted</option>
    </select>
    <p id="engineering-engine-help" className="help-text" role="note">
      {selectedEngine === 'codex-app-server'
        ? 'Codex App Server is selected; a ModelRegistry model is not required for Engineering tasks.'
        : 'ECHA native providers use the selected model and keep local-only routing available.'}
      {' '}{privacy === 'local-only'
        ? 'Codex is disabled in local-only mode.'
        : canUseCodex
          ? 'ECHA confirmed that an ECHA-managed isolated Codex profile is available.'
          : checkingAvailability
            ? 'Checking whether an ECHA-managed isolated Codex profile is available.'
            : `Codex is unavailable${availabilityReason ? ` (${availabilityReason})` : ''}; an ECHA-managed isolated Codex profile is required before it can be selected.`}
      {' '}Codex disclosure: when available and selected, ECHA sends the task objective, {hasSavedProjectInstructions
        ? 'this project’s saved instructions'
        : 'saved instructions for this project, if present'}, and, for personal-agent tasks, the agent profile name, goal, personality, and instructions. It also sends a temporary, bounded snapshot of allowlisted text files to your Codex account in cloud-assisted mode. Private or ignored paths, likely-secret content, links, binary files and oversized files are excluded. ECHA removes the snapshot after the turn and cleans expired copies after an interrupted run. It only offers hash-bound proposals for your review and approval.
    </p>
  </div>;
}

const StreamingResponseView = memo(function StreamingResponseView({
  store,
  busy,
  activeConversationId,
  providerId
}: {
  store: ReturnType<typeof createStreamingResponseStore>;
  busy: boolean;
  activeConversationId: string | null;
  providerId: string;
}) {
  const response = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  if (!busy) return null;
  if (response.text && response.conversationId === activeConversationId) {
    return (
      <article className="message assistant streaming">
        <div className="message-avatar" aria-hidden="true">E</div>
        <div className="message-content">
          <div className="message-meta"><strong>ECHA</strong><span className="live-label">Streaming</span></div>
          <span className="sr-only" role="status" aria-live="polite">ECHA is streaming a response.</span>
          <div className="message-text streaming-text" aria-live="off">
            <Suspense fallback={<div className="message-markdown-fallback whitespace-pre-wrap">{response.text}</div>}>
              <MarkdownRenderer content={response.text} idPrefix={`stream-${response.conversationId}`} highlightCode={false} renderMath={false} />
            </Suspense>
          </div>
        </div>
      </article>
    );
  }
  return <div className="thinking" role="status"><span className="pulse" /> Waiting for {providerId}…</div>;
});

function mergeHistory(first: Message[], second: Message[]): Message[] {
  const byId = new Map([...first, ...second].map(message => [message.id, message]));
  return [...byId.values()].sort((left, right) => {
    const a = `${left.createdAt}/${left.id}`;
    const b = `${right.createdAt}/${right.id}`;
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

function friendlyError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Access denied. Check the local API token.';
    if (error.code === 'NO_AVAILABLE_MODEL') return 'No model is available in this privacy mode.';
    if (error.code === 'WORKSPACE_PATCH_REVIEW_REQUIRED') return 'Resolve the task’s outstanding file proposals in Inbox before verifying it.';
    if (error.code === 'TASK_FOLLOW_UP_WORKSPACE_REQUIRED') return 'This follow-up requires the original workspace. Select the same folder in Settings or use the matching project repository.';
    if (error.code === 'PATCH_OPERATION_NOT_SETTLED') return 'The file operation may still be running. Wait for it to settle, then try reconciliation again.';
    if (error.code === 'PATCH_OUTCOME_UNRESOLVED') return 'The file contents match neither recorded version. Review the workspace manually before retrying reconciliation.';
    if (error.code === 'MODEL_UNAVAILABLE_OR_FORBIDDEN') return 'That model is unavailable or disallowed by this privacy mode.';
    if (error.code === 'PROVIDER_FAILED') return 'The model provider failed. Your message was saved; you can retry.';
    if (error.code === 'LOCAL_VISION_FAILED') return 'The selected local image model failed. ECHA did not retry with a cloud model; your message was saved so you can retry or use OCR only.';
    if (error.code === 'LOCAL_VISION_UNAVAILABLE') return 'That image model is no longer available locally. Refresh models or choose another local model.';
    if (error.code === 'VISION_IMAGE_LIMIT_OR_FORMAT') return `Local visual analysis accepts up to ${MAX_VISION_IMAGES} PNG or JPEG images and ${formatDocumentSize(MAX_VISION_TOTAL_BYTES)} total.`;
    if (error.code === 'MODE_UNAVAILABLE') return 'This mode needs a local Windows computer-use service or persistent-agent scheduler that is not installed yet.';
    if (error.code === 'CODEX_MCP_ISOLATION_UNVERIFIED') return 'Codex Engineering is unavailable until ECHA has a verified isolated Codex profile. Your task was not started; choose ECHA native providers or configure the dedicated profile.';
    if (error.code === 'BROWSER_UNAVAILABLE') return 'Local browser access is unavailable. Install Chrome or Edge or configure ECHA_BROWSER_PATH, then restart ECHA.';
    if (error.code === 'BROWSER_URL_NOT_ALLOWED') return 'Enter a local HTTP or HTTPS test page using 127.0.0.1, localhost or ::1.';
    if (error.code === 'BROWSER_RUN_SCOPE_INVALID') return 'Local browser access requires one exact task using local-only ECHA execution.';
    if (error.code === 'ENGINEERING_MODE_REQUIRES_TASK') return 'Engineering mode runs a durable, scoped task. Select Chat or Research to ask a conversational question.';
    if (error.code === 'RESEARCH_EVIDENCE_UNAVAILABLE') return 'Research has no verified indexed project source for this question. Index or refresh project files, or switch to Chat.';
    if (error.code === 'KNOWLEDGE_SEARCH_CONFLICT') return 'The project index changed during search. Search again to use the current index.';
    if (error.code === 'MESSAGE_HAS_ATTACHMENTS') return 'Engineering tasks currently require text-only requests. Use Chat or Research to work from attached files.';
    if (error.code === 'CONVERSATION_HAS_LINKED_TASKS') return 'This conversation has linked engineering tasks. It remains in Trash because deleting it would leave task data without its source. Task deletion is not yet available.';
    if (error.code === 'TASK_OBJECTIVE_TOO_LONG') return `Engineering requests can contain up to ${MAX_ENGINEERING_TASK_CHARACTERS.toLocaleString()} characters. Shorten the request and try again.`;
    return `${error.message} (${error.status})`;
  }
  if (error instanceof DOMException && error.name === 'AbortError') return 'Response stopped in this browser. The provider may continue server-side.';
  if (error instanceof TypeError) return 'The local ECHA server is unavailable. Check that it is running.';
  return error instanceof Error ? error.message : 'The operation failed.';
}

function documentErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'DOCUMENT_LIMIT_EXCEEDED') return 'This file exceeds the size or parser safety limit. Choose a smaller or simpler file.';
    if (error.code === 'DOCUMENT_FORMAT_UNSUPPORTED') return 'This file type is not supported. Choose one of the text, PDF, Office, PNG, or JPEG formats.';
    if (error.code === 'DOCUMENT_MALFORMED') return 'The file could not be read as a valid supported document.';
    if (error.code === 'DOCUMENT_NAME_INVALID') return 'The file name contains unsupported characters. Rename the file and try again.';
    if (error.code === 'DOCUMENT_OCR_UNAVAILABLE') return 'Local OCR is unavailable on this device. Try a text-based PDF or configure local Tesseract.';
  }
  return friendlyError(error);
}

function shortDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

const supportedDocumentExtensions = new Set([
  '.pdf', '.docx', '.xlsx', '.pptx', '.png', '.jpg', '.jpeg',
  '.txt', '.log', '.md', '.mdx', '.rst', '.adoc', '.html', '.htm', '.xhtml', '.json', '.xml', '.csv', '.tsv',
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.py', '.rs', '.go', '.java', '.cs', '.c', '.h',
  '.cpp', '.hpp', '.sh', '.ps1', '.bat', '.cmd', '.css', '.scss', '.sql', '.properties', '.gradle', '.graphql',
  '.proto', '.yaml', '.yml', '.toml', '.ini'
]);
const supportedDocumentAccept = [...supportedDocumentExtensions, '.gitignore', '.dockerignore'].join(',');
const supportedDocumentBasenames = new Set(['makefile', 'dockerfile', '.gitignore', '.dockerignore', 'readme', 'license', 'notice']);
const MAX_CHAT_MESSAGE_CHARS = 100_000;
const MAX_DOCUMENT_CHAT_CONTEXT_CHARS = 60_000;
const DOCUMENT_CONTEXT_START = '[Begin extracted document context]';
const DOCUMENT_CONTEXT_END = '[End extracted document context]';
const DEFAULT_DOCUMENT_PROMPT = 'Please use this document as source material when answering my request:';

function isSupportedDocumentName(name: string): boolean {
  const normalized = name.toLowerCase();
  const dot = normalized.lastIndexOf('.');
  const extension = dot > 0 ? normalized.slice(dot) : '';
  return supportedDocumentExtensions.has(extension) || supportedDocumentBasenames.has(normalized);
}

function isRasterImageName(name: string): boolean {
  const normalized = name.toLowerCase();
  return ['.png', '.jpg', '.jpeg'].some(extension => normalized.endsWith(extension));
}

function formatDocumentSize(bytes: number): string {
  return `${new Intl.NumberFormat().format(bytes)} bytes`;
}

function documentReferenceLabel(reference: DocumentReference): string {
  switch (reference.kind) {
    case 'line': return `Line ${reference.line}`;
    case 'section': return `${reference.title} · line ${reference.line}`;
    case 'json-pointer': return `JSON ${reference.pointer || '/'}`;
    case 'cell': return `${reference.sheet ? `${reference.sheet} · ` : ''}Cell ${reference.address}${reference.header ? ` · ${reference.header}` : ''}`;
    case 'page': return `PDF page ${reference.page}`;
    case 'image': return `Image ${reference.image}`;
    case 'paragraph': return `Paragraph ${reference.paragraph}`;
    case 'slide': return `Slide ${reference.slide}`;
    case 'xml-path': return `XML ${reference.path}`;
  }
}

function documentChatContext(document: ParsedDocument, maxChars: number): { text: string; includedChunks: number } {
  const endMarker = `\n\n${DOCUMENT_CONTEXT_END}`;
  const available = Math.max(0, maxChars - endMarker.length);
  const heading = `${DOCUMENT_CONTEXT_START}\nExtracted reference from ${document.name} (${document.format.toUpperCase()}). Use the source labels when referring to this text.\n`;
  let text = heading.slice(0, available);
  let includedChunks = 0;
  for (const chunk of document.chunks) {
    const sources = chunk.references.map(documentReferenceLabel).join('; ') || 'source unavailable';
    const section = `\n\n[${document.name} · chunk ${chunk.index + 1} · ${sources}]\n${chunk.text}`;
    const remaining = available - text.length;
    if (section.length > remaining) {
      if (remaining > 80) {
        let excerpt = section.slice(0, remaining - 30);
        if (excerpt.length > 0 && /[\uD800-\uDBFF]$/.test(excerpt)) excerpt = excerpt.slice(0, -1);
        text += `${excerpt}\n[Document context truncated to fit the chat message.]`;
        includedChunks++;
      }
      break;
    }
    text += section;
    includedChunks++;
  }
  return { text: `${text}${endMarker}`, includedChunks };
}

function responseText(result: { choices?: Array<{ message?: { content?: unknown } }> }): string | null {
  const content = result.choices?.[0]?.message?.content;
  return typeof content === 'string' && content.trim() ? content : null;
}

export function App() {
  const queryClient = useQueryClient();
  const taskReviewRecovery = useTaskReviewRecovery();
  const taskCreationKeys = useRef<ReturnType<typeof createTaskCreationKeys> | null>(null);
  if (!taskCreationKeys.current) taskCreationKeys.current = createTaskCreationKeys();
  const questionAnswerKeys = useRef(new Map<string, { answer: string; key: string }>());
  const streamingStoreRef = useRef<ReturnType<typeof createStreamingResponseStore> | null>(null);
  if (!streamingStoreRef.current) streamingStoreRef.current = createStreamingResponseStore();
  const streamingStore = streamingStoreRef.current;
  const [tokenInput, setTokenInput] = useState('');
  const [token, setToken] = useState('');
  const client = useMemo(() => token ? createApi(token) : null, [token]);
  const projectsQuery = useQuery(projectsQueryOptions(client));
  const connectionStatus = workspaceConnectionStatus(projectsQuery);
  const codexEngineeringStatusQuery = useQuery({
    queryKey: ['system', 'codex-engine-status'],
    queryFn: ({ signal }) => {
      if (!client) throw new Error('ECHA_CLIENT_NOT_READY');
      return client.codexEngineeringStatus(signal);
    },
    enabled: client !== null,
    staleTime: 5_000,
    refetchOnWindowFocus: true,
    retry: false
  });
  const projects = projectsQuery.data ?? [];
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const homeTaskDraft = useHomeTaskDraft(activeProjectId);
  const [capturePanelOpen, setCapturePanelOpen] = useState(false);
  const videoFrameStatus = useQuery({
    queryKey: ['projects', activeProjectId, 'video-frame-status'],
    queryFn: ({ signal }) => {
      if (!client || !activeProjectId) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.localVideoFrameStatus(activeProjectId, signal);
    },
    enabled: Boolean(client && activeProjectId && capturePanelOpen),
    staleTime: 30_000
  });
  const activeProjectScopeRef = useRef<ProjectScopeVersion>({ projectId: activeProjectId, generation: 0 });
  if (activeProjectScopeRef.current.projectId !== activeProjectId) {
    activeProjectScopeRef.current = advanceProjectScope(activeProjectScopeRef.current, activeProjectId);
  }
  const selectActiveProject = useCallback((projectId: string | null) => {
    if (activeProjectScopeRef.current.projectId !== projectId && requestRef.current) {
      requestRef.current.abort();
      requestRef.current = null;
      setBusy(false); setEditBusy(false);
      streamingStore.clear();
    }
    activeProjectScopeRef.current = advanceProjectScope(activeProjectScopeRef.current, projectId);
    setActiveProjectId(projectId);
  }, [streamingStore]);
  const activeProjectIdRef = useRef<string | null>(activeProjectId);
  activeProjectIdRef.current = activeProjectId;
  const [dirtyProjectInstructionsId, setDirtyProjectInstructionsId] = useState<string | null>(null);
  const dirtyProjectInstructionsIdRef = useRef<string | null>(null);
  const [projectInstructionsSaving, setProjectInstructionsSaving] = useState(false);
  const projectInstructionsSavingRef = useRef(false);
  const projectInstructionsSessionGenerationRef = useRef(0);
  const reportProjectInstructionsDirty = useCallback((projectId: string, dirty: boolean) => {
    const current = dirtyProjectInstructionsIdRef.current;
    const next = dirty ? projectId : current === projectId ? null : current;
    dirtyProjectInstructionsIdRef.current = next;
    setDirtyProjectInstructionsId(next);
  }, []);
  useEffect(() => {
    if (!shouldGuardProjectInstructionsUnload(Boolean(dirtyProjectInstructionsId), projectInstructionsSaving)) return;
    const guardReload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', guardReload);
    return () => window.removeEventListener('beforeunload', guardReload);
  }, [dirtyProjectInstructionsId, projectInstructionsSaving]);
  const projectInstructionsQuery = useQuery(projectInstructionsQueryOptions(client, activeProjectId));
  const saveProjectInstructionsMutation = useMutation({
    mutationFn: async ({ projectId, instructions, revision }: { projectId: string; instructions: string; revision: number; sessionGeneration: number }) => {
      if (!client) throw new Error('ECHA_CLIENT_NOT_READY');
      return client.saveProjectInstructions(projectId, { instructions, revision });
    },
    onMutate: async ({ projectId }) => {
      projectInstructionsSavingRef.current = true;
      setProjectInstructionsSaving(true);
      try {
        await queryClient.cancelQueries({ queryKey: queryKeys.projectInstructions(projectId), exact: true });
      } catch (problem) {
        projectInstructionsSavingRef.current = false;
        setProjectInstructionsSaving(false);
        throw problem;
      }
    },
    onSuccess: (updated: ProjectInstructions, variables) => {
      if (canCommitProjectInstructionsCache(variables.sessionGeneration, projectInstructionsSessionGenerationRef.current, Boolean(token))) {
        queryClient.setQueryData(queryKeys.projectInstructions(variables.projectId), updated);
      }
    },
    onSettled: () => {
      projectInstructionsSavingRef.current = false;
      setProjectInstructionsSaving(false);
    }
  });
  const pluginCatalogQuery = useQuery({ queryKey: ['plugins', 'catalog'], queryFn: async () => {
    if (!client) throw new Error('ECHA_CLIENT_NOT_READY');
    return (await client.pluginCatalog()).plugins;
  }, enabled: client !== null, staleTime: 300_000 });
  const pluginsQuery = useQuery({ queryKey: activeProjectId ? ['projects', activeProjectId, 'plugins'] : ['projects', 'none', 'plugins'], queryFn: async () => {
    if (!client || !activeProjectId) throw new Error('ECHA_PROJECT_NOT_READY');
    return (await client.projectPlugins(activeProjectId)).plugins;
  }, enabled: client !== null && activeProjectId !== null, staleTime: 10_000 });
  const plugins = pluginsQuery.data ?? [];
  const [taskSkillKey, setTaskSkillKey] = useState('');
  const taskSkillOptions = plugins
    .filter(plugin => plugin.status === 'enabled' && plugin.grantedPermissions.includes('skills.read'))
    .flatMap(plugin => plugin.skills.map(skill => ({
      key: `${activeProjectId}/${plugin.id}/${plugin.version}/${skill.id}`,
      label: `${plugin.name} · ${skill.id}`,
      selection: { pluginId: plugin.id, skillId: skill.id }
    })));
  const taskSkill = taskSkillOptions.find(option => option.key === taskSkillKey);
  const pluginCatalog: PluginCatalogEntry[] = pluginCatalogQuery.data ?? [];
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [archivedConversations, setArchivedConversations] = useState<Conversation[]>([]);
  const [trashedConversations, setTrashedConversations] = useState<Conversation[]>([]);
  const [temporaryConversations, setTemporaryConversations] = useState<Conversation[]>([]);
  const [conversationView, setConversationView] = useState<ConversationView>('active');
  const [conversationListBusy, setConversationListBusy] = useState(false);
  const newConversationProjectRef = useRef<string | null>(null);
  const [conversationListProjectId, setConversationListProjectId] = useState<string | null>(null);
  const [conversationListError, setConversationListError] = useState('');
  const [conversationActionsId, setConversationActionsId] = useState<string | null>(null);
  const [renamingConversationId, setRenamingConversationId] = useState<string | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [permanentDeleteConfirmId, setPermanentDeleteConfirmId] = useState<string | null>(null);
  const purgeReviewQuery = useQuery({
    queryKey: ['conversation-purge-review', activeProjectId, permanentDeleteConfirmId],
    queryFn: ({ signal }) => {
      if (!client || !activeProjectId || !permanentDeleteConfirmId) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.conversationPurgeReview(activeProjectId, permanentDeleteConfirmId, signal);
    }, enabled: Boolean(client && activeProjectId && permanentDeleteConfirmId), staleTime: 0, gcTime: 0, retry: false
  });
  const [conversationNameDraft, setConversationNameDraft] = useState('');
  const [conversationMutation, setConversationMutation] = useState<{ conversationId: string; kind: 'rename' | 'archive' | 'restore' | 'trash' | 'undelete' | 'purge' | 'end-temporary' } | null>(null);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [selectedProjectArtifactId, setSelectedProjectArtifactId] = useState<string | null>(null);
  const [chatPanelOpen, setChatPanelOpen] = useState(false);
  const [chatPanelPercent, setChatPanelPercent] = useState(readPanelPercent);
  useEffect(() => { savePanelPercent(chatPanelPercent); }, [chatPanelPercent]);
  const [chatPanelArtifactId, setChatPanelArtifactId] = useState<string | null>(null);
  const chatPanelButtonRef = useRef<HTMLButtonElement>(null);
  const restoreChatPanelFocus = useRef(false);
  useLayoutEffect(() => {
    if (!chatPanelOpen && restoreChatPanelFocus.current) {
      restoreChatPanelFocus.current = false;
      // Container-query visibility can update after React's layout effect.
      let frame = 0, attempts = 0;
      const restore = () => {
        const button = chatPanelButtonRef.current;
        button?.focus({ preventScroll: true });
        if (button && document.activeElement !== button && ++attempts < 4) frame = requestAnimationFrame(restore);
      };
      frame = requestAnimationFrame(restore);
      return () => cancelAnimationFrame(frame);
    }
  }, [chatPanelOpen]);
  const [workspaceNavigation] = useState(() => createWorkspaceNavigationStore(startupWorkspaceView(window.location.search)));
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === WORKSPACE_SIDEBAR_STORAGE_KEY || event.key === null) setSidebarCollapsed(readSidebarCollapsed());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  function changeSidebarCollapsed(collapsed: boolean) {
    setSidebarCollapsed(collapsed);
    saveSidebarCollapsed(collapsed);
  }
  const commandPaletteRef = useRef<CommandPaletteHandle>(null);
  const { primaryView, setPrimaryView } = useWorkspaceNavigation(workspaceNavigation);
  const [messages, setMessages] = useState<Message[]>([]);
  const [messageFeedbackStates, setMessageFeedbackStates] = useState<Record<string, MessageFeedbackState>>({});
  const [currentTime, setCurrentTime] = useState(() => Date.now());
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingMessageDraft, setEditingMessageDraft] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [newerCursor, setNewerCursor] = useState<string | null>(null);
  const newerCursorRef = useRef<string | null>(null);
  const conversationListRef = useRef<ConversationListHandle>(null);
  const newerRequest = useRef<AbortController | null>(null);
  const [loadingNewer, setLoadingNewer] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const olderRequest = useRef<AbortController | null>(null);
  const tasksQuery = useQuery(projectTasksQueryOptions(client, activeProjectId));
  const projectRepositoryQuery = useQuery(projectRepositoryBindingQueryOptions(client, activeProjectId ?? '', primaryView === 'tasks'));
  const tasks = tasksQuery.data ?? [];
  const projectArtifactsQuery = useQuery(projectArtifactsQueryOptions(client, activeProjectId));
  const projectConversationsQuery = useQuery(projectConversationsQueryOptions(client, activeProjectId, 'active', primaryView === 'projects'));
  const projectKnowledgeSourcesQuery = useQuery(projectKnowledgeSourcesQueryOptions(client, activeProjectId, primaryView === 'projects'));
  const projectContentConversations = projectConversationsQuery.data ?? [];
  const projectContentArtifacts = (projectArtifactsQuery.data?.artifacts ?? []).filter(artifact => artifact.projectId === activeProjectId);
  const projectArtifactsBySourceMessageId = new Map<string, ProjectArtifactMetadata>(
    (projectArtifactsQuery.data?.artifacts ?? []).flatMap(artifact => artifact.sourceMessageId ? [[artifact.sourceMessageId, artifact] as const] : [])
  );
  const personalAgentsQuery = useQuery(personalAgentsQueryOptions(client, activeProjectId));
  const personalAgents = personalAgentsQuery.data ?? [];
  const personalAgentScheduleQueries = useQueries({
    queries: personalAgents.map(agent => personalAgentSchedulesQueryOptions(client, activeProjectId, agent.id))
  });
  const scheduledAgentWork: Array<{ agentId: string; agentName: string; schedule: PersonalAgentSchedule }> = personalAgentScheduleQueries.flatMap((query, index) =>
    (query.data ?? []).filter(schedule => schedule.state === 'scheduled').map(schedule => ({
      agentId: personalAgents[index]?.id ?? schedule.agentId,
      agentName: personalAgents[index]?.name ?? 'Personal agent',
      schedule
    }))
  );
  const scheduledAgentWorkLoading = personalAgentsQuery.isLoading || personalAgentScheduleQueries.some(query => query.isLoading);
  const scheduledAgentWorkError = personalAgentsQuery.isError ? friendlyError(personalAgentsQuery.error)
    : personalAgentScheduleQueries.find(query => query.isError)?.error ? friendlyError(personalAgentScheduleQueries.find(query => query.isError)?.error) : null;
  const inboxQuery = useQuery(projectInboxQueryOptions(client, activeProjectId));
  const recentEventsQuery = useQuery(recentProjectEventsQueryOptions(client, activeProjectId));
  const activityHistoryQuery = useInfiniteQuery(projectEventHistoryQueryOptions(client, activeProjectId, primaryView === 'activity'));
  const projectInbox = inboxQuery.data?.items ?? [];
  const activityInbox: ActivityInboxItem[] = projectInbox.map(inboxItemForActivity);
  const inboxAttention = inboxAttentionCount(activityInbox);
  const recentEvents = recentEventsQuery.data ?? [];
  const activityEvents = useMemo(() => projectActivityPages(recentEvents, activityHistoryQuery.data?.pages ?? []),
    [recentEvents, activityHistoryQuery.data]);
  const setTasks = (update: Task[] | ((current: Task[]) => Task[])) => {
    if (!activeProjectId) return;
    queryClient.setQueryData<Task[]>(queryKeys.tasks(activeProjectId), current => updateQueryList(current, update));
  };
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [memoryCount, setMemoryCount] = useState<number | null>(null);
  const [memoryCountProjectId, setMemoryCountProjectId] = useState<string | null>(null);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [memoryError, setMemoryError] = useState('');
  const [memorySettings, setMemorySettings] = useState<MemorySettings>({ autoCaptureEnabled: false, retentionDays: 365 });
  const [memoryCaptureStatus, setMemoryCaptureStatus] = useState<MemoryCaptureStatus>({ queued: 0, processing: 0, completed: 0, skipped: 0, failed: 0 });
  const [memorySettingsBusy, setMemorySettingsBusy] = useState(false);
  const [knowledgeIndex, setKnowledgeIndex] = useState<KnowledgeIndex>({ rootPath: null, documentCount: 0, indexedAt: null });
  const [knowledgeIndexProjectId, setKnowledgeIndexProjectId] = useState<string | null>(null);
  const [knowledgeIndexLoading, setKnowledgeIndexLoading] = useState(false);
  const [knowledgeIndexError, setKnowledgeIndexError] = useState('');
  const [knowledgeQuery, setKnowledgeQuery] = useState('');
  const [knowledgeSearchMode, setKnowledgeSearchMode] = useState<KnowledgeSearchMode>('lexical');
  const [knowledgeResults, setKnowledgeResults] = useState<KnowledgeSearchResult[]>([]);
  const [knowledgeIndexNotice, setKnowledgeIndexNotice] = useState('');
  const [knowledgeSearchState, setKnowledgeSearchState] = useState<'idle' | 'searching' | 'complete' | 'failed'>('idle');
  const [knowledgeSource, setKnowledgeSource] = useState<KnowledgeSource | null>(null);
  const [knowledgeSourceBusy, setKnowledgeSourceBusy] = useState<string | null>(null);
  const [knowledgeSourceError, setKnowledgeSourceError] = useState('');
  const [knowledgeNeedsSync, setKnowledgeNeedsSync] = useState(false);
  const [knowledgeStaleCount, setKnowledgeStaleCount] = useState(0);
  const [knowledgeBusy, setKnowledgeBusy] = useState(false);
  const [documentFile, setDocumentFile] = useState<File | null>(null);
  const [documentBusy, setDocumentBusy] = useState(false);
  const [documentError, setDocumentError] = useState('');
  const [parsedDocument, setParsedDocument] = useState<ParsedDocument | null>(null);
  const [parsedDocumentProjectId, setParsedDocumentProjectId] = useState<string | null>(null);
  const [visibleDocumentChunkCount, setVisibleDocumentChunkCount] = useState(6);
  const [stagedAttachments, setStagedAttachments] = useState<StagedAttachment[]>([]);
  const [attachmentDropActive, setAttachmentDropActive] = useState(false);
  const [attachmentPreview, setAttachmentPreview] = useState<AttachmentPreview | null>(null);
  const [attachmentInputError, setAttachmentInputError] = useState('');
  const [attachmentSaveUncertain, setAttachmentSaveUncertain] = useState(false);
  const [memoryDraft, setMemoryDraft] = useState('');
  const [memoryQuery, setMemoryQuery] = useState('');
  const memoryRequests = useRef(createMemoryListRequests());
  const appliedMemoryQuery = useRef('');
  const [providerSnapshot, setProviderSnapshot] = useState<{ privacy: Privacy; providers: Probe[] } | null>(null);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState('');
  const modelsRequestRef = useRef<AbortController | null>(null);
  const [codexProbe, setCodexProbe] = useState<CodexAppServerStatus | null>(null);
  const [codexChecking, setCodexChecking] = useState(false);
  const [privacy, setPrivacy] = useState<Privacy>('local-only');
  const providers = providerSnapshot?.privacy === privacy ? providerSnapshot.providers : [];
  const [cloudDisclosureOpen, setCloudDisclosureOpen] = useState(false);
  const [engineeringEngine, setEngineeringEngine] = useState<TaskExecutionEngine>('native');
  const [manualModelSelection, setManualModelSelection] = useState<{ scope: string; key: string } | null>(null);
  const modelSelectionScope = JSON.stringify([activeProjectId, activeProjectScopeRef.current.generation, privacy]);
  const modelKey = manualModelSelection?.scope === modelSelectionScope ? manualModelSelection.key : '';
  const setModelKey = (key: string) => setManualModelSelection(key ? { scope: modelSelectionScope, key } : null);
  const projectModelPreference = useQuery(projectModelPreferenceQueryOptions(client, activeProjectId));
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort | 'automatic'>('automatic');
  const { draft, setDraft, moveDraftSnapshotToConversation, clearConversationDraft, clearConversationDraftIfUnchanged, clearDrafts } = useConversationDraft(activeProjectId, activeConversationId, conversationView === 'temporary');
  const [composerSendMode, setComposerSendMode] = useState<ComposerSendMode>(() => {
    try { return readComposerSendMode(window.localStorage); } catch { return 'enter'; }
  });
  function changeComposerSendMode(mode: ComposerSendMode) {
    setComposerSendMode(mode);
    try { saveComposerSendMode(window.localStorage, mode); } catch { /* Storage may be unavailable. */ }
  }
  const [voiceTaskDraft, setVoiceTaskDraft] = useState<{ scope: string; transcript: string; reviewing: boolean } | null>(null);
  const [audioImportOpen, setAudioImportOpen] = useState(false);
  const [wakePanelOpen, setWakePanelOpen] = useState(false);
  const [projectName, setProjectName] = useState('');
  const [conversationTitle, setConversationTitle] = useState('');
  const [newConversationMode, setNewConversationMode] = useState<ConversationMode>('chat');
  const [conversationModeBusy, setConversationModeBusy] = useState(false);
  const [taskObjective, setTaskObjective] = useState('');
  const [personalAgentFocusId, setPersonalAgentFocusId] = useState<string | null>(null);
  const [focusProjectResearch, setFocusProjectResearch] = useState(false);
  const clearProjectResearchFocus = useCallback(() => setFocusProjectResearch(false), []);
  // The sidebar can use project-scoped task activity without polling the global
  // daemon on every workspace. Refresh daemon details where they are displayed.
  const backgroundDaemonQuery = useQuery(personalAgentDaemonQueryOptions(client, primaryView === 'home' || primaryView === 'agents'));
  const browserRuntimeQuery = useQuery({
    queryKey: ['system', 'browser-runtime-status'],
    queryFn: ({ signal }) => {
      if (!client) throw new Error('ECHA_CLIENT_NOT_READY');
      return client.browserRuntimeStatus(signal);
    },
    enabled: client !== null && primaryView === 'apps',
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: false
  });
  const visionModelsQuery = useQuery({
    queryKey: ['models', 'local-vision'],
    queryFn: async ({ signal }): Promise<LocalVisionModel[]> => {
      if (!client) throw new Error('ECHA_CLIENT_NOT_READY');
      return (await client.visionModels(signal)).models;
    },
    enabled: client !== null && privacy === 'local-only',
    staleTime: 15_000,
    retry: false
  });
  const personalAgentActivityQuery = useQuery(personalAgentActivityQueryOptions(client, activeProjectId));
  const agentRunActivityQuery = useInfiniteQuery(agentRunActivityQueryOptions(client, activeProjectId, primaryView === 'activity'));
  const personalAgentNameByTaskId = new Map((personalAgentActivityQuery.data?.items ?? []).map(item => [item.taskId, item.agentName]));
  const agentPresence = personalAgentPresence(activeProjectId, personalAgents.length, personalAgentActivityQuery.data?.items ?? [],
    backgroundDaemonQuery.data, personalAgentsQuery.isLoading || personalAgentActivityQuery.isLoading,
    personalAgentsQuery.isError || personalAgentActivityQuery.isError);
  const [activityStreamStatus, setActivityStreamStatus] = useState<ActivityStreamStatus>('idle');
  const [activityStreamRetry, setActivityStreamRetry] = useState(0);
  const [selectedWorkspaceTaskId, setSelectedWorkspaceTaskId] = useState<string | null>(null);
  const [taskSearchFocus, setTaskSearchFocus] = useState<{ taskId: string; sequence: number } | null>(null);
  const taskSearchFocusSequence = useRef(0);
  useEffect(() => { setTaskSearchFocus(null); }, [activeProjectId]);
  const [focusedInboxQuestionId, setFocusedInboxQuestionId] = useState<string | null>(null);
  const [focusedMemoryId, setFocusedMemoryId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [showProjectForm, setShowProjectForm] = useState(false);
  const [showConversationForm, setShowConversationForm] = useState(false);
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [runningTask, setRunningTask] = useState(false);
  const homeRunRef = useRef<{ projectId: string; taskId: string; generation: number; cancelling: boolean } | null>(null);
  const [homeRun, setHomeRun] = useState<typeof homeRunRef.current>(null);
  const voiceRunRef = useRef<{ projectId: string; taskId: string; scope: string } | null>(null);
  const [browserDownloadReady, setBrowserDownloadReady] = useState<{ projectId: string; taskId: string; fileName: string; byteLength: number; blob: Blob } | null>(null);
  const [verificationText, setVerificationText] = useState<Record<string, string>>({});
  const [workspaceRoot, setWorkspaceRoot] = useState('');
  const [terminalOutput, setTerminalOutput] = useState('');
  const [terminalSession, setTerminalSession] = useState<TerminalSession | null>(null);
  const [terminalHistory, setTerminalHistory] = useState<TerminalSessionSummary[]>([]);
  const [terminalObjectId, setTerminalObjectId] = useState('');
  const [mcpTools, setMcpTools] = useState<McpTool[]>([]);
  const [mcpArgs, setMcpArgs] = useState('{}');
  const [mcpOutput, setMcpOutput] = useState('');
  const [pluginBusy, setPluginBusy] = useState('');
  const [pluginEnableTargetId, setPluginEnableTargetId] = useState<string | null>(null);
  const [pluginArgs, setPluginArgs] = useState('{"value":"Hello from ECHA"}');
  const [pluginOutput, setPluginOutput] = useState('');
  const [pluginSkill, setPluginSkill] = useState<PluginSkill | null>(null);
  const [terminalApprovalId, setTerminalApprovalId] = useState('');
  const [patchProposalIds, setPatchProposalIds] = useState<string[]>([]);
  const [patchProposal, setPatchProposal] = useState<{ id: string; taskId: string; path: string; operation: 'replace' | 'create'; oldContent: string; newContent: string; originalSha256: string; updatedSha256: string; expiresAt: string; state: 'pending' | 'approved'; grantExpiresAt: string | null } | null>(null);
  const [approvedPatchId, setApprovedPatchId] = useState('');
  const [approvedPatchProposalId, setApprovedPatchProposalId] = useState('');
  const [rejectingPatchId, setRejectingPatchId] = useState('');
  const [appliedPatchId, setAppliedPatchId] = useState('');
  const [patchRecovery, setPatchRecovery] = useState<{ id: string; taskId: string; path: string; state: 'applying' | 'rolling-back' } | null>(null);
  const [patchRecoveryBusy, setPatchRecoveryBusy] = useState(false);
  const patchReviewRequest = useRef(0);
  const [patchReviewTime, setPatchReviewTime] = useState(Date.now);
  const rejectingPatch = useRef(false);
  const [developerStateProjectId, setDeveloperStateProjectId] = useState<string | null>(null);
  const [developerStateScopeGeneration, setDeveloperStateScopeGeneration] = useState(0);
  const developerStateIsCurrent = developerStateProjectId === activeProjectId
    && developerStateScopeGeneration === activeProjectScopeRef.current.generation;
  const currentTerminalOutput = developerStateIsCurrent ? terminalOutput : '';
  const currentTerminalApprovalId = developerStateIsCurrent ? terminalApprovalId : '';
  const currentPatchProposalIds = developerStateIsCurrent ? patchProposalIds : [];
  const currentPatchProposal = developerStateIsCurrent ? patchProposal : null;
  const currentPatchRecovery = developerStateIsCurrent ? patchRecovery : null;
  const currentApprovedPatchId = developerStateIsCurrent ? approvedPatchId : '';
  const currentApprovedPatchProposalId = developerStateIsCurrent ? approvedPatchProposalId : '';
  const patchReviewDeadline = currentPatchProposal?.state === 'approved' ? currentPatchProposal.grantExpiresAt : currentPatchProposal?.expiresAt;
  const patchReviewExpired = !patchReviewDeadline || !Number.isFinite(Date.parse(patchReviewDeadline)) || Date.parse(patchReviewDeadline) <= patchReviewTime;
  useEffect(() => {
    if (!patchReviewDeadline) return;
    const remaining = Date.parse(patchReviewDeadline) - Date.now();
    if (!Number.isFinite(remaining) || remaining <= 0) { setPatchReviewTime(Date.now()); return; }
    const timer = window.setTimeout(() => setPatchReviewTime(Date.now()), Math.min(remaining + 1, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [patchReviewDeadline]);
  const [mobilePanel, setMobilePanel] = useState<'chat' | 'spaces' | 'activity'>('chat');
  const [knowledgeSourceReturnFocus, setKnowledgeSourceReturnFocus] = useState(false);
  const requestRef = useRef<AbortController | null>(null);
  const knowledgeSourceRequestRef = useRef<AbortController | null>(null);
  const knowledgeSearchRequestRef = useRef<AbortController | null>(null);
  const knowledgeSourceRequestIdRef = useRef(0);
  const knowledgeSourceTriggerRef = useRef<HTMLButtonElement | null>(null);
  const knowledgeSourceOpenedFromProjectsRef = useRef(false);
  const knowledgeSourceFocusOutcomeRef = useRef<'preview' | 'alert' | 'preserve'>('preserve');
  const knowledgeSourceReturnPanelRef = useRef<'chat' | 'spaces' | 'activity' | null>(null);
  const documentParseControllerRef = useRef<AbortController | null>(null);
  const documentFileInputRef = useRef<HTMLInputElement | null>(null);
  const attachmentFileInputRef = useRef<HTMLInputElement | null>(null);
  const stagedAttachmentsRef = useRef<StagedAttachment[]>([]);
  const attachmentDragDepthRef = useRef(0);
  const attachmentScopeRef = useRef<{ projectId: string | null; conversationId: string | null }>({ projectId: null, conversationId: null });
  const preserveAttachmentScopeChangeRef = useRef(false);
  const attachmentSaveOperationRef = useRef<{ projectId: string; conversationId: string; content: string; attachmentKeys: string[]; key: string } | null>(null);
  const attachmentPreviewRequestRef = useRef<AbortController | null>(null);
  const attachmentPreviewRequestIdRef = useRef(0);
  const attachmentPreviewTriggerRef = useRef<HTMLButtonElement | null>(null);
  const feedbackOperationKeysRef = useRef(new Map<string, { signature: string; key: string }>());
  const pluginToggleButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const conversationNavButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const conversationViewSelectRef = useRef<HTMLSelectElement | null>(null);
  const deleteConversationConfirmButtonRef = useRef<HTMLButtonElement | null>(null);
  const permanentDeleteButtonRef = useRef<HTMLButtonElement | null>(null);
  const permanentDeleteCancelRef = useRef<HTMLButtonElement | null>(null);
  const conversationMutationRef = useRef<string | null>(null);
  const currentConversationRef = useRef<string | null>(null);
  const searchNavigationRequest = useRef<AbortController | null>(null);
  const messageLoadRequest = useRef<AbortController | null>(null);
  const searchLoadedConversation = useRef<string | null>(null);
  const [searchMessageFocus, setSearchMessageFocus] = useState<{ conversationId: string; messageId: string } | null>(null);
  const terminalSessionIdRef = useRef<string | null>(null);
  const viewport = useConversationViewport(activeProjectId && activeConversationId ? `${activeProjectId}:${activeConversationId}` : null,
    messages[0]?.id, messages.at(-1)?.id);

  useEffect(() => () => {
    searchNavigationRequest.current?.abort();
    searchNavigationRequest.current = null;
  }, [activeProjectId, activeConversationId]);

  useLayoutEffect(() => {
    if (!searchMessageFocus || searchMessageFocus.conversationId !== activeConversationId) return;
    if (messages.some(message => message.id === searchMessageFocus.messageId)) {
      viewport.pauseFollowing();
      conversationListRef.current?.revealMessage(searchMessageFocus.messageId);
    }
  }, [activeConversationId, messages, searchMessageFocus, viewport.pauseFollowing]);

  async function openSearchMessage(conversationId: string, messageId: string, view: ConversationView = 'active') {
    if (!client || !activeProjectId || busy || editBusy || conversationMutationRef.current) return;
    const projectId = activeProjectId, generation = activeProjectScopeRef.current.generation;
    searchNavigationRequest.current?.abort();
    const controller = new AbortController();
    searchNavigationRequest.current = controller;
    setError('');
    setNotice('Opening the matching message…');
    try {
      if (view !== 'active' && view !== 'archived') throw new Error('Message unavailable');
      const result = await client.messageWindow(projectId, conversationId, messageId, controller.signal, view);
      if (controller.signal.aborted || searchNavigationRequest.current !== controller ||
          !matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) return;
      if (result.messages.length > 50 || !result.messages.some(message => message.id === messageId) ||
          result.messages.some(message => message.conversationId !== conversationId)) throw new Error('Invalid conversation window');
      messageLoadRequest.current?.abort();
      olderRequest.current?.abort();
      olderRequest.current = null;
      setLoadingOlder(false);
      if (currentConversationRef.current !== conversationId) searchLoadedConversation.current = conversationId;
      currentConversationRef.current = conversationId;
      setActiveConversationId(conversationId);
      newerRequest.current?.abort(); newerRequest.current = null; setLoadingNewer(false);
      newerCursorRef.current = result.nextAfter; setNewerCursor(result.nextAfter);
      setMessages(result.messages);
      setOlderCursor(result.nextBefore);
      setMobilePanel('chat');
      setSearchMessageFocus({ conversationId, messageId });
      setNotice('');
    } catch (problem) {
      if (!controller.signal.aborted && searchNavigationRequest.current === controller) {
        setNotice('');
        setError(friendlyError(problem));
      }
    } finally {
      if (searchNavigationRequest.current === controller) searchNavigationRequest.current = null;
    }
  }

  const activeProject = projects.find(project => project.id === activeProjectId);
  useEffect(() => {
    if (browserDownloadReady && browserDownloadReady.projectId !== activeProjectId) setBrowserDownloadReady(null);
  }, [activeProjectId, browserDownloadReady]);
  const currentParsedDocument = parsedDocumentProjectId === activeProjectId ? parsedDocument : null;
  const allKnownConversations = [...conversations, ...archivedConversations, ...trashedConversations, ...temporaryConversations];
  const activeConversation = allKnownConversations.find(conversation => conversation.id === activeConversationId);
  const projectWorkspaceSummary = activeProjectId ? {
    taskCount: tasksQuery.isError ? null : tasksQuery.data?.length ?? null,
    activeConversationCount: conversationListProjectId === activeProjectId && !conversationListError ? conversations.length : null,
    activeConversationTitle: conversationListProjectId === activeProjectId ? activeConversation?.title ?? null : null,
    memoryCount: memoryCountProjectId === activeProjectId ? memoryCount : null,
    knowledgeFileCount: knowledgeIndexProjectId === activeProjectId && !knowledgeIndexError ? knowledgeIndex.documentCount : null,
    personalAgentCount: personalAgentsQuery.isError ? null : personalAgentsQuery.data?.length ?? null
  } : null;
  const projectWorkspaceSummaryLoading = Boolean(activeProjectId) && (
    tasksQuery.isLoading || conversationListBusy || conversationListProjectId !== activeProjectId ||
    memoryLoading || memoryCountProjectId !== activeProjectId || knowledgeIndexLoading ||
    knowledgeIndexProjectId !== activeProjectId || personalAgentsQuery.isLoading
  );
  const projectWorkspaceSummaryError = tasksQuery.isError || Boolean(conversationListError) || Boolean(memoryError && memoryCount === null && memoryCountProjectId === activeProjectId) ||
    Boolean(knowledgeIndexError && knowledgeIndexProjectId === activeProjectId) || personalAgentsQuery.isError
    ? 'Some project details could not be loaded.' : null;
  const conversationMode = activeConversation?.mode ?? (conversationView === 'temporary' ? 'chat' : newConversationMode);
  const latestMessage = messages.at(-1);
  const latestUserMessage = [...messages].reverse().find(message => message.role === 'user');
  const visibleModels = providers.flatMap(provider => provider.models)
    .filter(candidate => candidate.capabilities === undefined || candidate.capabilities.includes('chat'))
    .filter(candidate => privacy === 'cloud-assisted' || candidate.kind === 'local');
  const selectedModel: Model | undefined = selectProjectModel(visibleModels, modelKey, projectModelPreference.data?.route);
  const explicitModel = modelKey && selectedModel && modelSelectionKey(selectedModel) === modelKey ? selectedModel : undefined;
  const verifiedLocalVisionModels = privacy === 'local-only' ? visionModelsQuery.data ?? [] : [];
  const selectedModelHasVerifiedVision = Boolean(selectedModel && verifiedLocalVisionModels.some(model =>
    model.id === selectedModel.id && model.providerId === selectedModel.providerId));
  const stagedVisionImages = stagedAttachments.filter(item => isRasterImageName(item.file.name));
  const stagedVisionBytes = stagedVisionImages.reduce((total, item) => total + item.file.size, 0);
  const stagedVisionLimitExceeded = stagedVisionImages.length > MAX_VISION_IMAGES || stagedVisionBytes > MAX_VISION_TOTAL_BYTES;
  const canRunLocalToolModel = providers.some(provider => provider.status === 'available' && provider.models.some(candidate =>
    candidate.kind === 'local' && candidate.capabilities?.includes('tools')));
  const homeLocalToolModel = providers.filter(provider => provider.status === 'available').flatMap(provider => provider.models)
    .filter(candidate => candidate.kind === 'local' && candidate.capabilities?.includes('tools'))
    .sort((a, b) => Number(b.id === selectedModel?.id && b.providerId === selectedModel?.providerId) -
      Number(a.id === selectedModel?.id && a.providerId === selectedModel?.providerId))[0];
  const codexEngineeringAvailable = codexEngineeringStatusQuery.data?.available === true;
  const selectedEngineeringEngine = privacy === 'cloud-assisted' && codexEngineeringAvailable
    ? effectiveTaskExecutionEngine(privacy, engineeringEngine) : 'native';
  const currentConversationNeedsModel = taskExecutionRequiresModel(conversationMode, privacy, selectedEngineeringEngine);
  const currentConversationCanRun = !currentConversationNeedsModel || Boolean(selectedModel);
  const advertisedReasoningEfforts = selectedModel?.reasoningEfforts ?? [];
  const selectedReasoningEffort = reasoningEffort !== 'automatic' && advertisedReasoningEfforts.includes(reasoningEffort)
    ? reasoningEffort : undefined;
  const filteredProjects = projects.filter(project => project.name.toLowerCase().includes(search.toLowerCase()));
  const visibleConversations = conversationView === 'archived' ? archivedConversations
    : conversationView === 'trash' ? trashedConversations
      : conversationView === 'temporary' ? temporaryConversations : conversations;
  const filteredConversations = visibleConversations.filter(conversation => conversation.title.toLowerCase().includes(search.toLowerCase()));
  const isPersonalView = personalViews.has(primaryView);
  const selectedWorkspaceTask = tasks.find(task => task.id === selectedWorkspaceTaskId) ??
    [...tasks].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0] ?? null;
  const selectedWorkspaceTaskRef = useRef(selectedWorkspaceTask?.id ?? null);
  selectedWorkspaceTaskRef.current = selectedWorkspaceTask?.id ?? null;
  const conversationMutationBusy = conversationMutation !== null;
  const feedbackMutationBusy = Object.values(messageFeedbackStates).some(state => state.status === 'saving' || state.status === 'clearing');
  const conversationControlsBusy = busy || editBusy || conversationMutationBusy || Boolean(editingMessageId) || feedbackMutationBusy;
  const viewNeedsExistingChat = conversationView !== 'active' && !activeConversationId;
  const activeConversationExpired = Boolean(activeConversation?.expiresAt && Date.parse(activeConversation.expiresAt) <= currentTime);
  const activeConversationReadOnly = Boolean(activeConversation?.archivedAt || activeConversation?.deletedAt || activeConversationExpired);
  const conversationCanCompose = Boolean(activeConversationId && activeConversation && !activeConversationReadOnly &&
    ((conversationView === 'active' && !activeConversation.isTemporary) || (conversationView === 'temporary' && activeConversation.isTemporary)));
  const composerCanCompose = conversationCanCompose || (conversationView === 'active' && !activeConversationId && !conversationListBusy);
  const canStageAttachments = Boolean(activeProjectId && composerCanCompose && !busy && !attachmentSaveUncertain && !activeConversationReadOnly && conversationMode !== 'engineering');
  const imagePickerScope = JSON.stringify([activeProjectId, activeProjectScopeRef.current.generation, activeConversationId, conversationView, primaryView]);
  const imagePickerVisit = useRef({ scope: imagePickerScope, generation: 0 });
  if (imagePickerVisit.current.scope !== imagePickerScope) {
    imagePickerVisit.current = { scope: imagePickerScope, generation: imagePickerVisit.current.generation + 1 };
  }
  const imagePickerGeneration = imagePickerVisit.current.generation;
  const canAttachProjectImage = Boolean(canStageAttachments && activeConversationId && !activeConversation?.isTemporary &&
    conversationView === 'active' && !newerCursor && !editBusy && !editingMessageId && !conversationMutationBusy && !conversationListBusy);
  const temporaryConversationActive = Boolean(conversationView === 'temporary' && activeConversation?.isTemporary && !activeConversationExpired);
  const voiceTaskScope = activeProjectId && conversationView !== 'temporary'
    ? JSON.stringify([activeProjectId, activeProjectScopeRef.current.generation, activeConversationId, conversationView, privacy]) : null;
  const voiceTaskScopeRef = useRef(voiceTaskScope);
  voiceTaskScopeRef.current = voiceTaskScope;
  const audioImportScope = activeProjectId
    ? JSON.stringify([activeProjectId, activeProjectScopeRef.current.generation, activeConversationId, conversationView, privacy]) : null;
  const audioImportScopeRef = useRef(audioImportScope);
  audioImportScopeRef.current = audioImportScope;
  useEffect(() => {
    setVoiceTaskDraft(current => current && current.scope !== voiceTaskScope ? null : current);
  }, [voiceTaskScope]);

  useEffect(() => { setReasoningEffort('automatic'); }, [selectedModel?.providerId, selectedModel?.id]);
  useEffect(() => {
    if (privacy !== 'cloud-assisted' || !codexEngineeringAvailable) setEngineeringEngine('native');
  }, [privacy, codexEngineeringAvailable]);

  function updateStagedAttachments(update: StagedAttachment[] | ((current: StagedAttachment[]) => StagedAttachment[])) {
    const next = typeof update === 'function' ? update(stagedAttachmentsRef.current) : update;
    stagedAttachmentsRef.current = next;
    setStagedAttachments(next);
  }

  function confirmDiscardProjectInstructions(): boolean {
    const dirty = Boolean(dirtyProjectInstructionsIdRef.current);
    const decision = decideProjectInstructionsNavigation(projectInstructionsSavingRef.current, dirty,
      () => window.confirm('You have unsaved project instructions. Discard your changes and continue?'));
    if (decision === 'save-in-progress') {
      setNotice('Project instructions are still saving. Wait for the save to finish before navigating or disconnecting.');
      return false;
    }
    if (decision === 'discard-cancelled') return false;
    if (dirty) {
      dirtyProjectInstructionsIdRef.current = null;
      setDirtyProjectInstructionsId(null);
    }
    return true;
  }

  function openWorkspace(view: PrimaryView): boolean {
    if (view !== primaryView && !confirmDiscardProjectInstructions()) return false;
    setTaskSearchFocus(null);
    if (view !== 'chat' && searchNavigationRequest.current) {
      searchNavigationRequest.current.abort(); searchNavigationRequest.current = null; setNotice('');
    }
    if (view === 'artifacts') setSelectedProjectArtifactId(null);
    if (view === 'memory') setFocusedMemoryId(null);
    if (view === 'inbox') setFocusedInboxQuestionId(null);
    setPrimaryView(view);
    setMobilePanel('chat');
    return true;
  }

  /** Open the requested task and move keyboard focus to its detail heading. */
  function openTaskDetails(taskId: string) {
    if (!openWorkspace('tasks')) return;
    void tasksQuery.refetch();
    setSelectedWorkspaceTaskId(taskId);
    setTaskSearchFocus({ taskId, sequence: ++taskSearchFocusSequence.current });
  }

  function openChatWorkspace(view: 'chat' | 'developer' = 'chat'): boolean {
    if (view !== primaryView && !confirmDiscardProjectInstructions()) return false;
    setTaskSearchFocus(null);
    if (view !== 'chat' && searchNavigationRequest.current) {
      searchNavigationRequest.current.abort(); searchNavigationRequest.current = null; setNotice('');
    }
    setPrimaryView(view);
    setMobilePanel('chat');
    return true;
  }

  function focusWorkspaceAfterCommand(opened: boolean) {
    if (opened) requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-workspace-focus]')?.focus());
  }
  function openNewTask() {
    setSelectedWorkspaceTaskId(null);
    if (openWorkspace('home')) requestAnimationFrame(() => {
      const composer = document.getElementById('home-task-objective') as HTMLTextAreaElement | null;
      if (composer && !composer.disabled) composer.focus();
      else document.getElementById('project-context-select')?.focus();
    });
  }
  const workspaceCommands = [
    { id: 'new-task', label: 'Create a new task', keywords: 'add work', run: openNewTask },
    { id: 'new-chat', label: 'Start a new chat', keywords: 'conversation message', run: () => {
      if (openChatWorkspace('chat')) startNewConversation();
    } },
    ...workspaceNavItems.map(item => ({ id: item.id, label: `Open ${item.label}`, run: () => focusWorkspaceAfterCommand(openWorkspace(item.id)) })),
    { id: 'artifacts', label: 'Open Artifacts', run: () => focusWorkspaceAfterCommand(openWorkspace('artifacts')) },
    { id: 'settings', label: 'Open Settings', run: () => focusWorkspaceAfterCommand(openWorkspace('settings')) },
    { id: 'agents', label: 'Open personal agents', keywords: 'ECHA Agent background schedules', run: () => { setPersonalAgentFocusId(null); focusWorkspaceAfterCommand(openWorkspace('agents')); } },
    { id: 'chat', label: 'Open Chat', keywords: 'conversation assistant', run: () => focusWorkspaceAfterCommand(openChatWorkspace('chat')) },
    { id: 'developer', label: 'Open Developer', keywords: 'code terminal files', run: () => focusWorkspaceAfterCommand(openChatWorkspace('developer')) }
  ];

  function openProjectConversation(conversationId: string) {
    const conversation = projectConversationsQuery.data?.find(item => item.id === conversationId);
    if (!activeProjectId || !conversation || conversation.projectId !== activeProjectId) return;
    if (!openChatWorkspace('chat')) return;
    setConversationView('active');
    currentConversationRef.current = conversation.id;
    setActiveConversationId(conversation.id);
  }

  function openProjectKnowledgeSource(sourceId: string, sha256: string, trigger: HTMLButtonElement) {
    const projectId = activeProjectId;
    const source = projectKnowledgeSourcesQuery.data?.sources.find(item => item.sourceId === sourceId && item.sha256 === sha256);
    if (!client || !projectId || projectKnowledgeSourcesQuery.data?.projectId !== projectId || !source) return;
    if (!openChatWorkspace('developer')) return;
    void openKnowledgeSource({ sourceId: source.sourceId, sha256: source.sha256 }, trigger, true);
  }

  function canRestoreKnowledgeSourceTrigger(trigger: HTMLButtonElement | null | undefined): trigger is HTMLButtonElement {
    if (!trigger?.isConnected || trigger.disabled || trigger.getClientRects().length === 0 ||
        trigger.closest('[inert], [aria-hidden="true"]')) return false;
    const style = window.getComputedStyle(trigger);
    return style.display !== 'none' && style.visibility !== 'hidden';
  }

  function openProjectConversationHistory() {
    if (!openChatWorkspace('chat')) return;
    setConversationView('active');
    currentConversationRef.current = null;
    setActiveConversationId(null);
  }

  function openProjectArtifact(artifactId: string) {
    const artifact = projectContentArtifacts.find(item => item.id === artifactId && item.projectId === activeProjectId);
    if (!activeProjectId || !artifact || !openWorkspace('artifacts')) return;
    setSelectedProjectArtifactId(artifact.id);
  }

  useEffect(() => {
    feedbackOperationKeysRef.current.clear();
    setMessageFeedbackStates({});
  }, [activeProjectId, activeConversationId]);

  function messageFeedbackRating(message: Message): MessageFeedbackRating | null {
    const state = messageFeedbackStates[message.id];
    return state && Object.hasOwn(state, 'rating') ? state.rating ?? null : message.feedback?.rating ?? null;
  }

  async function toggleMessageFeedback(message: Message, desiredRating: MessageFeedbackRating) {
    if (!client || !activeProjectId || !activeConversationId || message.role !== 'assistant' || !message.id ||
        message.conversationId !== activeConversationId || activeConversationReadOnly || feedbackMutationBusy) return;
    const projectId = activeProjectId;
    const conversationId = activeConversationId;
    const clear = messageFeedbackRating(message) === desiredRating;
    const signature = JSON.stringify([projectId, conversationId, message.id, clear ? 'clear' : desiredRating]);
    const previousOperation = feedbackOperationKeysRef.current.get(message.id);
    const key = previousOperation?.signature === signature ? previousOperation.key : crypto.randomUUID();
    feedbackOperationKeysRef.current.set(message.id, { signature, key });
    setMessageFeedbackStates(current => ({ ...current, [message.id]: { status: clear ? 'clearing' : 'saving' } }));
    try {
      const result = clear
        ? await client.clearMessageFeedback(projectId, conversationId, message.id, key)
        : await client.saveMessageFeedback(projectId, conversationId, message.id, desiredRating, key);
      if (clear ? result.feedback !== null : result.feedback?.rating !== desiredRating) {
        throw new Error('The server did not confirm the requested feedback state. Select the vote again to retry safely.');
      }
      feedbackOperationKeysRef.current.delete(message.id);
      const confirmedRating = result.feedback?.rating ?? null;
      if (currentConversationRef.current === conversationId) {
        setMessages(current => current.map(item => item.id !== message.id ? item : result.feedback
          ? { ...item, feedback: result.feedback } : { ...item, feedback: undefined }));
      }
      setMessageFeedbackStates(current => ({ ...current, [message.id]: {
        status: 'saved', rating: confirmedRating
      } }));
    } catch (problem) {
      setMessageFeedbackStates(current => ({ ...current, [message.id]: { status: 'error', error: friendlyError(problem) } }));
    }
  }

  useEffect(() => {
    const previous = attachmentScopeRef.current;
    const next = { projectId: activeProjectId, conversationId: activeConversationId };
    if (previous.projectId === next.projectId && previous.conversationId === next.conversationId) return;
    attachmentScopeRef.current = next;
    attachmentPreviewRequestIdRef.current++;
    attachmentPreviewRequestRef.current?.abort();
    attachmentPreviewRequestRef.current = null;
    setAttachmentPreview(null);
    setAttachmentInputError('');
    if (preserveAttachmentScopeChangeRef.current) {
      preserveAttachmentScopeChangeRef.current = false;
      return;
    }
    const previousStaging = stagedAttachmentsRef.current;
    stagedAttachmentsRef.current = [];
    setStagedAttachments([]);
    attachmentSaveOperationRef.current = null;
    setAttachmentSaveUncertain(false);
    if (client && previous.projectId && previous.conversationId) {
      for (const staged of previousStaging) {
        if (staged.attachment) void client.deleteAttachment(previous.projectId, previous.conversationId, staged.attachment.id).catch(() => {});
      }
    }
    if (attachmentFileInputRef.current) attachmentFileInputRef.current.value = '';
  }, [client, activeProjectId, activeConversationId]);

  useEffect(() => {
    if (deleteConfirmId) requestAnimationFrame(() => deleteConversationConfirmButtonRef.current?.focus());
    else if (permanentDeleteConfirmId) requestAnimationFrame(() => permanentDeleteCancelRef.current?.focus());
  }, [deleteConfirmId, permanentDeleteConfirmId]);

  useEffect(() => {
    if (!permanentDeleteConfirmId || !purgeReviewQuery.data?.eligible || purgeReviewQuery.isFetching) return;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === permanentDeleteCancelRef.current) permanentDeleteButtonRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [permanentDeleteConfirmId, purgeReviewQuery.data, purgeReviewQuery.isFetching]);

  useEffect(() => {
    if (!client || !activeProjectId || !activeConversation?.isTemporary || !activeConversation.expiresAt) return;
    const conversationId = activeConversation.id;
    const expiresAt = Date.parse(activeConversation.expiresAt);
    const expiryTimer = window.setTimeout(() => {
      const now = Date.now();
      clearConversationDraft(conversationId);
      setCurrentTime(now);
      if (currentConversationRef.current === conversationId) {
        currentConversationRef.current = null;
        setActiveConversationId(null);
        setMessages([]); setOlderCursor(null); setLoadingOlder(false);
        olderRequest.current?.abort(); olderRequest.current = null;
        setNotice('Temporary chat expired and is now read-only. It no longer appears in the Temporary view.');
      }
      client.conversations(activeProjectId, 'temporary')
        .then(result => setTemporaryConversations(result.conversations))
        .catch(() => setError('The temporary chat expired, but its list could not be refreshed.'));
    }, Math.max(0, expiresAt - Date.now() + 25));
    const labelTimer = window.setInterval(() => setCurrentTime(Date.now()), 30_000);
    return () => { window.clearTimeout(expiryTimer); window.clearInterval(labelTimer); };
  }, [client, activeProjectId, activeConversation?.id, activeConversation?.isTemporary, activeConversation?.expiresAt, clearConversationDraft]);

  useEffect(() => {
    if (!client) return;
    const controller = new AbortController();
    modelsRequestRef.current?.abort(); modelsRequestRef.current = controller;
    setModelsLoading(true); setModelsError('');
    client.models(privacy, controller.signal).then(modelResult => {
      if (modelsRequestRef.current === controller) setProviderSnapshot({ privacy, providers: modelResult.providers });
    }).catch(() => {
      if (!controller.signal.aborted && modelsRequestRef.current === controller) setModelsError('Could not load model catalogs. Try refreshing.');
    }).finally(() => {
      if (modelsRequestRef.current === controller) { modelsRequestRef.current = null; setModelsLoading(false); }
    });
    return () => { modelsRequestRef.current?.abort(); modelsRequestRef.current = null; };
  }, [client, privacy]);

  useEffect(() => {
    if (projectsQuery.error) setError(friendlyError(projectsQuery.error));
  }, [projectsQuery.error]);

  useEffect(() => {
    if (tasksQuery.error) setError(friendlyError(tasksQuery.error));
  }, [tasksQuery.error]);

  useEffect(() => {
    if (!activeProjectId && projects[0]) selectActiveProject(projects[0].id);
  }, [activeProjectId, projects, selectActiveProject]);

  useEffect(() => {
    knowledgeSearchRequestRef.current?.abort();
    knowledgeSearchRequestRef.current = null;
    setKnowledgeSearchMode('lexical');
    setKnowledgeQuery('');
    setKnowledgeSearchState('idle');
    setKnowledgeIndexNotice('');
    setKnowledgeBusy(false);
    knowledgeSourceRequestIdRef.current++;
    knowledgeSourceRequestRef.current?.abort();
    knowledgeSourceRequestRef.current = null;
    knowledgeSourceTriggerRef.current = null;
    knowledgeSourceReturnPanelRef.current = null;
    setKnowledgeSourceReturnFocus(false);
    setKnowledgeSource(null); setKnowledgeSourceError(''); setKnowledgeSourceBusy(null);
    setPluginEnableTargetId(null);
    setDeveloperStateProjectId(activeProjectId);
    setDeveloperStateScopeGeneration(activeProjectScopeRef.current.generation);
    setTerminalOutput('');
    setTerminalApprovalId('');
    setPatchProposalIds([]);
    setPatchProposal(null);
    setApprovedPatchId('');
    setApprovedPatchProposalId('');
    setAppliedPatchId('');
    setPatchRecovery(null);
    patchReviewRequest.current++;
    setTerminalObjectId('');
    documentParseControllerRef.current?.abort();
    documentParseControllerRef.current = null;
    setDocumentFile(null);
    setDocumentBusy(false);
    setDocumentError('');
    setParsedDocument(null);
    setParsedDocumentProjectId(null);
    setVisibleDocumentChunkCount(6);
    if (documentFileInputRef.current) documentFileInputRef.current.value = '';
    if (!client || !activeProjectId) {
      memoryRequests.current.cancel(); appliedMemoryQuery.current = '';
      setConversations([]); setArchivedConversations([]); setTrashedConversations([]); setTemporaryConversations([]); setConversationView('active'); setConversationListBusy(false); setConversationListProjectId(null); setConversationListError('');
      setMemories([]); setMemoryCount(null); setMemoryCountProjectId(null); setMemoryLoading(false); setMemoryError(''); setMemorySettings({ autoCaptureEnabled: false, retentionDays: 365 }); setMemoryCaptureStatus({ queued: 0, processing: 0, completed: 0, skipped: 0, failed: 0 }); setKnowledgeIndex({ rootPath: null, documentCount: 0, indexedAt: null }); setKnowledgeIndexProjectId(null); setKnowledgeIndexLoading(false); setKnowledgeIndexError(''); setKnowledgeResults([]); setKnowledgeNeedsSync(false); setKnowledgeStaleCount(0); setTerminalHistory([]); setTerminalSession(null); return;
    }
    let cancelled = false;
    const memoryGeneration = activeProjectScopeRef.current.generation;
    memoryRequests.current.cancel(); appliedMemoryQuery.current = '';
    setMemoryQuery('');
    newConversationProjectRef.current = null;
    setConversationView('active');
    setConversations([]); setArchivedConversations([]); setTrashedConversations([]); setTemporaryConversations([]);
    setConversationListProjectId(null); setConversationListError('');
    setActiveConversationId(null);
    currentConversationRef.current = null;
    setMessages([]);
    setMemories([]);
    setMemoryCount(null); setMemoryCountProjectId(null);
    setMemoryLoading(true); setMemoryError('');
    setMemorySettings({ autoCaptureEnabled: false, retentionDays: 365 });
    setMemoryCaptureStatus({ queued: 0, processing: 0, completed: 0, skipped: 0, failed: 0 });
    setKnowledgeIndex({ rootPath: null, documentCount: 0, indexedAt: null });
    setKnowledgeIndexProjectId(null); setKnowledgeIndexLoading(true); setKnowledgeIndexError('');
    setKnowledgeResults([]); setKnowledgeNeedsSync(false); setKnowledgeStaleCount(0);
    setTerminalHistory([]);
    setTerminalSession(null);
    setPluginEnableTargetId(null);
    readMemoryList(client, activeProjectId, memoryGeneration, 'list').catch(problem => { if (!cancelled && matchesProjectScope(activeProjectScopeRef.current, activeProjectId, memoryGeneration)) { setMemoryCount(null); setMemoryCountProjectId(activeProjectId); setMemoryError(friendlyError(problem)); setError(friendlyError(problem)); } })
      .finally(() => { if (!cancelled) setMemoryLoading(false); });
    client.memorySettings(activeProjectId).then(result => { if (!cancelled) setMemorySettings(result.settings); }).catch(problem => { if (!cancelled) setError(friendlyError(problem)); });
    client.memoryCaptureStatus(activeProjectId).then(result => { if (!cancelled) setMemoryCaptureStatus(result.status); }).catch(() => {});
    client.knowledgeIndex(activeProjectId).then(result => { if (!cancelled) { setKnowledgeIndex(result.index); setKnowledgeIndexProjectId(activeProjectId); setKnowledgeIndexError(''); } })
      .catch(problem => { if (!cancelled) { setKnowledgeIndexProjectId(activeProjectId); setKnowledgeIndexError(friendlyError(problem)); setError(friendlyError(problem)); } })
      .finally(() => { if (!cancelled) setKnowledgeIndexLoading(false); });
    client.terminalSessions(activeProjectId).then(sessionResult => {
      if (cancelled) return;
      setTerminalHistory(sessionResult.sessions);
      const latestSession = sessionResult.sessions[0];
      if (latestSession) client.terminalSession(activeProjectId, latestSession.id)
        .then(snapshot => { if (!cancelled) setTerminalSession(snapshot); }).catch(() => {});
    }).catch(problem => { if (!cancelled) setError(friendlyError(problem)); });
    const timer = window.setInterval(() => {
      client.memoryCaptureStatus(activeProjectId).then(result => { if (!cancelled) setMemoryCaptureStatus(result.status); }).catch(() => {});
      client.terminalSessions(activeProjectId).then(result => { if (!cancelled) setTerminalHistory(result.sessions); }).catch(() => {});
      const sessionId = terminalSessionIdRef.current;
      if (sessionId) client.terminalSession(activeProjectId, sessionId).then(result => { if (!cancelled) setTerminalSession(result); }).catch(() => {});
    }, 6000);
    return () => {
      cancelled = true;
      memoryRequests.current.cancel();
      window.clearInterval(timer);
      documentParseControllerRef.current?.abort();
      documentParseControllerRef.current = null;
    };
  }, [client, activeProjectId]);

  useEffect(() => {
    if (!client || !activeProjectId) return;
    let cancelled = false;
    const controller = new AbortController();
    setConversationListBusy(true);
    setConversationListError('');
    const archivedRequest = conversationView === 'archived'
      ? Promise.resolve(null)
      : client.conversations(activeProjectId, 'archived', controller.signal);
    const trashRequest = conversationView === 'trash'
      ? Promise.resolve(null)
      : client.conversations(activeProjectId, 'trash', controller.signal);
    Promise.all([client.conversations(activeProjectId, conversationView, controller.signal), archivedRequest, trashRequest]).then(([viewResult, archivedResult, trashResult]) => {
      if (cancelled) return;
      const currentList = viewResult.conversations;
      setConversationListProjectId(activeProjectId);
      if (conversationView === 'active') setConversations(currentList);
      if (conversationView === 'archived') setArchivedConversations(currentList);
      if (conversationView === 'trash') setTrashedConversations(currentList);
      if (conversationView === 'temporary') setTemporaryConversations(currentList);
      if (archivedResult) setArchivedConversations(archivedResult.conversations);
      if (trashResult) setTrashedConversations(trashResult.conversations);
      if (!currentConversationRef.current && newConversationProjectRef.current !== activeProjectId && currentList[0]) {
        currentConversationRef.current = currentList[0].id;
        setActiveConversationId(currentList[0].id);
      }
    }).catch(problem => { if (!cancelled && !controller.signal.aborted) { setConversationListError(friendlyError(problem)); setError(friendlyError(problem)); } })
      .finally(() => { if (!cancelled) setConversationListBusy(false); });
    return () => { cancelled = true; controller.abort(); };
  }, [client, activeProjectId, conversationView]);

  useEffect(() => {
    if (!client || !activeProjectId) { setActivityStreamStatus('idle'); return; }
    const apiClient = client;
    const projectId = activeProjectId;
    const projectScopeGeneration = activeProjectScopeRef.current.generation;
    let cancelled = false;
    let streamOpened = false;
    const streamRetry = new ProjectStreamRetry();
    const eventCursor = new ProjectEventCursor();
    let retryTimer: number | null = null;
    let streamController: AbortController | null = null;

    function scheduleReconnect(retryAfterMs?: number) {
      if (cancelled) return;
      setActivityStreamStatus('reconnecting');
      const delay = streamRetry.nextDelay(Date.now(), retryAfterMs);
      retryTimer = window.setTimeout(() => { void connect(); }, delay);
    }

    function receiveEvent(rawEvent: unknown) {
      if (!matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) return;
      if (!isProjectEvent(rawEvent, projectId)) throw new Error('ECHA_PROJECT_EVENT_INVALID');
      const event = rawEvent;
      if (!eventCursor.accept(event.sequence, event.id)) return;
      queryClient.setQueryData<ProjectEvent[]>(queryKeys.recentEvents(projectId), current => {
        const events = current ?? [];
        if (events.some(item => item.sequence === event.sequence || item.id === event.id)) return events;
        return [...events, event].sort((left, right) => left.sequence - right.sequence).slice(-100);
      });
      if (event.type.startsWith('task.')) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) });
        void queryClient.invalidateQueries({ queryKey: ['task-follow-up-eligibility', projectId] });
        void queryClient.invalidateQueries({ queryKey: queryKeys.inbox(projectId) });
        void queryClient.invalidateQueries({ queryKey: queryKeys.personalAgentActivity(projectId) });
        void queryClient.invalidateQueries({ queryKey: queryKeys.agentRuns(projectId) });
      }
      if (event.type.startsWith('agent.')) void queryClient.invalidateQueries({ queryKey: queryKeys.agentRuns(projectId) });
      if (event.type.startsWith('personal-agent.')) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.personalAgentActivity(projectId) });
        void queryClient.invalidateQueries({ queryKey: queryKeys.personalAgents(projectId) });
      }
      if (event.type.startsWith('patch.') || event.type.startsWith('tool.')) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.inbox(projectId) });
        void queryClient.invalidateQueries({ queryKey: ['task-follow-up-eligibility', projectId] });
        if (event.type.startsWith('patch.')) void queryClient.invalidateQueries({ queryKey: ['task-patch-reviews', projectId] });
      }
      if (event.type.startsWith('project.')) void queryClient.invalidateQueries({ queryKey: queryKeys.projects });
      if (event.type === 'project.privacy-updated') void queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'privacy'], exact: true });
      if (event.type.startsWith('plugin.')) void queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'plugins'] });
      if (event.type.startsWith('remote.')) void queryClient.invalidateQueries({ queryKey: ['remote-workers', projectId] });
      if (event.type.startsWith('artifact.')) void queryClient.invalidateQueries({ queryKey: queryKeys.artifacts(projectId) });
      if (event.type.startsWith('knowledge.')) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.knowledgeSources(projectId) });
        void queryClient.invalidateQueries({ queryKey: semanticKnowledgeKey(projectId) });
      }
      if (knowledgeRefreshChanged(event.type)) {
        void queryClient.invalidateQueries({ queryKey: ['project', projectId, 'knowledge-refresh'] });
      }
      if (knowledgeIndexChanged(event.type)) {
        // Search and preview responses can arrive after a background sync.
        // Fence both requests before removing results from the old generation.
        knowledgeSearchRequestRef.current?.abort(); knowledgeSearchRequestRef.current = null;
        knowledgeSourceRequestIdRef.current++;
        knowledgeSourceRequestRef.current?.abort(); knowledgeSourceRequestRef.current = null;
        setKnowledgeBusy(false); setKnowledgeResults([]); setKnowledgeNeedsSync(false); setKnowledgeStaleCount(0);
        setKnowledgeSearchState('idle');
        setKnowledgeSource(null); setKnowledgeSourceBusy(null);
        setKnowledgeSourceReturnFocus(false); knowledgeSourceTriggerRef.current = null;
        knowledgeSourceFocusOutcomeRef.current = 'preserve';
        setKnowledgeSourceError(''); setKnowledgeIndexNotice('The project knowledge index changed. Search again to see current results.');
        if (document.activeElement?.closest('#knowledge-source-preview, .knowledge-results, .knowledge-source-loading')) {
          requestAnimationFrame(() => {
            const target = ['knowledge-query', 'message-draft', 'workspace-projects']
              .map(id => document.getElementById(id)).find(element => element?.getClientRects().length);
            target?.focus();
          });
        }
      }
      if (event.type.startsWith('conversation.')) void queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'conversations']
      });
      if (event.type.startsWith('memory.')) {
        memoryRequests.current.changed();
        void refreshMemoryLists(apiClient, projectId, projectScopeGeneration);
      }
      if (event.type.startsWith('memory.')) apiClient.memoryCaptureStatus(projectId)
        .then(result => { if (matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) setMemoryCaptureStatus(result.status); }).catch(() => {});
      if (event.type.startsWith('knowledge.')) apiClient.knowledgeIndex(projectId)
        .then(result => { if (matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) { setKnowledgeIndex(result.index); setKnowledgeIndexProjectId(projectId); setKnowledgeIndexError(''); } })
        .catch(problem => { if (matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) { setKnowledgeIndexProjectId(projectId); setKnowledgeIndexError(friendlyError(problem)); } });
      if (event.type.startsWith('terminal.session-')) {
        apiClient.terminalSessions(projectId).then(result => {
          if (matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) setTerminalHistory(result.sessions);
        }).catch(() => {});
        const sessionId = terminalSessionIdRef.current;
        if (sessionId) apiClient.terminalSession(projectId, sessionId).then(result => {
          if (matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) setTerminalSession(result);
        }).catch(() => {});
      }
      const payload = event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
        ? event.payload as Record<string, unknown> : undefined;
      if (event.type === 'patch.proposed' && typeof payload?.id === 'string') {
        setDeveloperStateProjectId(projectId);
        setDeveloperStateScopeGeneration(projectScopeGeneration);
        setPatchProposalIds(current => [...new Set([...current, payload.id as string])]);
      }
      if (event.type === 'message.created' && payload?.conversationId === currentConversationRef.current) {
        const conversationId = currentConversationRef.current;
        if (!conversationId) return;
        apiClient.messages(projectId, conversationId)
          .then(result => {
            if (matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration) && currentConversationRef.current === conversationId) {
              // A search window may end before the newest page. Keep its history contiguous.
              if (!newerCursorRef.current) setMessages(current => mergeHistory(current, result.messages));
            }
          }).catch(() => {});
      }
    }

    async function connect() {
      if (cancelled) return;
      setActivityStreamStatus(streamOpened ? 'reconnecting' : 'connecting');
      try {
        if (!eventCursor.initialized) {
          const initialEvents = await queryClient.fetchQuery(recentProjectEventsQueryOptions(apiClient, projectId));
          eventCursor.seed(initialEvents.map(event => event.sequence), initialEvents.map(event => event.id));
        }
        if (cancelled) return;
        const controller = new AbortController();
        streamController = controller;
        await apiClient.events(projectId, eventCursor.after, controller.signal, receiveEvent, () => {
          if (cancelled) return;
          streamOpened = true;
          streamRetry.connected(Date.now());
          setActivityStreamStatus('connected');
        });
        if (!cancelled && !controller.signal.aborted) scheduleReconnect();
      } catch (problem) {
        if (cancelled || streamController?.signal.aborted) return;
        if (problem instanceof ApiError && [401, 403, 404].includes(problem.status)) {
          setActivityStreamStatus('offline');
          return;
        }
        scheduleReconnect(problem instanceof ApiError ? problem.retryAfterMs : undefined);
      }
    }

    void connect();
    return () => {
      cancelled = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      streamController?.abort();
    };
  }, [client, activeProjectId, queryClient, activityStreamRetry]);

  useEffect(() => {
    olderRequest.current?.abort();
    olderRequest.current = null;
    setLoadingOlder(false);
    newerRequest.current?.abort(); newerRequest.current = null; setLoadingNewer(false);
    if (activeConversationId && searchLoadedConversation.current === activeConversationId) {
      searchLoadedConversation.current = null;
      return;
    }
    newerCursorRef.current = null; setNewerCursor(null);
    setOlderCursor(null);
    if (!client || !activeProjectId || !activeConversationId) { setMessages([]); return; }
    const controller = new AbortController();
    messageLoadRequest.current = controller;
    client.messages(activeProjectId, activeConversationId, undefined, controller.signal).then(result => {
      if (!controller.signal.aborted) {
        setMessages(current => mergeHistory(current.filter(message => message.conversationId === activeConversationId), result.messages));
        setOlderCursor(result.nextBefore);
      }
    }).catch(problem => { if (!controller.signal.aborted) setError(friendlyError(problem)); });
    return () => {
      controller.abort();
      if (messageLoadRequest.current === controller) messageLoadRequest.current = null;
      olderRequest.current?.abort();
    };
  }, [client, activeProjectId, activeConversationId]);

  useEffect(() => {
    setEditingMessageId(null);
    setEditingMessageDraft('');
  }, [activeProjectId, activeConversationId]);

  useEffect(() => { terminalSessionIdRef.current = terminalSession?.id ?? null; }, [terminalSession]);


  async function loadOlderMessages() {
    if (!client || !activeProjectId || !activeConversationId || !olderCursor || olderRequest.current) return;
    const controller = new AbortController();
    olderRequest.current = controller;
    setLoadingOlder(true);
    try {
      const page = await client.messages(activeProjectId, activeConversationId, olderCursor, controller.signal);
      if (!controller.signal.aborted && currentConversationRef.current === activeConversationId) {
        setMessages(current => mergeHistory(page.messages, current));
        setOlderCursor(page.nextBefore);
      }
    } catch (problem) {
      if (!controller.signal.aborted) setError(friendlyError(problem));
    } finally {
      if (olderRequest.current === controller) {
        olderRequest.current = null;
        setLoadingOlder(false);
      }
    }
  }

  async function loadNewerMessages() {
    const cursor = newerCursorRef.current;
    if (!client || !activeProjectId || !activeConversationId || !cursor || newerRequest.current) return;
    const controller = new AbortController();
    newerRequest.current = controller; setLoadingNewer(true);
    try {
      const page = await client.messagesAfter(activeProjectId, activeConversationId, cursor, controller.signal,
        conversationView === 'archived' ? 'archived' : 'active');
      if (controller.signal.aborted || currentConversationRef.current !== activeConversationId) return;
      if (page.messages.length > 50 || page.messages.some(message => message.conversationId !== activeConversationId) ||
          (page.nextAfter !== null && (page.nextAfter === cursor || !page.messages.some(message => message.id === page.nextAfter)))) throw new Error('Invalid conversation page');
      setMessages(current => mergeHistory(current, page.messages));
      newerCursorRef.current = page.nextAfter; setNewerCursor(page.nextAfter);
    } catch (problem) { if (!controller.signal.aborted) setError(friendlyError(problem)); }
    finally { if (newerRequest.current === controller) { newerRequest.current = null; setLoadingNewer(false); } }
  }

  async function returnToLatestMessages() {
    if (!client || !activeProjectId || !activeConversationId || newerRequest.current) return;
    const controller = new AbortController(); newerRequest.current = controller; setLoadingNewer(true);
    try {
      const page = await client.messages(activeProjectId, activeConversationId, undefined, controller.signal);
      if (controller.signal.aborted || currentConversationRef.current !== activeConversationId) return;
      setMessages(page.messages); setOlderCursor(page.nextBefore);
      newerCursorRef.current = null; setNewerCursor(null);
      requestAnimationFrame(() => viewport.jumpToLatest());
    } catch (problem) { if (!controller.signal.aborted) setError(friendlyError(problem)); }
    finally { if (newerRequest.current === controller) { newerRequest.current = null; setLoadingNewer(false); } }
  }

  async function connect(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const candidate = tokenInput.trim();
    if (candidate.length < 32) { setError('Enter the API token configured for the local server.'); return; }
    setConnecting(true); setError('');
    try {
      await createApi(candidate).projects();
      projectInstructionsSessionGenerationRef.current += 1;
      queryClient.clear();
      selectActiveProject(null);
      setActiveConversationId(null);
      setConversations([]); setArchivedConversations([]); setTrashedConversations([]); setTemporaryConversations([]);
      setMessages([]);
      setToken(candidate);
      void taskReviewRecovery.unlock(candidate);
      setTokenInput('');
    } catch (problem) { setError(friendlyError(problem)); }
    finally { setConnecting(false); }
  }

  function clearStreamingResponse() {
    streamingStore.clear();
  }

  function disconnect() {
    if (conversationMutationRef.current) return;
    if (!confirmDiscardProjectInstructions()) return;
    projectInstructionsSessionGenerationRef.current += 1;
    requestRef.current?.abort();
    requestRef.current = null;
    setBusy(false); setEditBusy(false);
    clearStreamingResponse();
    queryClient.clear();
    clearDrafts();
    developerNewFileDrafts.clear();
    developerFileDraftStore.clear();
    homeTaskDraft.clear();
    taskCreationKeys.current?.clear();
    const reviewRecoveryCleared = taskReviewRecovery.disconnect();
    setToken(''); setTokenInput(''); setConversations([]); setArchivedConversations([]); setTrashedConversations([]); setTemporaryConversations([]); setMessages([]);
    selectActiveProject(null); setActiveConversationId(null);
    setError(reviewRecoveryCleared ? '' : 'Browser storage could not be cleared. Close this tab to remove its session data.'); setNotice('');
  }

  async function refreshModels() {
    if (!client) return;
    modelsRequestRef.current?.abort();
    const controller = new AbortController(); modelsRequestRef.current = controller;
    setModelsLoading(true); setModelsError('');
    try {
      const result = await client.models(privacy, controller.signal, true);
      if (modelsRequestRef.current !== controller) return;
      setProviderSnapshot({ privacy, providers: result.providers });
      if (privacy === 'local-only') await visionModelsQuery.refetch();
      if (modelsRequestRef.current !== controller) return;
      setNotice('Model status refreshed.'); setError('');
    }
    catch { if (!controller.signal.aborted && modelsRequestRef.current === controller) setModelsError('Could not refresh model catalogs. Try again.'); }
    finally { if (modelsRequestRef.current === controller) { modelsRequestRef.current = null; setModelsLoading(false); } }
  }

  function changePrivacyMode(next: Privacy) {
    if (next === 'local-only' && privacy === 'cloud-assisted' && requestRef.current) {
      // The in-flight request captured the previous routing policy. Stop it
      // before accepting the stricter mode. Previously sent data cannot be recalled.
      requestRef.current.abort();
      setNotice('Local-only mode enabled. The previous request was stopped. Data already sent cannot be recalled.');
    }
    if (next === 'cloud-assisted' && privacy === 'local-only') {
      setCloudDisclosureOpen(true);
      return;
    }
    setCloudDisclosureOpen(false);
    setPrivacy(next);
    setModelKey('');
    setReasoningEffort('automatic');
    if (next === 'local-only') setEngineeringEngine(current => effectiveTaskExecutionEngine(next, current));
  }

  async function checkCodexAppServer() {
    if (!client || codexChecking) return;
    setCodexChecking(true);
    setCodexProbe(null);
    try {
      const result = await client.probeCodexAppServer();
      setCodexProbe(result);
      setNotice(result.available
        ? `Codex App Server connected${result.version ? ` (${result.version})` : ''}. The probe started no thread or model turn.`
        : `Codex App Server is unavailable (${result.reason}). No task data was sent.`);
    } catch (problem) {
      setError(friendlyError(problem));
    } finally { setCodexChecking(false); }
  }

  async function createProject(name: string): Promise<boolean> {
    if (!client || !name.trim() || busy || editBusy || conversationMutationRef.current) return false;
    if (projectInstructionsSavingRef.current) {
      setNotice('Project instructions are still saving. Wait for the save to finish before creating or selecting a project.');
      return false;
    }
    try {
      const project = await client.createProject(name.trim());
      queryClient.setQueryData<Project[]>(queryKeys.projects, current => updateQueryList(current, existing => [project, ...existing.filter(item => item.id !== project.id)]));
      if (project.id !== activeProjectId && !confirmDiscardProjectInstructions()) {
        setProjectName(''); setShowProjectForm(false); setError('');
        setNotice('Project created. Your current project stayed selected so you can keep its unsaved instructions.');
        return true;
      }
      selectActiveProject(project.id); setProjectName(''); setShowProjectForm(false); setError('');
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasks(project.id) });
      return true;
    } catch (problem) { setError(friendlyError(problem)); return false; }
  }

  async function addProject(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await createProject(projectName.trim());
  }

  function startNewConversation() {
    if (!activeProjectId || conversationControlsBusy || attachmentSaveUncertain) return;
    newConversationProjectRef.current = activeProjectId;
    currentConversationRef.current = null;
    setConversationView('active');
    setActiveConversationId(null);
    setNewConversationMode('chat');
    setMessages([]); setOlderCursor(null); setNewerCursor(null);
    setConversationActionsId(null); setMobilePanel('chat');
    setError(''); setNotice('');
    requestAnimationFrame(() => document.getElementById('message-draft')?.focus());
  }

  async function addConversation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || !activeProjectId || !conversationTitle.trim() || busy || editBusy || conversationMutationRef.current || conversationView !== 'active') return;
    try {
      const conversation = await client.createConversation(activeProjectId, conversationTitle.trim(), { mode: newConversationMode });
      setConversations(current => [conversation, ...current]);
      newConversationProjectRef.current = null;
      setActiveConversationId(conversation.id); currentConversationRef.current = conversation.id;
      setConversationTitle(''); setShowConversationForm(false); setMobilePanel('chat'); setError('');
    } catch (problem) { setError(friendlyError(problem)); }
  }

  async function startTemporaryConversation() {
    if (!client || !activeProjectId || busy || editBusy || conversationMutationRef.current || !['active', 'temporary'].includes(conversationView)) return;
    try {
      const conversation = await client.createConversation(activeProjectId, 'Temporary chat', { temporary: true });
      if (!conversation.isTemporary || !conversation.expiresAt || conversation.parentId !== null) throw new Error('The server did not confirm the temporary chat expiry.');
      setTemporaryConversations(current => [conversation, ...current.filter(item => item.id !== conversation.id)]);
      setConversationView('temporary');
      setActiveConversationId(conversation.id); currentConversationRef.current = conversation.id;
      setMessages([]); setOlderCursor(null); setConversationActionsId(null); setShowConversationForm(false); setMobilePanel('chat');
      setNotice('Temporary chat started. It expires in 24 hours and is excluded from saved memory and normal history.'); setError('');
    } catch (problem) { setError(friendlyError(problem)); }
  }

  async function branchConversation() {
    if (!client || !activeProjectId || !activeConversation || activeConversation.archivedAt || activeConversation.deletedAt || activeConversation.isTemporary || busy || editBusy || editingMessageId || conversationMutationRef.current) return;
    try {
      const branch = await client.createConversation(activeProjectId, `${activeConversation.title} · branch`, { parentId: activeConversation.id });
      setConversations(current => [branch, ...current]);
      setActiveConversationId(branch.id); currentConversationRef.current = branch.id;
      setNotice('Branch created with a copy of this conversation’s message history.'); setError('');
    } catch (problem) { setError(friendlyError(problem)); }
  }

  async function changeConversationMode(mode: ConversationMode) {
    if (!['chat', 'engineering', 'research'].includes(mode) || busy || editBusy || conversationModeBusy || activeConversationReadOnly ||
        conversationView === 'archived' || conversationView === 'trash' || conversationView === 'temporary') return;
    if (!activeConversationId) { setNewConversationMode(mode); setError(''); return; }
    if (!client || !activeProjectId || activeConversation?.mode === mode) return;
    setConversationModeBusy(true); setError(''); setNotice('');
    try {
      const updated = await client.updateConversationMode(activeProjectId, activeConversationId, mode);
      const replace = (items: Conversation[]) => items.map(item => item.id === updated.id ? updated : item);
      setConversations(replace); setArchivedConversations(replace); setTrashedConversations(replace); setTemporaryConversations(replace);
      setNotice(`${mode === 'engineering' ? 'Engineering' : mode === 'research' ? 'Research' : 'Chat'} mode saved for this conversation.`);
    } catch (problem) { setError(friendlyError(problem)); }
    finally { setConversationModeBusy(false); }
  }

  function focusConversationAfterAction(conversationId?: string) {
    window.requestAnimationFrame(() => {
      const target = conversationId ? conversationNavButtonRefs.current.get(conversationId) : null;
      (target?.isConnected ? target : conversationViewSelectRef.current)?.focus();
    });
  }

  function openConversationActions(conversation: Conversation) {
    if (busy || editBusy || conversationMutationRef.current) return;
    const nextId = conversationActionsId === conversation.id ? null : conversation.id;
    setConversationActionsId(nextId);
    setDeleteConfirmId(null); setPermanentDeleteConfirmId(null);
    setRenamingConversationId(null);
    setConversationNameDraft('');
  }

  function startConversationRename(conversation: Conversation) {
    if (busy || editBusy || conversationMutationRef.current || conversation.archivedAt || conversation.deletedAt || conversation.isTemporary) return;
    setConversationActionsId(conversation.id);
    setRenamingConversationId(conversation.id);
    setConversationNameDraft(conversation.title);
    setError('');
  }

  function cancelConversationRename(conversationId: string) {
    setRenamingConversationId(null);
    setConversationNameDraft('');
    setConversationActionsId(null);
    focusConversationAfterAction(conversationId);
  }

  async function renameConversation(event: React.FormEvent<HTMLFormElement>, conversation: Conversation) {
    event.preventDefault();
    if (!client || !activeProjectId || busy || editBusy || conversationMutationRef.current || conversation.archivedAt || conversation.deletedAt || conversation.isTemporary || !conversationNameDraft.trim()) return;
    const title = conversationNameDraft.trim();
    conversationMutationRef.current = conversation.id;
    setConversationMutation({ conversationId: conversation.id, kind: 'rename' });
    try {
      const renamed = await client.renameConversation(activeProjectId, conversation.id, title);
      if (renamed.id !== conversation.id || renamed.projectId !== activeProjectId || renamed.title !== title) {
        throw new Error('The server returned a different conversation while renaming.');
      }
      setConversations(current => current.map(item => item.id === renamed.id ? renamed : item));
      setTemporaryConversations(current => current.map(item => item.id === renamed.id ? renamed : item));
      setTrashedConversations(current => current.map(item => item.id === renamed.id ? renamed : item));
      setArchivedConversations(current => current.map(item => item.id === renamed.id ? renamed : item));
      void queryClient.invalidateQueries({ queryKey: ['conversation-message-search', activeProjectId] });
      setConversationActionsId(null); setRenamingConversationId(null); setConversationNameDraft('');
      setNotice(`Renamed conversation to “${renamed.title}”.`); setError('');
      focusConversationAfterAction(conversation.id);
    } catch (problem) { setError(friendlyError(problem)); }
    finally {
      if (conversationMutationRef.current === conversation.id) {
        conversationMutationRef.current = null;
        setConversationMutation(null);
      }
    }
  }

  async function archiveConversation(conversation: Conversation) {
    if (!client || !activeProjectId || conversation.archivedAt || conversation.deletedAt || conversation.isTemporary || busy || editBusy || conversationMutationRef.current) return;
    const wasActive = activeConversationId === conversation.id;
    conversationMutationRef.current = conversation.id;
    setConversationMutation({ conversationId: conversation.id, kind: 'archive' });
    try {
      const archived = await client.archiveConversation(activeProjectId, conversation.id);
      if (archived.id !== conversation.id || archived.projectId !== activeProjectId || !archived.archivedAt) {
        throw new Error('The server did not confirm the conversation archive.');
      }
      const remaining = conversations.filter(item => item.id !== conversation.id);
      setConversations(remaining);
      setArchivedConversations(current => [archived, ...current.filter(item => item.id !== archived.id)]);
      void queryClient.invalidateQueries({ queryKey: ['conversation-message-search', activeProjectId] });
      setConversationActionsId(null); setRenamingConversationId(null); setConversationNameDraft('');
      if (wasActive) {
        const next = remaining[0] ?? null;
        currentConversationRef.current = next?.id ?? null;
        setActiveConversationId(next?.id ?? null);
        if (!next) { setMessages([]); setOlderCursor(null); setLoadingOlder(false); }
        focusConversationAfterAction(next?.id);
      } else focusConversationAfterAction(activeConversationId ?? undefined);
      setNotice(`Archived “${archived.title}”. It remains available in archived conversations.`); setError('');
    } catch (problem) { setError(friendlyError(problem)); }
    finally {
      if (conversationMutationRef.current === conversation.id) {
        conversationMutationRef.current = null;
        setConversationMutation(null);
      }
    }
  }

  async function restoreConversation(conversation: Conversation) {
    if (!client || !activeProjectId || !conversation.archivedAt || conversation.deletedAt || busy || editBusy || conversationMutationRef.current) return;
    conversationMutationRef.current = conversation.id;
    setConversationMutation({ conversationId: conversation.id, kind: 'restore' });
    try {
      const restored = await client.restoreConversation(activeProjectId, conversation.id);
      if (restored.id !== conversation.id || restored.projectId !== activeProjectId || restored.archivedAt !== null) {
        throw new Error('The server did not confirm the conversation restore.');
      }
      setArchivedConversations(current => current.filter(item => item.id !== restored.id));
      setConversations(current => [restored, ...current.filter(item => item.id !== restored.id)]);
      void queryClient.invalidateQueries({ queryKey: ['conversation-message-search', activeProjectId] });
      setConversationActionsId(null); setRenamingConversationId(null); setConversationNameDraft('');
      currentConversationRef.current = restored.id;
      setActiveConversationId(restored.id);
      setConversationView('active');
      setNotice(`Restored “${restored.title}” to conversations.`); setError('');
      focusConversationAfterAction();
    } catch (problem) { setError(friendlyError(problem)); }
    finally {
      if (conversationMutationRef.current === conversation.id) {
        conversationMutationRef.current = null;
        setConversationMutation(null);
      }
    }
  }

  async function moveConversationToTrash(conversation: Conversation) {
    if (!client || !activeProjectId || conversation.isTemporary || conversation.deletedAt || busy || editBusy || conversationMutationRef.current) return;
    const wasActive = activeConversationId === conversation.id;
    conversationMutationRef.current = conversation.id;
    setConversationMutation({ conversationId: conversation.id, kind: 'trash' });
    try {
      const trashed = await client.deleteConversation(activeProjectId, conversation.id);
      if (!trashed || trashed.id !== conversation.id || trashed.projectId !== activeProjectId || !trashed.deletedAt) {
        throw new Error('The server did not confirm the conversation moved to Trash.');
      }
      setConversations(current => current.filter(item => item.id !== trashed.id));
      setArchivedConversations(current => current.filter(item => item.id !== trashed.id));
      setTemporaryConversations(current => current.filter(item => item.id !== trashed.id));
      setTrashedConversations(current => [trashed, ...current.filter(item => item.id !== trashed.id)]);
      void queryClient.invalidateQueries({ queryKey: ['conversation-message-search', activeProjectId] });
      setConversationActionsId(null); setRenamingConversationId(null); setDeleteConfirmId(null); setConversationNameDraft('');
      if (wasActive) {
        const next = visibleConversations.filter(item => item.id !== conversation.id)[0] ?? null;
        currentConversationRef.current = next?.id ?? null;
        setActiveConversationId(next?.id ?? null);
        if (!next) { setMessages([]); setOlderCursor(null); setLoadingOlder(false); }
        focusConversationAfterAction(next?.id);
      } else focusConversationAfterAction(activeConversationId ?? undefined);
      setNotice(`Moved “${trashed.title}” to Trash. Its independent branches and copied conversations remain and must be deleted separately.`); setError('');
    } catch (problem) { setError(friendlyError(problem)); }
    finally {
      if (conversationMutationRef.current === conversation.id) {
        conversationMutationRef.current = null;
        setConversationMutation(null);
      }
    }
  }

  async function endTemporaryConversation(conversation: Conversation) {
    if (!client || !activeProjectId || !conversation.isTemporary || busy || editBusy || conversationMutationRef.current) return;
    const wasActive = activeConversationId === conversation.id;
    conversationMutationRef.current = conversation.id;
    setConversationMutation({ conversationId: conversation.id, kind: 'end-temporary' });
    try {
      const ended = await client.deleteConversation(activeProjectId, conversation.id);
      if (ended !== null) throw new Error('The server did not confirm the temporary chat was ended.');
      clearConversationDraft(conversation.id);
      setTemporaryConversations(current => current.filter(item => item.id !== conversation.id));
      setConversationActionsId(null); setDeleteConfirmId(null); setPermanentDeleteConfirmId(null);
      if (wasActive) {
        const next = temporaryConversations.find(item => item.id !== conversation.id) ?? null;
        currentConversationRef.current = next?.id ?? null;
        setActiveConversationId(next?.id ?? null);
        if (!next) { setMessages([]); setOlderCursor(null); setLoadingOlder(false); }
        focusConversationAfterAction(next?.id);
      } else focusConversationAfterAction(activeConversationId ?? undefined);
      setNotice('Temporary chat ended and cannot be restored. Database journals and retained backups may keep data beyond its 24-hour app expiry.'); setError('');
    } catch (problem) { setError(friendlyError(problem)); }
    finally {
      if (conversationMutationRef.current === conversation.id) {
        conversationMutationRef.current = null;
        setConversationMutation(null);
      }
    }
  }

  async function restoreFromTrash(conversation: Conversation) {
    if (!client || !activeProjectId || !conversation.deletedAt || conversation.isTemporary || busy || editBusy || conversationMutationRef.current) return;
    conversationMutationRef.current = conversation.id;
    setConversationMutation({ conversationId: conversation.id, kind: 'undelete' });
    try {
      const restored = await client.undeleteConversation(activeProjectId, conversation.id);
      if (restored.id !== conversation.id || restored.projectId !== activeProjectId || restored.deletedAt !== null) {
        throw new Error('The server did not confirm the conversation was restored from Trash.');
      }
      setTrashedConversations(current => current.filter(item => item.id !== restored.id));
      if (restored.archivedAt) setArchivedConversations(current => [restored, ...current.filter(item => item.id !== restored.id)]);
      else setConversations(current => [restored, ...current.filter(item => item.id !== restored.id)]);
      setConversationActionsId(null); setPermanentDeleteConfirmId(null);
      currentConversationRef.current = restored.id;
      setActiveConversationId(restored.id);
      setConversationView(restored.archivedAt ? 'archived' : 'active');
      setNotice(restored.archivedAt ? `Restored “${restored.title}” to Archived.` : `Restored “${restored.title}” to conversations.`); setError('');
      focusConversationAfterAction();
    } catch (problem) { setError(friendlyError(problem)); }
    finally {
      if (conversationMutationRef.current === conversation.id) {
        conversationMutationRef.current = null;
        setConversationMutation(null);
      }
    }
  }

  async function permanentlyDeleteConversation(conversation: Conversation) {
    if (!client || !activeProjectId || !conversation.deletedAt || conversation.isTemporary || busy || editBusy || conversationMutationRef.current) return;
    const wasActive = activeConversationId === conversation.id;
    conversationMutationRef.current = conversation.id;
    setConversationMutation({ conversationId: conversation.id, kind: 'purge' });
    try {
      const review = purgeReviewQuery.data;
      if (!review || review.conversationId !== conversation.id || !review.eligible) return;
      const result = await client.permanentlyDeleteConversation(activeProjectId, conversation.id,
        review.task ? { id: review.task.id, revision: review.task.revision } : undefined);
      if (result !== null) throw new Error('The server returned an unexpected response while purging the conversation.');
      clearConversationDraft(conversation.id);
      setTrashedConversations(current => current.filter(item => item.id !== conversation.id));
      setConversationActionsId(null); setPermanentDeleteConfirmId(null);
      if (wasActive) {
        const next = trashedConversations.find(item => item.id !== conversation.id) ?? null;
        currentConversationRef.current = next?.id ?? null;
        setActiveConversationId(next?.id ?? null);
        if (!next) { setMessages([]); setOlderCursor(null); setLoadingOlder(false); }
        focusConversationAfterAction(next?.id);
      } else focusConversationAfterAction(activeConversationId ?? undefined);
      setNotice(`Permanently deleted “${conversation.title}”. Independent branches and copies remain unless deleted separately.`); setError('');
    } catch (problem) {
      setError(problem instanceof ApiError && problem.code === 'CONVERSATION_PURGE_REVIEW_CONFLICT'
        ? 'The task or its dependencies changed. Review the current state before trying again.' : friendlyError(problem));
      void purgeReviewQuery.refetch();
    }
    finally {
      if (conversationMutationRef.current === conversation.id) {
        conversationMutationRef.current = null;
        setConversationMutation(null);
      }
    }
  }

  async function createTask(objective: string): Promise<boolean> {
    if (!client || !activeProjectId || !objective.trim() || temporaryConversationActive) return false;
    const projectId = activeProjectId, generation = activeProjectScopeRef.current.generation;
    const key = taskCreationKeys.current!.get(projectId, objective);
    try {
      const task = await client.createTask(projectId, objective.trim(), key);
      if (task.projectId !== projectId || task.objective !== objective.trim()) throw new Error('INVALID_CREATED_TASK');
      taskCreationKeys.current!.confirmed(projectId, objective, key);
      if (!matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) return true;
      setTasks(current => [task, ...current.filter(item => item.id !== task.id)]); setTaskObjective(''); setShowTaskForm(false); setSelectedWorkspaceTaskId(task.id);
      void queryClient.invalidateQueries({ queryKey: queryKeys.inbox(projectId) });
      setNotice('Task record created and queued for a bounded run.'); setError('');
      return true;
    } catch (problem) {
      if (matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) setError(friendlyError(problem));
      return false;
    }
  }

  async function createAndStartHomeLocalTask(objective: string): Promise<boolean> {
    const projectId = activeProjectId, generation = activeProjectScopeRef.current.generation, model = homeLocalToolModel;
    if (!client || !projectId || !model || !objective.trim() || runningTask || temporaryConversationActive) return false;
    setRunningTask(true); setError('');
    const key = taskCreationKeys.current!.get(projectId, objective);
    let task: Task | undefined;
    let run: NonNullable<typeof homeRunRef.current> | null = null;
    try {
      const created = await client.createTask(projectId, objective.trim(), key);
      if (created.projectId !== projectId || created.objective !== objective.trim() || created.state !== 'queued') throw new Error('INVALID_CREATED_TASK');
      task = created;
      taskCreationKeys.current!.confirmed(projectId, objective, key);
      queryClient.setQueryData<Task[]>(queryKeys.tasks(projectId), current => [task!, ...(current ?? []).filter(item => item.id !== task!.id)]);
      if (!matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) return true;
      setSelectedWorkspaceTaskId(task.id);
      run = { projectId, taskId: task.id, generation, cancelling: false };
      homeRunRef.current = run; setHomeRun(run);
      // This action grants no workspace, terminal, browser or external connector access.
      const result = await client.runNextTask(projectId, 'local-only', model.id, model.providerId, undefined, undefined, task.id);
      if (result.projectId !== projectId || result.id !== task.id) throw new Error('INVALID_TASK_RESULT');
      queryClient.setQueryData<Task[]>(queryKeys.tasks(projectId), current => [result, ...(current ?? []).filter(item => item.id !== result.id)]);
      if (matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) {
        setNotice(`Local task returned in state: ${result.state}. Open Tasks to inspect its result.`);
      }
      return true;
    } catch (problem) {
      if (matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) {
        setError(task ? 'The task was saved, but its run could not be confirmed. Open Tasks to inspect its status before retrying.' : friendlyError(problem));
      }
      return Boolean(task);
    } finally {
      if (run && homeRunRef.current === run) { homeRunRef.current = null; setHomeRun(null); }
      setRunningTask(false);
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) });
    }
  }

  async function cancelHomeLocalTask(): Promise<boolean> {
    const run = homeRunRef.current;
    if (!client || !run || run.cancelling || !matchesProjectScope(activeProjectScopeRef.current, run.projectId, run.generation)) return false;
    run.cancelling = true;
    setHomeRun({ ...run });
    try {
      const result = await client.cancelTaskRun(run.projectId, run.taskId);
      if (result.task?.projectId === run.projectId && result.task.id === run.taskId) {
        const task = result.task;
        queryClient.setQueryData<Task[]>(queryKeys.tasks(run.projectId), current =>
          (current ?? []).map(item => item.id === task.id ? task : item));
      }
      if (matchesProjectScope(activeProjectScopeRef.current, run.projectId, run.generation)) {
        setNotice(result.cancellationRequested ? 'Cancellation requested for the local task.' : 'The task is no longer running. Check Tasks for its status.');
      }
      return result.cancellationRequested;
    } catch {
      if (matchesProjectScope(activeProjectScopeRef.current, run.projectId, run.generation)) setError('Could not confirm cancellation. Check the task status before retrying.');
      return false;
    } finally {
      if (homeRunRef.current === run) { run.cancelling = false; setHomeRun({ ...run }); }
    }
  }

  async function createReviewedVoiceTask(objective: string, key: string): Promise<string | null> {
    if (!client || !activeProjectId || !voiceTaskScope || temporaryConversationActive || activeConversationReadOnly ||
        editBusy || conversationMutationBusy || conversationListBusy || voiceTaskScopeRef.current !== voiceTaskScope) return null;
    const projectId = activeProjectId, scope = voiceTaskScope;
    try {
      const task = await client.createTask(projectId, objective, key);
      if (task.projectId !== projectId || task.state !== 'queued') return null;
      queryClient.setQueryData<Task[]>(queryKeys.tasks(projectId), current =>
        [task, ...(current ?? []).filter(item => item.id !== task.id)]);
      void queryClient.invalidateQueries({ queryKey: queryKeys.inbox(projectId) });
      if (voiceTaskScopeRef.current !== scope) return null;
      setNotice('Spoken task queued. Start it from Tasks when you are ready.');
      return task.id;
    } catch { return null; }
  }

  async function startReviewedVoiceTask(taskId: string): Promise<Task['state'] | null> {
    const projectId = activeProjectId, scope = voiceTaskScope;
    const model = visibleModels.find(candidate => candidate.kind === 'local');
    if (!client || !projectId || !scope || voiceTaskScopeRef.current !== scope || activeConversationReadOnly ||
        temporaryConversationActive || !model || runningTask || voiceRunRef.current) return null;
    const run = { projectId, taskId, scope };
    voiceRunRef.current = run;
    setRunningTask(true);
    try {
      // Voice runs receive no workspace or plugin grants. The exact queued task is claimed by the server.
      const task = await client.runReviewedVoiceTask(projectId, taskId, model.id, model.providerId);
      if (task.projectId !== projectId || task.id !== taskId) return null;
      queryClient.setQueryData<Task[]>(queryKeys.tasks(projectId), current =>
        [task, ...(current ?? []).filter(item => item.id !== task.id)]);
      if (voiceTaskScopeRef.current === scope) setNotice('Local task run returned. Inspect its status in Tasks.');
      return task.state;
    } catch { return null; }
    finally {
      if (voiceRunRef.current === run) { voiceRunRef.current = null; setRunningTask(false); }
    }
  }

  async function cancelReviewedVoiceTask(taskId: string): Promise<boolean> {
    const run = voiceRunRef.current;
    if (!client || !run || run.taskId !== taskId || run.scope !== voiceTaskScopeRef.current) return false;
    try {
      const result = await client.cancelTaskRun(run.projectId, taskId);
      if (result.task) queryClient.setQueryData<Task[]>(queryKeys.tasks(run.projectId), current =>
        (current ?? []).map(task => task.id === taskId ? result.task! : task));
      return Boolean(result.cancellationRequested || result.task);
    } catch { return false; }
  }

  async function addTask(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await createTask(taskObjective.trim());
  }

  async function cancelTask(task: Task) {
    if (!client || !activeProjectId) return;
    try {
      const cancellation = await client.cancelTaskRun(activeProjectId, task.id);
      if (cancellation.task) setTasks(current => current.map(item => item.id === task.id ? cancellation.task! : item));
      if (cancellation.cancellationRequested) { setNotice('Cancellation requested. Waiting for the current provider call to stop.'); return; }
      if (cancellation.task) return;
      const updated = await client.transitionTask(activeProjectId, task, 'cancelled');
      setTasks(current => current.map(item => item.id === updated.id ? updated : item)); setError('');
    } catch (problem) { setError(friendlyError(problem)); }
  }

  async function transitionQueuedTask(taskId: string, state: 'paused' | 'queued'): Promise<boolean> {
    const projectId = activeProjectId;
    const task = tasks.find(item => item.id === taskId);
    const expectedState = state === 'paused' ? 'queued' : 'paused';
    if (!client || !projectId || !task || task.state !== expectedState) return false;
    try {
      const updated = await client.transitionTask(projectId, task, state);
      if (activeProjectId === projectId) {
        setTasks(current => current.map(item => item.id === updated.id ? updated : item));
        void queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) });
        setNotice(state === 'paused' ? 'Task paused. It will stay saved until you resume it.' : 'Task resumed and returned to the queue.');
        setError('');
      }
      return true;
    } catch (problem) {
      if (activeProjectId === projectId) setError(friendlyError(problem));
      return false;
    }
  }

  async function runNextTask(options: { taskId?: string; privacy?: Privacy; forceNative?: boolean; useProjectRepository?: boolean; securityReviewAuthorized?: boolean; isolatedTestsAuthorized?: boolean; browserUrl?: string; browserAction?: BrowserAction; browserScreenshotConsent?: boolean; browserUpload?: BrowserUploadRequest } = {}): Promise<boolean> {
    const projectIdForRun = activeProjectId;
    const selectedTask = options.taskId ? tasks.find(task => task.id === options.taskId) : undefined;
    if (selectedTask?.requiresInheritedWorkspace && !options.useProjectRepository && !workspaceRoot.trim()) {
      setError('This follow-up requires the original workspace. Select the same folder in Settings or use the matching project repository.');
      return false;
    }
    const taskPrivacy = options.browserUrl || options.securityReviewAuthorized || options.isolatedTestsAuthorized ? 'local-only' : options.privacy ?? privacy;
    const engine = options.forceNative || options.useProjectRepository || options.browserUrl || options.securityReviewAuthorized || options.isolatedTestsAuthorized ? 'native' : conversationMode === 'engineering' ? selectedEngineeringEngine : 'native';
    const taskModel = taskPrivacy === 'local-only' && selectedModel?.kind !== 'local'
      ? visibleModels.find(candidate => candidate.kind === 'local')
      : selectedModel;
    const modelRequired = taskExecutionRequiresModel(conversationMode, taskPrivacy, engine);
    if (!client || !projectIdForRun || runningTask || (modelRequired && !taskModel) || (temporaryConversationActive && !options.taskId)) {
      if (modelRequired && !taskModel && options.taskId) setError(taskPrivacy === 'local-only'
        ? 'This agent is local only, but no available local model is selected. Connect an Ollama model and try again.'
        : 'Select an available model before starting this task.');
      return false;
    }
    setBrowserDownloadReady(null);
    setRunningTask(true); setError(''); setNotice(options.browserUrl
      ? options.browserUpload
        ? 'Uploading the one file you selected to the reviewed local form. ECHA will then inspect the result with a local model.'
        : options.browserAction?.kind === 'download-link'
        ? `Receiving ${options.browserAction.fileName} from the reviewed local link with a ${Math.ceil(options.browserAction.maxBytes / 1024)} KiB limit.`
        : options.browserAction
        ? `Submitting the exact local action you approved once, then inspecting the result with a local model${options.browserScreenshotConsent ? ' and the approved in-memory screenshot' : ''}.`
        : options.browserScreenshotConsent
          ? 'Opening the selected local page. Its screenshot will be analyzed by Ollama on this computer and held in memory only.'
          : 'Opening the selected local page in an isolated browser. Read-only visible text, accessibility summaries, and negotiated same-origin frame and open-shadow observations are available to the local model.'
      : `Running ${options.taskId ? 'the saved agent task' : 'one queued task'} with ${taskPrivacy === 'local-only' ? 'local-only' : 'cloud-assisted'} privacy.`);
    try {
      const pinnedTaskModel = options.browserUrl || options.securityReviewAuthorized || options.isolatedTestsAuthorized || (explicitModel && taskModel === explicitModel)
        ? taskModel : undefined;
      const result = await client.runNextTask(projectIdForRun, taskPrivacy, pinnedTaskModel?.id, pinnedTaskModel?.providerId,
        options.browserUrl || options.useProjectRepository ? undefined : workspaceRoot.trim() || undefined, options.browserUrl || options.securityReviewAuthorized || options.isolatedTestsAuthorized || options.useProjectRepository ? undefined : taskSkill?.selection,
        options.taskId, undefined, engine, undefined, undefined, options.browserUrl, options.browserAction, options.browserScreenshotConsent, options.browserUpload, options.securityReviewAuthorized, options.useProjectRepository, options.isolatedTestsAuthorized);
      const { browserDownload, ...taskResult } = result;
      setTasks(current => [taskResult, ...current.filter(task => task.id !== taskResult.id)]);
      let downloadReady = false;
      if (browserDownload) {
        try {
          const handoff = await client.downloadBrowserFile(projectIdForRun, taskResult.id, browserDownload);
          setBrowserDownloadReady({ projectId: projectIdForRun, taskId: taskResult.id, ...handoff, byteLength: browserDownload.byteLength });
          downloadReady = true;
        } catch {
          setError('The reviewed browser task finished, but ECHA could not retrieve its one-use file handoff. The file is not available for another retrieval.');
        }
      }
      setNotice(downloadReady ? `Ready to save ${browserDownload?.fileName ?? 'the reviewed file'} to this device.` :
        taskResult.state === 'blocked' ? 'The task needs independent verification or follow-up before completion.' : `Task finished in state: ${taskResult.state}.`);
      return true;
    } catch (problem) { setError(friendlyError(problem)); }
    finally { setRunningTask(false); }
    return false;
  }

  function saveBrowserDownloadToDevice() {
    if (!browserDownloadReady) return;
    try {
      const url = URL.createObjectURL(browserDownloadReady.blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = browserDownloadReady.fileName;
      anchor.rel = 'noopener';
      anchor.style.display = 'none';
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setBrowserDownloadReady(null);
      setNotice(`Saved ${browserDownloadReady.fileName} to this device.`);
    } catch {
      setError('ECHA could not prepare the file save. The one-use handoff is no longer available.');
    }
  }

  async function createMemory(content: string): Promise<boolean> {
    if (!client || !activeProjectId || !content.trim()) return false;
    const projectId = activeProjectId, generation = activeProjectScopeRef.current.generation;
    try {
      await client.createMemory(projectId, content.trim());
      if (!matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) return true;
      memoryRequests.current.changed();
      void refreshMemoryLists(client, projectId, generation);
      setMemoryDraft(''); setError(''); setMemoryError(''); setNotice('Project memory saved.');
      return true;
    } catch (problem) { if (matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) { setMemoryError(friendlyError(problem)); setError(friendlyError(problem)); } return false; }
  }

  async function saveMemory(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await createMemory(memoryDraft.trim());
  }

  async function removeMemory(id: string): Promise<boolean> {
    if (!client || !activeProjectId) return false;
    const projectId = activeProjectId, generation = activeProjectScopeRef.current.generation;
    try {
      await client.deleteMemory(projectId, id);
      if (!matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) return true;
      memoryRequests.current.changed();
      void refreshMemoryLists(client, projectId, generation);
      setError(''); setMemoryError(''); return true;
    }
    catch (problem) { if (matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) { setMemoryError(friendlyError(problem)); setError(friendlyError(problem)); } return false; }
  }

  async function readMemoryList(api: ReturnType<typeof createApi>, projectId: string, generation: number, lane: 'list' | 'search', query = '') {
    return memoryRequests.current.read(lane, signal => api.searchWorkspaceMemories(projectId, query, signal), result => {
      if (!matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) return;
      if (lane === 'list') {
        setMemoryCount(result.total); setMemoryCountProjectId(projectId);
        if (!appliedMemoryQuery.current) setMemories(result.memories);
      } else if (appliedMemoryQuery.current === query) setMemories(result.memories);
    });
  }

  async function refreshMemoryLists(api: ReturnType<typeof createApi>, projectId: string, generation: number) {
    const query = appliedMemoryQuery.current;
    await Promise.allSettled([
      ...(!memoryRequests.current.busy('list') ? [readMemoryList(api, projectId, generation, 'list')] : []),
      ...(query && !memoryRequests.current.busy('search') ? [readMemoryList(api, projectId, generation, 'search', query)] : [])]);
  }

  async function searchMemories(query = memoryQuery) {
    if (!client || !activeProjectId) return;
    const projectId = activeProjectId, generation = activeProjectScopeRef.current.generation, selected = query.trim();
    const previous = appliedMemoryQuery.current;
    appliedMemoryQuery.current = selected;
    if (!selected) memoryRequests.current.cancelLane('search');
    try {
      const published = await readMemoryList(client, projectId, generation, selected ? 'search' : 'list', selected);
      if (published && matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) {
        setError(''); setMemoryError('');
      }
    } catch (problem) {
      if (matchesProjectScope(activeProjectScopeRef.current, projectId, generation) && appliedMemoryQuery.current === selected) {
        appliedMemoryQuery.current = previous;
        setMemoryError(friendlyError(problem)); setError(friendlyError(problem));
      }
      throw problem;
    }
  }

  async function updateMemorySettings(next: MemorySettings): Promise<boolean> {
    if (!client || !activeProjectId) return false;
    setMemorySettingsBusy(true);
    try {
      const result = await client.updateMemorySettings(activeProjectId, next);
      setMemorySettings(result.settings);
      setMemoryCaptureStatus((await client.memoryCaptureStatus(activeProjectId)).status);
      setNotice(result.settings.autoCaptureEnabled ? `Automatic project memory is on. Captures expire after ${result.settings.retentionDays} days and are processed locally.` : 'Automatic project memory is off. Pending captures were discarded.');
      setError(''); setMemoryError('');
      return true;
    } catch (problem) { setMemoryError(friendlyError(problem)); setError(friendlyError(problem)); return false; }
    finally { setMemorySettingsBusy(false); }
  }

  async function runPluginOperation(label: string, operation: (api: ReturnType<typeof createApi>, projectId: string) => Promise<unknown>): Promise<boolean> {
    if (!client || !activeProjectId || pluginBusy) return false;
    setPluginBusy(label);
    try {
      const result = await operation(client, activeProjectId);
      if (result !== undefined) setPluginOutput(JSON.stringify(result, null, 2));
      setPluginSkill(null);
      setError('');
      await queryClient.invalidateQueries({ queryKey: ['projects', activeProjectId, 'plugins'] });
      return true;
    } catch (problem) { setError(friendlyError(problem)); return false; }
    finally { setPluginBusy(''); }
  }

  async function installPlugin(pluginId: string) {
    await runPluginOperation('install', (api, projectId) => api.installPlugin(projectId, pluginId));
  }

  async function changePlugin(plugin: ProjectPlugin, action: 'disable' | 'revoke' | 'uninstall') {
    const confirmed = action !== 'revoke' || window.confirm(`Revoke ${plugin.name}? This permanently disables its grants. You can uninstall it, but this installation cannot be re-enabled.`);
    if (!confirmed) return;
    await runPluginOperation(action, (api, projectId) => api.pluginAction(projectId, plugin.id, action));
  }

  async function confirmPluginEnable(plugin: ProjectPlugin, permissions: PluginPermission[]) {
    const enabled = await runPluginOperation('enable', (api, projectId) => api.enablePlugin(projectId, plugin.id, permissions));
    if (enabled) {
      setPluginEnableTargetId(null);
      window.requestAnimationFrame(() => pluginToggleButtonRefs.current.get(plugin.id)?.focus());
    }
  }

  function beginPluginEnable(plugin: ProjectPlugin) {
    setError('');
    setPluginOutput('');
    setPluginEnableTargetId(plugin.id);
  }

  function cancelPluginEnable(pluginId: string) {
    setPluginEnableTargetId(null);
    window.requestAnimationFrame(() => pluginToggleButtonRefs.current.get(pluginId)?.focus());
  }

  async function updatePlugin(plugin: ProjectPlugin, version: string) {
    await runPluginOperation('update', (api, projectId) => api.updatePlugin(projectId, plugin.id, version));
  }

  async function viewPluginSkill(plugin: ProjectPlugin, skillId: string) {
    if (!client || !activeProjectId || pluginBusy) return;
    setPluginBusy('skill');
    try { setPluginSkill(await client.pluginSkill(activeProjectId, plugin.id, skillId)); setPluginOutput(''); setError(''); }
    catch (problem) { setError(friendlyError(problem)); }
    finally { setPluginBusy(''); }
  }

  async function callPluginTool(plugin: ProjectPlugin, toolName: string) {
    if (!client || !activeProjectId) return;
    let args: unknown;
    try { args = JSON.parse(pluginArgs); } catch { setError('Enter valid JSON arguments for the plugin tool.'); return; }
    if (!args || typeof args !== 'object' || Array.isArray(args)) { setError('Plugin tool arguments must be a JSON object.'); return; }
    await runPluginOperation(`tool:${plugin.id}:${toolName}`, (api, projectId) => api.callPluginTool(projectId, plugin.id, toolName, args as Record<string, unknown>));
  }

  async function syncProjectKnowledge() {
    if (!client || !activeProjectId) return;
    const root = workspaceRoot.trim();
    if (!root) { setError('Enter a workspace folder before indexing project files.'); return; }
    setKnowledgeBusy(true);
    try {
      const result = await client.syncKnowledge(activeProjectId, root);
      void queryClient.invalidateQueries({ queryKey: ['project', activeProjectId, 'knowledge-refresh'] });
      void queryClient.invalidateQueries({ queryKey: semanticKnowledgeKey(activeProjectId) });
      knowledgeSourceRequestRef.current?.abort(); knowledgeSourceRequestRef.current = null;
      setKnowledgeSource(null); setKnowledgeSourceError(''); setKnowledgeSourceBusy(null);
      setKnowledgeIndex(result.index); setKnowledgeIndexProjectId(activeProjectId); setKnowledgeIndexError(''); setKnowledgeResults([]); setKnowledgeNeedsSync(false); setKnowledgeStaleCount(0);
      setNotice(`Project library synced: ${result.index.documentCount} files · ${result.index.indexed} added · ${result.index.updated} updated · ${result.index.deleted} removed.`);
      setError('');
    } catch (problem) { setError(friendlyError(problem)); }
    finally { setKnowledgeBusy(false); }
  }

  function chooseDocument(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    documentParseControllerRef.current?.abort();
    documentParseControllerRef.current = null;
    setDocumentBusy(false);
    setParsedDocument(null);
    setParsedDocumentProjectId(null);
    setVisibleDocumentChunkCount(6);
    if (!isSupportedDocumentName(file.name)) {
      setDocumentFile(null);
      setDocumentError('This file type is not supported. Choose one of the text or structured formats listed below.');
      input.value = '';
      return;
    }
    if (file.size > MAX_DOCUMENT_UPLOAD_BYTES) {
      setDocumentFile(null);
      setDocumentError(`This file is ${formatDocumentSize(file.size)}; the maximum is ${formatDocumentSize(MAX_DOCUMENT_UPLOAD_BYTES)}. Choose a smaller file.`);
      input.value = '';
      return;
    }
    setDocumentFile(file);
    setDocumentError('');
  }

  function clearDocumentPreview() {
    documentParseControllerRef.current?.abort();
    documentParseControllerRef.current = null;
    setDocumentBusy(false);
    setDocumentFile(null);
    setDocumentError('');
    setParsedDocument(null);
    setParsedDocumentProjectId(null);
    setVisibleDocumentChunkCount(6);
    if (documentFileInputRef.current) documentFileInputRef.current.value = '';
  }

  function stageAttachmentFiles(files: File[]) {
    if (!files.length) return;
    setAttachmentInputError('');
    const current = stagedAttachmentsRef.current;
    const next = [...current];
    const errors: string[] = [];
    for (const file of files) {
      if (!isSupportedDocumentName(file.name)) {
        errors.push(`${file.name}: choose a supported text, code, PDF, Office, PNG, or JPEG file.`);
        continue;
      }
      if (file.size > MAX_ATTACHMENT_UPLOAD_BYTES) {
        errors.push(`${file.name} is ${formatDocumentSize(file.size)}; the maximum is ${formatDocumentSize(MAX_ATTACHMENT_UPLOAD_BYTES)}.`);
        continue;
      }
      if (next.length >= 10) {
        errors.push('A message can include up to 10 files. Remove one before adding another.');
        break;
      }
      next.push({ idempotencyKey: crypto.randomUUID(), file, status: 'pending', attachment: null, error: '' });
    }
    updateStagedAttachments(next);
    if (errors.length) setAttachmentInputError(errors.join(' '));
  }

  function chooseAttachments(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    input.value = '';
    stageAttachmentFiles(files);
  }

  function isAttachmentDrag(event: React.DragEvent<HTMLDivElement>): boolean {
    return Array.from(event.dataTransfer.types).includes('Files');
  }

  function handleAttachmentDragEnter(event: React.DragEvent<HTMLDivElement>) {
    if (!isAttachmentDrag(event)) return;
    event.preventDefault();
    if (!canStageAttachments) return;
    attachmentDragDepthRef.current++;
    setAttachmentDropActive(true);
  }

  function handleAttachmentDragOver(event: React.DragEvent<HTMLDivElement>) {
    if (!isAttachmentDrag(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = canStageAttachments ? 'copy' : 'none';
  }

  function handleAttachmentDragLeave(event: React.DragEvent<HTMLDivElement>) {
    if (!isAttachmentDrag(event)) return;
    event.preventDefault();
    attachmentDragDepthRef.current = Math.max(0, attachmentDragDepthRef.current - 1);
    if (attachmentDragDepthRef.current === 0) setAttachmentDropActive(false);
  }

  function handleAttachmentDrop(event: React.DragEvent<HTMLDivElement>) {
    if (!isAttachmentDrag(event)) return;
    event.preventDefault();
    attachmentDragDepthRef.current = 0;
    setAttachmentDropActive(false);
    const files = Array.from(event.dataTransfer.files);
    if (!files.length) return;
    if (!canStageAttachments) {
      setAttachmentInputError('Switch to an active conversation before attaching files.');
      return;
    }
    stageAttachmentFiles(files);
  }

  async function removeStagedAttachment(idempotencyKey: string) {
    if (busy || attachmentSaveUncertain) return;
    const staged = stagedAttachmentsRef.current.find(item => item.idempotencyKey === idempotencyKey);
    if (!staged) return;
    if (staged.attachment && client) {
      if (!activeProjectId || !activeConversationId) return;
      try {
        await client.deleteAttachment(activeProjectId, activeConversationId, staged.attachment.id);
      } catch (problem) {
        updateStagedAttachments(current => current.map(item => item.idempotencyKey === idempotencyKey
          ? { ...item, status: 'error', error: friendlyError(problem) } : item));
        return;
      }
    }
    updateStagedAttachments(current => current.filter(item => item.idempotencyKey !== idempotencyKey));
    setAttachmentInputError('');
    if (attachmentPreview?.attachment?.id === staged.attachment?.id) setAttachmentPreview(null);
  }

  async function openAttachmentPreview(summary: AttachmentSummary, projectId: string, conversationId: string,
    trigger: HTMLButtonElement, alreadyLoaded?: StoredAttachment) {
    if (!client) return;
    attachmentPreviewTriggerRef.current = trigger;
    attachmentPreviewRequestRef.current?.abort();
    const controller = new AbortController();
    attachmentPreviewRequestRef.current = controller;
    const requestId = ++attachmentPreviewRequestIdRef.current;
    setAttachmentPreview({ attachment: alreadyLoaded ?? null, loading: !alreadyLoaded, error: '' });
    try {
      const stored = alreadyLoaded ?? (await client.getAttachment(projectId, conversationId, summary.id, controller.signal)).attachment;
      if (stored.id !== summary.id || stored.projectId !== projectId || stored.conversationId !== conversationId) {
        throw new Error('The attachment response did not match the selected conversation.');
      }
      if (requestId === attachmentPreviewRequestIdRef.current) setAttachmentPreview({ attachment: stored, loading: false, error: '' });
    } catch (problem) {
      if (controller.signal.aborted || requestId !== attachmentPreviewRequestIdRef.current) return;
      setAttachmentPreview({ attachment: null, loading: false, error: friendlyError(problem) });
    } finally {
      if (attachmentPreviewRequestRef.current === controller) attachmentPreviewRequestRef.current = null;
    }
  }

  function closeAttachmentPreview() {
    attachmentPreviewRequestIdRef.current++;
    attachmentPreviewRequestRef.current?.abort();
    attachmentPreviewRequestRef.current = null;
    setAttachmentPreview(null);
    const trigger = attachmentPreviewTriggerRef.current;
    requestAnimationFrame(() => trigger?.focus());
    attachmentPreviewTriggerRef.current = null;
  }

  function cancelDocumentParse() {
    if (!documentParseControllerRef.current) return;
    documentParseControllerRef.current.abort();
    documentParseControllerRef.current = null;
    setDocumentBusy(false);
    setDocumentError('Extraction cancelled. The selected file is still ready to retry.');
  }

  async function parseSelectedDocument() {
    if (!client || !activeProjectId || !documentFile || documentBusy) return;
    if (!isSupportedDocumentName(documentFile.name)) {
      setDocumentError('This file type is not supported. Choose one of the text or structured formats listed below.');
      return;
    }
    if (documentFile.size > MAX_DOCUMENT_UPLOAD_BYTES) {
      setDocumentError(`This file is ${formatDocumentSize(documentFile.size)}; the maximum is ${formatDocumentSize(MAX_DOCUMENT_UPLOAD_BYTES)}. Choose a smaller file.`);
      return;
    }

    const projectId = activeProjectId;
    const controller = new AbortController();
    documentParseControllerRef.current?.abort();
    documentParseControllerRef.current = controller;
    setDocumentBusy(true);
    setDocumentError('');
    setParsedDocument(null);
    setParsedDocumentProjectId(null);
    try {
      const result = await client.parseDocument(projectId, documentFile, controller.signal);
      if (documentParseControllerRef.current !== controller) return;
      setDocumentFile(null);
      if (documentFileInputRef.current) documentFileInputRef.current.value = '';
      setParsedDocument(result.document);
      setParsedDocumentProjectId(projectId);
      setVisibleDocumentChunkCount(6);
      setDocumentError('');
    } catch (problem) {
      if (controller.signal.aborted || documentParseControllerRef.current !== controller) return;
      setDocumentError(documentErrorMessage(problem));
    } finally {
      if (documentParseControllerRef.current === controller) {
        documentParseControllerRef.current = null;
        setDocumentBusy(false);
      }
    }
  }

  function addDocumentToChat() {
    if (!currentParsedDocument || currentParsedDocument.chunks.length === 0) return;
    const draftPrefix = draft.trimEnd();
    const introduction = draftPrefix
      ? `${draftPrefix}\n\n`
      : `${DEFAULT_DOCUMENT_PROMPT}\n\n`;
    const available = MAX_CHAT_MESSAGE_CHARS - introduction.length;
    if (available < 256) {
      setError('There is not enough room in the current message. Shorten or clear the draft before adding this document.');
      return;
    }
    const context = documentChatContext(currentParsedDocument, Math.min(MAX_DOCUMENT_CHAT_CONTEXT_CHARS, available));
    setDraft(`${introduction}${context.text}`);
    setError('');
    setNotice(`Added ${context.includedChunks} of ${currentParsedDocument.chunks.length} source-labeled document chunks to the draft. Edit it before sending; the extracted text is saved only if you send the message.`);
    requestAnimationFrame(() => document.getElementById('message-draft')?.focus());
  }

  function handleGenerativeUIAction(message: Message, action: GenerativeUIAction): boolean {
    if (message.role !== 'assistant' || !activeConversation || activeConversationId !== message.conversationId ||
        activeConversation.id !== message.conversationId || activeConversationReadOnly || !conversationCanCompose) {
      setNotice('Open this response in its editable conversation before using its actions.');
      return false;
    }
    if (action.actionId === 'echa.calculator.evaluate') {
      setNotice(`Calculator result: ${String(Number(action.result.toPrecision(10)))} · computed locally.`);
      return true;
    }
    const payload = action.payload.trim();
    if (!payload || payload.length > 16_000) {
      setError('This interactive response produced a message that is too long to place in the composer.');
      return false;
    }
    setDraft(payload);
    setError('');
    setNotice('Prepared in the message composer. Review it before sending.');
    requestAnimationFrame(() => document.getElementById('message-draft')?.focus());
    return true;
  }

  function changeKnowledgeSearchMode(mode: KnowledgeSearchMode) {
    resetKnowledgeSearchView();
    setKnowledgeSearchMode(mode);
  }

  function resetKnowledgeSearchView() {
    knowledgeSearchRequestRef.current?.abort(); knowledgeSearchRequestRef.current = null;
    knowledgeSourceRequestIdRef.current++;
    knowledgeSourceRequestRef.current?.abort(); knowledgeSourceRequestRef.current = null;
    setKnowledgeSearchState('idle'); setKnowledgeBusy(false);
    setKnowledgeResults([]); setKnowledgeNeedsSync(false); setKnowledgeStaleCount(0);
    setKnowledgeSource(null); setKnowledgeSourceBusy(null); setKnowledgeSourceError(''); setKnowledgeSourceReturnFocus(false);
    knowledgeSourceTriggerRef.current = null; knowledgeSourceFocusOutcomeRef.current = 'preserve';
  }

  function changeKnowledgeQuery(query: string) {
    resetKnowledgeSearchView();
    setKnowledgeQuery(query); setKnowledgeIndexNotice('');
  }

  async function searchProjectKnowledge() {
    if (!client || !activeProjectId || !knowledgeQuery.trim()) return;
    const projectId = activeProjectId, generation = activeProjectScopeRef.current.generation;
    resetKnowledgeSearchView();
    setKnowledgeIndexNotice('');
    const controller = new AbortController();
    knowledgeSearchRequestRef.current = controller;
    setKnowledgeBusy(true);
    setKnowledgeSearchState('searching');
    try {
      const result = await client.searchKnowledge(projectId, knowledgeQuery.trim(), knowledgeSearchMode, controller.signal);
      if (knowledgeSearchRequestRef.current !== controller || !matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) return;
      setKnowledgeResults(result.results); setKnowledgeNeedsSync(result.needsSync); setKnowledgeStaleCount(result.staleCount); setKnowledgeSearchState('complete'); setError('');
    } catch (problem) {
      if (!controller.signal.aborted && knowledgeSearchRequestRef.current === controller && matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) {
        setKnowledgeSearchState('failed'); setError(friendlyError(problem));
      }
    } finally {
      if (knowledgeSearchRequestRef.current === controller) { knowledgeSearchRequestRef.current = null; setKnowledgeBusy(false); }
    }
  }

  async function openKnowledgeSource(reference: Pick<MessageCitation, 'sourceId' | 'sha256'> & Partial<Pick<MessageCitation, 'startLine' | 'endLine'>>,
    trigger?: HTMLButtonElement, openedFromProjects = false) {
    if (!client || !activeProjectId) return;
    const projectId = activeProjectId;
    knowledgeSourceTriggerRef.current = trigger ?? null;
    knowledgeSourceOpenedFromProjectsRef.current = openedFromProjects;
    knowledgeSourceFocusOutcomeRef.current = openedFromProjects || !canRestoreKnowledgeSourceTrigger(trigger) ? 'preview' : 'preserve';
    knowledgeSourceReturnPanelRef.current = mobilePanel;
    setKnowledgeSourceReturnFocus(Boolean(trigger));
    setMobilePanel('activity');
    const requestId = ++knowledgeSourceRequestIdRef.current;
    knowledgeSourceRequestRef.current?.abort();
    const controller = new AbortController();
    knowledgeSourceRequestRef.current = controller;
    setKnowledgeSource(null);
    setKnowledgeSourceError('');
    setKnowledgeSourceBusy(reference.sourceId);
    try {
      const response = await client.openKnowledgeSource(projectId, reference.sourceId, reference.sha256,
        reference.startLine, reference.endLine, controller.signal);
      if (requestId !== knowledgeSourceRequestIdRef.current || activeProjectId !== projectId) return;
      setKnowledgeSource(response.source);
    } catch (problem) {
      if (requestId !== knowledgeSourceRequestIdRef.current || activeProjectId !== projectId ||
          (problem instanceof DOMException && problem.name === 'AbortError')) return;
      const message = problem instanceof ApiError && problem.status === 410
        ? 'This indexed source changed or was removed. Refresh the project index and search again.'
        : problem instanceof ApiError && problem.status === 404
          ? 'This source is no longer in the project index. Search the current index again.'
          : friendlyError(problem);
      if (knowledgeSourceFocusOutcomeRef.current === 'preview') knowledgeSourceFocusOutcomeRef.current = 'alert';
      setKnowledgeSourceError(message);
    } finally {
      if (requestId === knowledgeSourceRequestIdRef.current) {
        knowledgeSourceRequestRef.current = null;
        setKnowledgeSourceBusy(null);
      }
    }
  }

  function closeKnowledgeSource() {
    const trigger = knowledgeSourceTriggerRef.current;
    const returnPanel = knowledgeSourceReturnPanelRef.current;
    knowledgeSourceRequestIdRef.current++;
    knowledgeSourceRequestRef.current?.abort();
    knowledgeSourceRequestRef.current = null;
    setKnowledgeSource(null);
    setKnowledgeSourceBusy(null);
    setKnowledgeSourceError('');
    knowledgeSourceTriggerRef.current = null;
    knowledgeSourceReturnPanelRef.current = null;
    const openedFromProjects = knowledgeSourceOpenedFromProjectsRef.current;
    knowledgeSourceOpenedFromProjectsRef.current = false;
    knowledgeSourceFocusOutcomeRef.current = 'preserve';
    setKnowledgeSourceReturnFocus(false);
    if (returnPanel) setMobilePanel(returnPanel);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!openedFromProjects && canRestoreKnowledgeSourceTrigger(trigger)) trigger.focus();
      else document.getElementById('knowledge-query')?.focus();
    }));
  }

  useEffect(() => {
    const focusOutcome = knowledgeSourceFocusOutcomeRef.current;
    if (knowledgeSource && focusOutcome === 'preview') {
      const preview = document.getElementById('knowledge-source-preview');
      preview?.scrollIntoView({ block: 'nearest' });
      preview?.focus();
    } else if (knowledgeSourceError && focusOutcome === 'alert') {
      document.querySelector<HTMLElement>('.knowledge-source-error [role="alert"]')?.focus();
    }
  }, [knowledgeSource, knowledgeSourceError]);

  async function clearProjectKnowledge() {
    if (!client || !activeProjectId) return;
    setKnowledgeBusy(true);
    try {
      await client.clearKnowledge(activeProjectId);
      void queryClient.invalidateQueries({ queryKey: ['project', activeProjectId, 'knowledge-refresh'] });
      void queryClient.invalidateQueries({ queryKey: semanticKnowledgeKey(activeProjectId) });
      closeKnowledgeSource();
      setKnowledgeIndex({ rootPath: null, documentCount: 0, indexedAt: null }); setKnowledgeIndexProjectId(activeProjectId); setKnowledgeIndexError(''); setKnowledgeResults([]); setKnowledgeNeedsSync(false); setKnowledgeStaleCount(0);
      setNotice('The project file index was cleared. Source files remain unchanged.'); setError('');
    } catch (problem) { setError(friendlyError(problem)); }
    finally { setKnowledgeBusy(false); }
  }

  async function runTerminal(command: 'git-status' | 'git-diff-stat' | 'node-version' | 'git-log') {
    const projectId = activeProjectId;
    const projectScopeGeneration = activeProjectScopeRef.current.generation;
    if (!client || !projectId || developerStateProjectId !== projectId) return;
    setError(''); setTerminalOutput(`Running ${command}…`);
    try {
      const result = await client.runTerminal(projectId, command, undefined,
        command === 'git-log' && developerStateProjectId === projectId ? terminalApprovalId : undefined);
      if (!matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) return;
      if (command === 'git-log') setTerminalApprovalId('');
      setTerminalOutput(`${command} · ${result.outcome}${result.terminationUncertain ? '\nTermination could not be confirmed. Check for remaining processes before retrying.' : ''}${result.timedOut ? ' · timed out' : ''}${result.cancelled ? ' · cancelled' : ''}${result.outputTruncated ? ' · output capped' : ''}\n${result.stdout}${result.stderr}`);
    } catch (error) { if (matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) { setTerminalOutput(''); setError(error instanceof Error ? error.message : 'Terminal command failed.'); } }
  }

  async function approveTerminalLog() {
    const projectId = activeProjectId;
    const projectScopeGeneration = activeProjectScopeRef.current.generation;
    if (!client || !projectId || developerStateProjectId !== projectId) return;
    try {
      const approval = await client.approveTerminal(projectId);
      if (!matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) return;
      setTerminalApprovalId(approval.id);
      setTerminalOutput(`Approved Git log for this workspace until ${new Date(approval.expiresAt).toLocaleTimeString()}. Run it once below.`);
      setError('');
    } catch (error) { if (matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) setError(error instanceof Error ? error.message : 'Terminal approval failed.'); }
  }

  async function startObjectSession() {
    const projectId = activeProjectId;
    const projectScopeGeneration = activeProjectScopeRef.current.generation;
    if (!client || !projectId || developerStateProjectId !== projectId) return;
    try {
      const session = await client.startTerminalSession(projectId);
      if (!matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) return;
      setTerminalSession(session);
      setTerminalOutput(''); setTerminalObjectId(''); setError('');
      const result = await client.terminalSessions(projectId);
      if (matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) setTerminalHistory(result.sessions);
    }
    catch (error) { if (matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) setError(error instanceof Error ? error.message : 'Terminal session failed.'); }
  }

  async function refreshObjectSession() {
    const projectId = activeProjectId;
    const projectScopeGeneration = activeProjectScopeRef.current.generation;
    const sessionId = terminalSession?.id;
    if (!client || !projectId || developerStateProjectId !== projectId || !sessionId) return;
    try {
      const session = await client.terminalSession(projectId, sessionId);
      if (!matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) return;
      setTerminalSession(session);
      const history = await client.terminalSessions(projectId);
      if (matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) setTerminalHistory(history.sessions);
    }
    catch (error) { if (matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) setError(error instanceof Error ? error.message : 'Could not read terminal session.'); }
  }

  async function loadObjectSession(sessionId: string) {
    const projectId = activeProjectId;
    const projectScopeGeneration = activeProjectScopeRef.current.generation;
    if (!client || !projectId || developerStateProjectId !== projectId) return;
    try {
      const session = await client.terminalSession(projectId, sessionId);
      if (!matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) return;
      setTerminalSession(session); setTerminalObjectId(''); setError('');
    } catch (problem) { if (matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) setError(problem instanceof Error ? problem.message : 'Could not restore terminal session history.'); }
  }

  async function submitObjectId() {
    const projectId = activeProjectId;
    const projectScopeGeneration = activeProjectScopeRef.current.generation;
    const sessionId = terminalSession?.id;
    if (!client || !projectId || developerStateProjectId !== projectId || !sessionId) return;
    const objectIds = parseTerminalObjectIds(terminalObjectId);
    if (!objectIds) { setError('Enter up to 32 complete Git object IDs, each with 40 or 64 hexadecimal characters.'); return; }
    try {
      await client.terminalSessionObjects(projectId, sessionId, objectIds);
      if (!matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) return;
      setTerminalObjectId(''); await refreshObjectSession(); setError('');
    } catch (error) { if (matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) setError(error instanceof Error ? error.message : 'Could not send object ID.'); }
  }

  async function stopObjectSession() {
    const projectId = activeProjectId;
    const projectScopeGeneration = activeProjectScopeRef.current.generation;
    const sessionId = terminalSession?.id;
    if (!client || !projectId || developerStateProjectId !== projectId || !sessionId) return;
    try {
      await client.stopTerminalSession(projectId, sessionId);
      if (matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) await refreshObjectSession();
    } catch (error) { if (matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) setError(error instanceof Error ? error.message : 'Could not stop terminal session.'); }
  }

  async function discoverMcpTools() {
    if (!client || !activeProjectId) return;
    try { const result = await client.mcpTools(activeProjectId); setMcpTools(result.tools); setMcpOutput(result.tools.length ? 'Configured tools available.' : 'No tools are allowed.'); setError(''); }
    catch (error) { setMcpTools([]); setError(friendlyError(error)); }
  }

  async function callMcpTool(name: string) {
    if (!client || !activeProjectId) return;
    let args: unknown;
    try { args = JSON.parse(mcpArgs); } catch { setError('Enter valid JSON arguments.'); return; }
    if (!args || typeof args !== 'object' || Array.isArray(args)) { setError('MCP arguments must be a JSON object.'); return; }
    try { const result = await client.callMcpTool(activeProjectId, name, args as Record<string, unknown>); setMcpOutput(JSON.stringify(result, null, 2)); setError(''); }
    catch (error) { setError(friendlyError(error)); }
  }

  async function verifyTask(task: Task, submittedEvidence?: string, manualReviewDecision?: 'accept' | 'reject', workspaceEvidenceIds?: string[], workspaceReview?: import('./api').WorkspaceReviewAcknowledgment): Promise<boolean> {
    if (!client || !activeProjectId) return false;
    const evidence = (submittedEvidence ?? verificationText[task.id])?.trim();
    if (!evidence) { setError('Enter the independent check you performed before verifying this task.'); return false; }
    const claims = task.workspaceClaims ?? [];
    try {
      const result = await client.verifyTask(activeProjectId, task.id, evidence, claims, undefined, manualReviewDecision, workspaceEvidenceIds, workspaceReview);
      setTasks(current => current.map(item => item.id === result.id ? result : item));
      setNotice(manualReviewDecision === 'accept' && result.state === 'completed'
        ? 'Personal-agent report approved and saved as human-reviewed.'
        : manualReviewDecision === 'reject' && result.state === 'blocked'
          ? 'Report declined and left blocked. Create a follow-up task if you want the agent to try again.'
          : result.state === 'completed' ? 'Workspace evidence verified and task completed.'
            : 'Workspace evidence did not pass verification; task remains blocked.');
      setError(''); void queryClient.invalidateQueries({ queryKey: queryKeys.inbox(activeProjectId) });
      return true;
    } catch (problem) { setError(friendlyError(problem)); return false; }
  }

  async function loadPatchProposal(proposalId: string) {
    const projectId = activeProjectId;
    const projectScopeGeneration = activeProjectScopeRef.current.generation;
    if (!client || !projectId) return;
    const request = ++patchReviewRequest.current;
    try {
      const proposal = await client.patchProposal(projectId, proposalId);
      if (request !== patchReviewRequest.current || !matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) return;
      setDeveloperStateProjectId(projectId); setDeveloperStateScopeGeneration(projectScopeGeneration);
      setPatchRecovery(null); setPatchReviewTime(Date.now()); setPatchProposal(proposal);
      setApprovedPatchProposalId(proposal.state === 'approved' ? proposal.id : '');
      setApprovedPatchId(''); setAppliedPatchId(''); setError('');
    } catch (problem) { if (request === patchReviewRequest.current && matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) setError(friendlyError(problem)); }
  }

  function patchRecoveryPanel() {
    if (!currentPatchRecovery) return null;
    return <section className="inline-form" aria-label="File operation recovery">
      <h3>Review interrupted file operation</h3><p><strong>{currentPatchRecovery.path}</strong></p>
      <p className="help-text">The {currentPatchRecovery.state === 'applying' ? 'apply' : 'rollback'} outcome needs confirmation. Reconciliation checks the current file hash without changing the file.</p>
      <div className="knowledge-actions"><Button type="button" disabled={patchRecoveryBusy} aria-busy={patchRecoveryBusy} onClick={() => void reconcilePatchProposal(currentPatchRecovery.id)}>
        {patchRecoveryBusy ? 'Checking file…' : 'Reconcile file operation'}</Button>
        <Button type="button" variant="outline" disabled={patchRecoveryBusy} onClick={() => setPatchRecovery(null)}>Close recovery</Button></div>
    </section>;
  }

  async function createDeveloperPatchProposal(input: { projectId: string; taskId: string; path: string; content: string } & ({ originalSha256: string } | { create: true })) {
    const projectId = activeProjectId;
    const projectScopeGeneration = activeProjectScopeRef.current.generation;
    if (!client || !projectId || input.projectId !== projectId) throw new Error('PROJECT_SCOPE_CHANGED');
    if (selectedWorkspaceTask?.id !== input.taskId || selectedWorkspaceTask.state !== 'running') throw new Error('TASK_SCOPE_CHANGED');
    const proposalResult = await client.createWorkspacePatchProposal(projectId, input.taskId, 'create' in input
      ? { path: input.path, create: true, content: input.content }
      : { path: input.path, originalSha256: input.originalSha256, content: input.content });
    if (!matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) return;
    const proposal = await client.patchProposal(projectId, proposalResult.id);
    if (!matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) throw new Error('PROJECT_SCOPE_CHANGED');
    setDeveloperStateProjectId(projectId);
    setDeveloperStateScopeGeneration(projectScopeGeneration);
    setPatchProposalIds(current => [...new Set([...current, proposal.id])]);
    if (selectedWorkspaceTaskRef.current !== input.taskId) return;
    setPatchProposal(proposal);
    setNotice(`A reviewable change for ${proposal.path} is ready. Review and approve the exact contents before applying it.`);
    setError('');
  }

  async function restoreDeveloperCheckpoint(taskId: string, checkpointId: string) {
    const projectId = activeProjectId, generation = activeProjectScopeRef.current.generation;
    if (!client || !projectId || selectedWorkspaceTask?.id !== taskId || selectedWorkspaceTask.state !== 'running') return;
    try {
      const result = await client.restoreWorkspaceCheckpoint(projectId, taskId, checkpointId);
      const proposal = await client.patchProposal(projectId, result.id);
      if (!matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) return;
      setDeveloperStateProjectId(projectId); setDeveloperStateScopeGeneration(generation);
      setPatchProposalIds(current => [...new Set([...current, proposal.id])]);
      setPatchProposal(proposal); setError('');
      setNotice('Restoration is ready for review. Approve and apply the exact contents to restore the file.');
    } catch (error) {
      if (matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) setError(friendlyError(error));
    }
  }

  function openInboxReviewItem(itemId: string) {
    const item = projectInbox.find(candidate => candidate.id === itemId);
    if (!item) {
      void inboxQuery.refetch();
      setNotice('That review item is no longer available. The inbox is refreshing.');
      return;
    }
    if (!openWorkspace('tasks')) return;
    setSelectedWorkspaceTaskId(item.taskId);
    if (item.kind === 'patch-review') openTaskPatchReview({ id: item.proposalId, taskId: item.taskId, path: item.path, state: item.state });
  }

  function openTaskPatchReview(item: { id: string; taskId: string; path: string; state: 'pending' | 'approved' | 'applying' | 'rolling-back' }) {
    setDeveloperStateProjectId(activeProjectId); setDeveloperStateScopeGeneration(activeProjectScopeRef.current.generation);
    if (item.state === 'applying' || item.state === 'rolling-back') {
      patchReviewRequest.current++;
      setPatchRecovery({ id: item.id, taskId: item.taskId, path: item.path, state: item.state });
      setPatchProposal(null); setApprovedPatchProposalId(''); setAppliedPatchId('');
    } else { setPatchRecovery(null); void loadPatchProposal(item.id); }
  }

  async function reconcilePatchProposal(proposalId: string) {
    const projectId = activeProjectId, generation = activeProjectScopeRef.current.generation;
    if (!client || !projectId || !currentPatchRecovery || currentPatchRecovery.id !== proposalId || patchRecoveryBusy) return;
    setPatchRecoveryBusy(true);
    try {
      const result = await client.reconcilePatchProposal(projectId, proposalId);
      if (result.id !== proposalId || !['approved', 'applied', 'rolled-back'].includes(result.state)) throw new Error('Invalid patch recovery response.');
      if (!matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) return;
      setPatchRecovery(null); setError('');
      if (result.state === 'approved') {
        setNotice('The workspace still contains the original contents. Review the approval before applying.');
        await loadPatchProposal(proposalId);
      } else if (result.state === 'applied') {
        setApprovedPatchProposalId(proposalId); setAppliedPatchId(proposalId);
        setNotice('The applied change was confirmed. Rollback is available.');
      } else { setNotice('The original contents were confirmed after rollback.'); }
      await Promise.all([queryClient.invalidateQueries({ queryKey: queryKeys.inbox(projectId) }),
        queryClient.invalidateQueries({ queryKey: ['workspace-checkpoints', projectId] })]);
    } catch (problem) {
      if (matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) setError(friendlyError(problem));
    } finally { setPatchRecoveryBusy(false); }
  }

  function openInboxQuestion(itemId: string) {
    const item = projectInbox.find(candidate => candidate.id === itemId && candidate.kind === 'agent-question' && candidate.state === 'open');
    if (!item) {
      void inboxQuery.refetch();
      setNotice('That question is no longer available. The inbox is refreshing.');
      return;
    }
    if (openWorkspace('inbox')) setFocusedInboxQuestionId(item.id);
  }

  async function saveInboxNotificationReceipt(itemId: string): Promise<void> {
    const projectId = activeProjectId;
    const item = projectInbox.find(candidate => candidate.id === itemId && candidate.kind === 'personal-agent-notification');
    if (!client || !projectId || !item || item.kind !== 'personal-agent-notification') throw new Error('Notification unavailable');
    try {
      const result = await client.saveNotificationLocalReceipt(projectId, item.eventId);
      if (result.state !== 'delivered') throw new Error('Receipt conflict');
    } finally {
      await queryClient.invalidateQueries({ queryKey: queryKeys.inbox(projectId) });
    }
  }

  async function cleanInboxNotificationReceipt(itemId: string): Promise<void> {
    const projectId = activeProjectId;
    const item = projectInbox.find(candidate => candidate.id === itemId && candidate.kind === 'personal-agent-notification');
    if (!client || !projectId || !item || item.kind !== 'personal-agent-notification') throw new Error('Notification unavailable');
    try {
      const result = await client.cleanNotificationLocalReceipt(projectId, item.eventId);
      if (result.state !== 'cleaned') throw new Error('Receipt cleanup conflict');
    } finally { await queryClient.invalidateQueries({ queryKey: queryKeys.inbox(projectId) }); }
  }

  async function answerInboxQuestion(itemId: string, answer: string): Promise<boolean> {
    const projectId = activeProjectId;
    const item = projectInbox.find(candidate => candidate.id === itemId && candidate.kind === 'agent-question');
    if (!client || !projectId || !item || item.kind !== 'agent-question') {
      throw new Error('This question is no longer available. Refresh the Inbox and try again.');
    }
    const keyId = `${projectId}:${item.id}`;
    const previous = questionAnswerKeys.current.get(keyId);
    const idempotencyKey = previous?.answer === answer ? previous.key : crypto.randomUUID();
    questionAnswerKeys.current.set(keyId, { answer, key: idempotencyKey });
    const result = await client.answerTaskQuestion(projectId, item.taskId, item.id, answer, item.revision, idempotencyKey);
    questionAnswerKeys.current.delete(keyId);
    if (activeProjectId === projectId) {
      setTasks(current => current.map(task => task.id === result.task.id ? result.task : task));
      setNotice('Your answer is saved. The task is queued and will continue only when you choose Continue task.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.inbox(projectId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) })
      ]);
    }
    return true;
  }

  async function dismissInboxQuestion(itemId: string): Promise<boolean> {
    const projectId = activeProjectId;
    const item = projectInbox.find(candidate => candidate.id === itemId && candidate.kind === 'agent-question');
    if (!client || !projectId || !item || item.kind !== 'agent-question') {
      throw new Error('This question is no longer available. Refresh the Inbox and try again.');
    }
    const result = await client.dismissTaskQuestion(projectId, item.taskId, item.id, item.revision);
    if (activeProjectId === projectId) {
      setTasks(current => current.map(task => task.id === result.task.id ? result.task : task));
      setNotice('Question dismissed. The task remains stopped for your review.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.inbox(projectId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) })
      ]);
    }
    return true;
  }

  async function approvePatchProposal() {
    const projectId = activeProjectId;
    const projectScopeGeneration = activeProjectScopeRef.current.generation;
    const proposal = patchProposal;
    if (!client || !projectId || developerStateProjectId !== projectId || !proposal) return;
    try {
      const approval = await client.approvePatchProposal(projectId, proposal.id);
      if (!matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) return;
      setApprovedPatchId(approval.approvalId); setApprovedPatchProposalId(proposal.id);
      setPatchReviewTime(Date.now());
      setPatchProposal(current => current?.id === proposal.id ? { ...current, state: 'approved', grantExpiresAt: new Date(Date.now() + approval.expiresInSeconds * 1000).toISOString() } : current);
      setNotice(`Approved the exact ${proposal.operation === 'create' ? 'creation' : 'replacement'} for ${proposal.path}. Apply it after reviewing the approved content.`);
      void queryClient.invalidateQueries({ queryKey: queryKeys.inbox(projectId) });
      setError('');
    } catch (problem) { if (matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) setError(friendlyError(problem)); }
  }

  async function applyApprovedPatch() {
    const projectId = activeProjectId;
    const projectScopeGeneration = activeProjectScopeRef.current.generation;
    if (!client || !projectId || developerStateProjectId !== projectId || !approvedPatchProposalId) return;
    try {
      const result = await client.applyPatchProposal(projectId, approvedPatchProposalId);
      if (!matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) return;
      void queryClient.invalidateQueries({ queryKey: ['workspace-checkpoints', projectId] });
      setNotice(`Applied ${result.path}. Rollback is available.`); setError('');
      setAppliedPatchId(approvedPatchProposalId);
      setPatchProposalIds(current => current.filter(id => id !== approvedPatchProposalId));
      void queryClient.invalidateQueries({ queryKey: queryKeys.inbox(projectId) });
    } catch (problem) { if (matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) setError(friendlyError(problem)); }
  }

  async function rejectPatchProposal(proposalId: string) {
    const projectId = activeProjectId;
    const generation = activeProjectScopeRef.current.generation;
    if (!client || !projectId || developerStateProjectId !== projectId || rejectingPatch.current) return;
    rejectingPatch.current = true; setRejectingPatchId(proposalId);
    try {
      const result = await client.rejectPatchProposal(projectId, proposalId);
      if (result.id !== proposalId || result.state !== 'rejected') throw new Error('Invalid patch rejection response.');
      if (!matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) return;
      setPatchProposalIds(current => current.filter(id => id !== proposalId));
      setPatchProposal(current => current?.id === proposalId ? null : current);
      setApprovedPatchProposalId(current => current === proposalId ? '' : current);
      if (approvedPatchProposalId === proposalId) setApprovedPatchId('');
      setNotice('Patch proposal rejected. No files were changed.'); setError('');
      void queryClient.invalidateQueries({ queryKey: queryKeys.inbox(projectId) });
      void queryClient.invalidateQueries({ queryKey: ['task-patch-reviews', projectId] });
    } catch (problem) {
      if (matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) setError(friendlyError(problem));
    } finally { rejectingPatch.current = false; setRejectingPatchId(''); }
  }

  async function rollbackApprovedPatch() {
    const projectId = activeProjectId;
    const projectScopeGeneration = activeProjectScopeRef.current.generation;
    if (!client || !projectId || developerStateProjectId !== projectId || !approvedPatchProposalId) return;
    try {
      const proposal = patchProposal?.id === approvedPatchProposalId ? patchProposal : await client.patchProposal(projectId, approvedPatchProposalId);
      if (!matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) return;
      if (proposal.operation === 'create' && !window.confirm(`Remove the created file ${proposal.path}? Removal is allowed only if its identity and contents still match.`)) return;
      const result = await client.rollbackPatchProposal(projectId, approvedPatchProposalId);
      if (!matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) return;
      void queryClient.invalidateQueries({ queryKey: ['workspace-checkpoints', projectId] });
      setNotice(`Rolled back the approved change to ${result.path}.`); setApprovedPatchId(''); setApprovedPatchProposalId(''); setError('');
      setAppliedPatchId(''); setPatchProposal(null);
    } catch (problem) { if (matchesProjectScope(activeProjectScopeRef.current, projectId, projectScopeGeneration)) setError(friendlyError(problem)); }
  }

  async function generateReply(projectId: string, conversationId: string, history: Message[], userMessageId: string, controller: AbortController, resumeRunId?: string) {
    if (!client || (!selectedModel && !resumeRunId)) throw new Error('No permitted model is available.');
    controller.signal.throwIfAborted();
    requestRef.current = controller;
    const input = history.slice(-50).map(message => ({ role: message.role, content: message.content }));
    const streamOwner = streamingStore.begin(conversationId);
    const streamText = createFrameCoalescedTextSink(text => streamingStore.setText(text, streamOwner));
    let content: string | null;
    let citationReceipt: string | null = null;
    let runId: string | undefined;
    try {
      try {
        const result = await client.streamChat(input, privacy, streamText.push, explicitModel?.id, explicitModel?.providerId, controller.signal,
          { projectId, conversationId, userMessageId }, selectedReasoningEffort, Boolean(activeConversation?.isTemporary), resumeRunId);
        content = result.content;
        runId = result.runId;
        citationReceipt = safeCitationReceipt(result.citationReceipt);
      } catch (problem) {
        streamText.cancel();
        if (resumeRunId || !(problem instanceof ApiError) || ![405, 501].includes(problem.status)) throw problem;
        streamingStore.setText('', streamOwner);
        const result = await client.chat(input, privacy, explicitModel?.id, explicitModel?.providerId, controller.signal,
          { projectId, conversationId, userMessageId }, selectedReasoningEffort);
        content = responseText(result);
        citationReceipt = safeCitationReceipt(result.citationReceipt);
        if (content) streamText.push(content);
      }
      streamText.flush();
      if (!content) throw new Error('Provider returned no usable text response. Your message was saved.');
      const savedContent = content;
      controller.signal.throwIfAborted();
      if (runId) {
        const saved = await client.finalizeChatRun({ projectId, conversationId }, privacy, runId, controller.signal);
        if (saved.conversationId !== conversationId || saved.role !== 'assistant' || saved.content !== savedContent) throw new Error('Invalid saved chat response.');
      } else await saveAssistantMessage(key => {
        controller.signal.throwIfAborted();
        return client.createMessage(projectId, conversationId, 'assistant', savedContent, key, citationReceipt);
      },
        { conversationId, content: savedContent });
      controller.signal.throwIfAborted();
      if (currentConversationRef.current === conversationId) {
        const page = await client.messages(projectId, conversationId, undefined, controller.signal);
        controller.signal.throwIfAborted();
        if (currentConversationRef.current === conversationId) setMessages(current => mergeHistory(current, page.messages));
      }
    } finally {
      streamText.cancel();
      streamingStore.clear(streamOwner);
    }
  }

  // A reload may interrupt a subscriber while the server continues the original run.
  // Replay only an existing scoped run. No provider request is issued by this effect.
  useEffect(() => {
    if (!client || !activeProjectId || !activeConversationId || !activeConversation || activeConversation.isTemporary ||
        activeConversationReadOnly || !['chat', 'research'].includes(conversationMode) ||
        latestMessage?.role !== 'user' || latestMessage.conversationId !== activeConversationId || requestRef.current) return;
    const scope = { projectId: activeProjectId, conversationId: activeConversationId, userMessageId: latestMessage.id };
    const controller = new AbortController();
    requestRef.current = controller;
    setBusy(true);
    let owner: number | undefined;
    const sink = createFrameCoalescedTextSink(text => { if (owner) streamingStore.setText(text, owner); });
    void (async () => {
      try {
        const run = await client.findChatRun(scope, privacy, controller.signal);
        controller.signal.throwIfAborted();
        if (!run || !['running', 'complete'].includes(run.state)) return;
        owner = streamingStore.begin(scope.conversationId);
        const result = await client.streamChat([], privacy, sink.push, undefined, undefined, controller.signal, scope, undefined, false, run.id);
        sink.flush();
        controller.signal.throwIfAborted();
        const saved = await client.finalizeChatRun(scope, privacy, run.id, controller.signal);
        if (saved.conversationId !== scope.conversationId || saved.role !== 'assistant' || saved.content !== result.content) throw new Error('Invalid saved chat response.');
        controller.signal.throwIfAborted();
        if (currentConversationRef.current === scope.conversationId) setMessages(current => mergeHistory(current, [saved]));
      } catch (problem) {
        if (!controller.signal.aborted && currentConversationRef.current === scope.conversationId) setError(friendlyError(problem));
      } finally {
        sink.cancel();
        if (owner) streamingStore.clear(owner);
        if (requestRef.current === controller) { requestRef.current = null; setBusy(false); }
      }
    })();
    return () => {
      // Navigation and React effect cleanup detach the subscriber. The Stop button
      // aborts with the default reason and explicitly cancels the server run.
      controller.abort(new DOMException('Chat subscriber detached', 'ChatDisconnected'));
      if (requestRef.current === controller) { requestRef.current = null; setBusy(false); }
    };
  }, [client, activeProjectId, activeConversationId, activeConversation?.isTemporary, activeConversationReadOnly,
    conversationMode, latestMessage?.id, latestMessage?.role, latestMessage?.conversationId, privacy]);

  async function runEngineeringTaskForMessage(projectId: string, conversationId: string, message: Message, signal?: AbortSignal,
    requestedEngine: TaskExecutionEngine = selectedEngineeringEngine) {
    const generation = activeProjectScopeRef.current.generation;
    const inScope = () => matchesProjectScope(activeProjectScopeRef.current, projectId, generation);
    const engine = effectiveTaskExecutionEngine(privacy, requestedEngine);
    const modelRequired = taskExecutionRequiresModel('engineering', privacy, engine);
    if (!client || (modelRequired && !selectedModel)) throw new Error('No permitted model is available for the Engineering task.');
    if (message.attachments?.length) throw new ApiError(400, 'MESSAGE_HAS_ATTACHMENTS');
    if (message.content.length > MAX_ENGINEERING_TASK_CHARACTERS) throw new ApiError(413, 'TASK_OBJECTIVE_TOO_LONG');
    const upsertTask = (updated: Task) => { if (inScope()) queryClient.setQueryData<Task[]>(queryKeys.tasks(projectId), current =>
      [updated, ...(current ?? []).filter(item => item.id !== updated.id)]); };
    const idempotencyKey = `echa-engineering-${message.id}`;
    const cancelIfStopped = async (taskId: string) => {
      const result = await client.cancelTaskRun(projectId, taskId);
      if (result.task) upsertTask(result.task);
      else {
        const refreshed = await client.tasks(projectId);
        if (inScope()) queryClient.setQueryData<Task[]>(queryKeys.tasks(projectId), refreshed.tasks);
      }
    };
    let task: Task;
    try {
      signal?.throwIfAborted();
      task = await client.createConversationEngineeringTask(projectId, conversationId, message.id, idempotencyKey, signal);
    } catch (problem) {
      if (signal?.aborted) {
        try {
          const reconciled = await client.createConversationEngineeringTask(projectId, conversationId, message.id, idempotencyKey);
          await cancelIfStopped(reconciled.id);
        } catch { /* The task list refresh below preserves the best available state without losing the Stop action. */ }
        try {
          const refreshed = await client.tasks(projectId);
          if (inScope()) queryClient.setQueryData<Task[]>(queryKeys.tasks(projectId), refreshed.tasks);
        } catch { /* Keep the original cancellation result visible. */ }
        throw new DOMException('Engineering task creation was stopped.', 'AbortError');
      }
      throw problem;
    }
    if (!inScope()) {
      if (task.state === 'queued') await cancelIfStopped(task.id);
      throw new DOMException('Engineering task was stopped.', 'AbortError');
    }
    upsertTask(task);
    if (task.state !== 'queued') {
      setNotice(`This message is already linked to task ${task.id} (${task.state}). Review it in Activity; ECHA will not start the same task a second time.`);
      return task;
    }
    if (signal?.aborted) {
      await cancelIfStopped(task.id);
      throw new DOMException('Engineering task was stopped before execution.', 'AbortError');
    }
    setNotice(`Engineering task ${task.id} is running with ${privacy} routing. Workspace access, tool grants and approvals still apply.`);
    try {
      const result = await client.runNextTask(projectId, privacy, explicitModel?.id, explicitModel?.providerId,
        workspaceRoot.trim() || undefined, taskSkill?.selection, task.id, signal, engine);
      if (!inScope()) return result;
      upsertTask(result);
      if (result.state === 'verifying') {
        setNotice(`Engineering task ${result.id} has reached independent verification. Review its evidence in Activity before marking it complete.`);
      } else {
        setNotice(`Engineering task ${result.id} is ${result.state}. Review its current evidence and controls in Activity.`);
      }
      return result;
    } catch (problem) {
      try {
        const refreshed = await client.tasks(projectId);
        if (inScope()) queryClient.setQueryData<Task[]>(queryKeys.tasks(projectId), refreshed.tasks);
      } catch { /* Preserve the original execution error. */ }
      throw problem;
    }
  }

  async function sendMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const requestedContent = draft.trim();
    const stagedAtSubmit = stagedAttachmentsRef.current;
    const submissionMode = activeConversation?.mode ?? newConversationMode;
    const submissionEngine = submissionMode === 'engineering' ? selectedEngineeringEngine : 'native';
    const modelRequired = taskExecutionRequiresModel(submissionMode, privacy, submissionEngine);
    if (!client || !activeProjectId || (!requestedContent && stagedAtSubmit.length === 0) || (modelRequired && !selectedModel) || activeConversationReadOnly ||
        (activeConversationId && !conversationCanCompose) || (conversationView !== 'active' && !conversationCanCompose) ||
        busy || editBusy || editingMessageId || conversationMutationRef.current || viewNeedsExistingChat) return;
    if (submissionMode === 'engineering' && stagedAtSubmit.length > 0) {
      setError('Engineering mode currently accepts text-only requests. Keep these files staged, switch to Chat or Research to send them, or remove them first.');
      return;
    }
    const content = requestedContent || 'Please use the attached files as source material.';
    if (submissionMode === 'engineering' && content.length > MAX_ENGINEERING_TASK_CHARACTERS) {
      setError(`Engineering requests can contain up to ${MAX_ENGINEERING_TASK_CHARACTERS.toLocaleString()} characters. Shorten the request before sending it.`);
      return;
    }
    const attachmentKeys = stagedAtSubmit.map(item => item.idempotencyKey);
    const pendingSave = attachmentSaveOperationRef.current;
    if (attachmentSaveUncertain && pendingSave &&
        (pendingSave.projectId !== activeProjectId || pendingSave.content !== content ||
          JSON.stringify(pendingSave.attachmentKeys) !== JSON.stringify(attachmentKeys) ||
          (activeConversationId && pendingSave.conversationId !== activeConversationId))) {
      setError('A previous message save was not confirmed. Retry the unchanged message and files first so ECHA can safely reuse its request key.');
      return;
    }
    setBusy(true); setError(''); setNotice('');
    const attachmentUploadController = new AbortController();
    requestRef.current = attachmentUploadController;
    let savedConversationId = activeConversationId;
    let messageSaveStarted = false;
    try {
      let conversationId = activeConversationId;
      if (!conversationId) {
        if (conversationView !== 'active') return;
        const title = content.slice(0, 60) || stagedAtSubmit[0]?.file.name.slice(0, 60) || 'File conversation';
        const conversation = await client.createConversation(activeProjectId, title, { mode: submissionMode });
        if (requestRef.current !== attachmentUploadController) return;
        conversationId = conversation.id;
        setConversations(current => [conversation, ...current]);
        preserveAttachmentScopeChangeRef.current = true;
        newConversationProjectRef.current = null;
        moveDraftSnapshotToConversation(conversationId, draft);
        setActiveConversationId(conversationId); currentConversationRef.current = conversationId;
      }
      savedConversationId = conversationId;
      attachmentUploadController.signal.throwIfAborted();
      for (const staged of stagedAtSubmit) {
        if (staged.attachment) continue;
        updateStagedAttachments(current => current.map(item => item.idempotencyKey === staged.idempotencyKey
          ? { ...item, status: 'uploading', error: '' } : item));
        try {
          const result = await client.uploadAttachment(activeProjectId, conversationId, staged.file, staged.idempotencyKey, attachmentUploadController.signal);
          if (requestRef.current !== attachmentUploadController) return;
          updateStagedAttachments(current => current.map(item => item.idempotencyKey === staged.idempotencyKey
            ? { ...item, status: 'uploaded', attachment: result.attachment, error: '' } : item));
        } catch (problem) {
          if (requestRef.current !== attachmentUploadController) return;
          updateStagedAttachments(current => current.map(item => item.idempotencyKey === staged.idempotencyKey
            ? { ...item, status: 'error', error: friendlyError(problem) } : item));
          throw problem;
        }
      }
      attachmentUploadController.signal.throwIfAborted();
      const uploaded = stagedAttachmentsRef.current;
      const attachmentIds = uploaded.flatMap(item => item.attachment ? [item.attachment.id] : []);
      if (attachmentIds.length !== uploaded.length) throw new Error('One or more files are not ready. Retry the upload before sending.');
      const operation = attachmentSaveOperationRef.current;
      const operationMatches = operation && operation.projectId === activeProjectId && operation.conversationId === conversationId &&
        operation.content === content && JSON.stringify(operation.attachmentKeys) === JSON.stringify(attachmentKeys);
      const idempotencyKey = operationMatches ? operation.key : crypto.randomUUID();
      attachmentSaveOperationRef.current = { projectId: activeProjectId, conversationId, content, attachmentKeys, key: idempotencyKey };
      messageSaveStarted = true;
      const saved = await client.createMessage(activeProjectId, conversationId, 'user', content, idempotencyKey, undefined, attachmentIds);
      if (requestRef.current !== attachmentUploadController) return;
      messageSaveStarted = false;
      attachmentSaveOperationRef.current = null;
      setAttachmentSaveUncertain(false);
      clearConversationDraftIfUnchanged(conversationId, draft);
      updateStagedAttachments([]);
      if (attachmentFileInputRef.current) attachmentFileInputRef.current.value = '';
      const history = [...messages, saved];
      if (currentConversationRef.current === conversationId) setMessages(history);
      attachmentUploadController.signal.throwIfAborted();
      if (submissionMode === 'engineering') await runEngineeringTaskForMessage(activeProjectId, conversationId, saved, attachmentUploadController.signal, submissionEngine);
      else await generateReply(activeProjectId, conversationId, history, saved.id, attachmentUploadController);
    } catch (problem) {
      if (requestRef.current !== attachmentUploadController) return;
      if (messageSaveStarted) {
        if (problem instanceof ApiError && problem.status < 500) {
          attachmentSaveOperationRef.current = null;
          setAttachmentSaveUncertain(false);
        } else setAttachmentSaveUncertain(true);
      }
      setError(submissionMode === 'engineering' && problem instanceof DOMException && problem.name === 'AbortError'
        ? 'Cancellation was requested for this Engineering task. Check Activity for its final state before starting more work.'
        : friendlyError(problem));
      if (savedConversationId) client.messages(activeProjectId, savedConversationId)
        .then(result => {
          if (currentConversationRef.current === savedConversationId) setMessages(current => mergeHistory(current, result.messages));
        }).catch(() => {});
    } finally { if (requestRef.current === attachmentUploadController) { requestRef.current = null; setBusy(false); } }
  }

  async function retryReply() {
    if (!client || !activeProjectId || !activeConversationId ||
        (taskExecutionRequiresModel(conversationMode, privacy, selectedEngineeringEngine) && !selectedModel) || activeConversationReadOnly ||
        activeConversation?.isTemporary && conversationView !== 'temporary' || !conversationCanCompose || busy || editBusy || editingMessageId || conversationMutationRef.current) return;
    setBusy(true); setError('');
    const controller = new AbortController();
    requestRef.current = controller;
    try {
      const history = (await client.messages(activeProjectId, activeConversationId, undefined, controller.signal)).messages;
      controller.signal.throwIfAborted();
      if (history.at(-1)?.role !== 'user') throw new Error('There is no unanswered user message to retry.');
      const userMessage = [...history].reverse().find(message => message.role === 'user');
      if (!userMessage) throw new Error('There is no saved user message to retry.');
      if (conversationMode === 'engineering') {
        await runEngineeringTaskForMessage(activeProjectId, activeConversationId, userMessage, controller.signal, selectedEngineeringEngine);
      }
      else {
        const existing = activeConversation?.isTemporary ? null : await client.findChatRun({
          projectId: activeProjectId, conversationId: activeConversationId, userMessageId: userMessage.id
        }, privacy, controller.signal);
        controller.signal.throwIfAborted();
        await generateReply(activeProjectId, activeConversationId, history, userMessage.id, controller,
          existing && ['running', 'complete'].includes(existing.state) ? existing.id : undefined);
      }
    } catch (problem) {
      if (requestRef.current !== controller) return;
      setError(conversationMode === 'engineering' && problem instanceof DOMException && problem.name === 'AbortError'
        ? 'Cancellation was requested for this Engineering task. Check Activity for its final state before starting more work.'
        : friendlyError(problem));
    }
    finally { if (requestRef.current === controller) { requestRef.current = null; setBusy(false); } }
  }

  function startEditingMessage(message: Message) {
    if (busy || editBusy || conversationMutationRef.current || editingMessageId || activeConversationReadOnly || activeConversation?.isTemporary || message.role !== 'user') return;
    setEditingMessageId(message.id);
    setEditingMessageDraft(message.content);
    setError(''); setNotice('');
  }

  function cancelEditingMessage() {
    if (editBusy) return;
    setEditingMessageId(null);
    setEditingMessageDraft('');
  }

  async function editAndRegenerate(message: Message, requestedContent = editingMessageDraft) {
    const editMode = activeConversation?.mode ?? 'chat';
    if (!client || !activeProjectId || !activeConversationId ||
        (taskExecutionRequiresModel(editMode, privacy, selectedEngineeringEngine) && !selectedModel) || activeConversationReadOnly ||
        activeConversation?.isTemporary || busy || editBusy || conversationMutationRef.current) return;
    const content = requestedContent.trim();
    if (!content) { setError('Enter a message before saving the edit.'); return; }
    if (activeConversation?.mode === 'engineering' && content.length > MAX_ENGINEERING_TASK_CHARACTERS) {
      setError(`Engineering requests can contain up to ${MAX_ENGINEERING_TASK_CHARACTERS.toLocaleString()} characters. Shorten the edit before saving it.`);
      return;
    }
    const sourceConversationId = activeConversationId;
    let branchMode = activeConversation?.mode ?? 'chat';
    const controller = new AbortController();
    requestRef.current = controller;
    setEditBusy(true); setError(''); setNotice('');
    try {
      const edited = await client.editMessage(activeProjectId, sourceConversationId, message.id, content, crypto.randomUUID());
      if (requestRef.current !== controller) return;
      if (edited.conversation.projectId !== activeProjectId || edited.conversation.parentId !== sourceConversationId ||
          edited.message.conversationId !== edited.conversation.id || edited.message.role !== 'user' || edited.message.content !== content) {
        throw new Error('The edited conversation response did not match the requested history branch.');
      }
      branchMode = edited.conversation.mode;
      setConversations(current => [edited.conversation, ...current.filter(conversation => conversation.id !== edited.conversation.id)]);
      currentConversationRef.current = edited.conversation.id;
      setActiveConversationId(edited.conversation.id);
      setMessages([edited.message]);
      setEditingMessageId(null); setEditingMessageDraft('');
      olderRequest.current?.abort(); olderRequest.current = null;
      setOlderCursor(null); setLoadingOlder(false);
      const page = await client.messages(activeProjectId, edited.conversation.id, undefined, controller.signal);
      controller.signal.throwIfAborted();
      const history = mergeHistory(page.messages, [edited.message])
        .filter(item => item.conversationId === edited.conversation.id);
      setMessages(history); setOlderCursor(page.nextBefore);
      setNotice('Edited message saved in a new conversation branch. Generating the response…');
      setEditBusy(false);
      setBusy(true);
      if (branchMode === 'engineering') {
        const task = await runEngineeringTaskForMessage(activeProjectId, edited.conversation.id, edited.message, controller.signal, selectedEngineeringEngine);
        setNotice(task ? `Engineering task ${task.id} is ${task.state}. Review its evidence in Activity.` : 'Engineering task was not started.');
      } else {
        await generateReply(activeProjectId, edited.conversation.id, history, edited.message.id, controller);
        setNotice('Response regenerated in a child conversation. The original conversation remains unchanged.');
      }
    } catch (problem) {
      if (requestRef.current !== controller) return;
      setError(branchMode === 'engineering' && problem instanceof DOMException && problem.name === 'AbortError'
        ? 'Cancellation was requested for this Engineering task. Check Activity for its final state before starting more work.'
        : friendlyError(problem));
    } finally { if (requestRef.current === controller) { requestRef.current = null; setBusy(false); setEditBusy(false); } }
  }

  async function regenerateFromMessage(message: Message) {
    await editAndRegenerate(message, message.content);
  }

  function changeConversationView(view: ConversationView) {
    if (busy || editBusy || conversationMutationRef.current) return;
    if (view === conversationView) return;
    newConversationProjectRef.current = null;
    setConversationView(view);
    setConversationActionsId(null); setRenamingConversationId(null); setDeleteConfirmId(null); setPermanentDeleteConfirmId(null); setConversationNameDraft('');
    if (view === 'temporary') setShowTaskForm(false);
    currentConversationRef.current = null;
    setActiveConversationId(null);
    setMessages([]); setOlderCursor(null); setLoadingOlder(false);
    olderRequest.current?.abort(); olderRequest.current = null;
    const label = view === 'active' ? 'Active conversations' : view === 'archived' ? 'Archived conversations' : view === 'trash' ? 'Trash' : 'Temporary chats';
    setNotice(`Showing ${label.toLowerCase()}.`);
  }

  if (!token) return (
    <main className="unlock-shell">
      <section className="unlock-card" aria-labelledby="unlock-title">
        <div className="brandmark" aria-hidden="true">E</div>
        <div className="eyebrow">LOCAL INTELLIGENCE WORKSPACE</div>
        <h1 id="unlock-title">Welcome to ECHA</h1>
        <p>Connect to the assistant running on this computer. The access token stays in this browser tab's memory and is cleared when you leave.</p>
        <form onSubmit={connect}>
          <label htmlFor="api-token">Local API token</label>
          <input id="api-token" type="password" autoComplete="off" required minLength={32} value={tokenInput}
            onChange={event => setTokenInput(event.target.value)} placeholder="Paste the token from your ECHA server" />
          <button className="primary-button full" disabled={connecting}>{connecting ? 'Connecting…' : 'Connect to ECHA'}</button>
        </form>
        {error && <p className="alert" role="alert">{error}</p>}
        <p className="unlock-foot">Page: {window.location.host} · Your token is never stored by this page.</p>
      </section>
    </main>
  );

  return (
    <div className={`app-shell${isPersonalView ? ' personal-mode' : ''}${sidebarCollapsed ? ' sidebar-collapsed' : ''}${primaryView === 'settings' ? ' settings-mode' : ''}`} data-primary-view={primaryView}>
      <a className="skip-workspace-link" href="#workspace-main" onClick={event => {
        event.preventDefault();
        setMobilePanel('chat');
        requestAnimationFrame(() => document.getElementById('workspace-main')?.focus());
      }}>Skip to workspace content</a>
      <aside id="workspace-sidebar" className={`sidebar ${mobilePanel === 'spaces' ? 'mobile-active' : ''}`} aria-label="Workspace navigation">
        <div className="sidebar-top">
          <button className="brand-button" type="button" onClick={() => openWorkspace('home')} aria-label="ECHA Home" disabled={projectInstructionsSaving}>
            <div className="brandmark small" aria-hidden="true">E</div><div><strong>ECHA</strong>
              <span className={`gateway-status ${connectionStatus}`}><i aria-hidden="true" />{workspaceConnectionLabels[connectionStatus]}</span></div>
          </button>
          <button className="sidebar-collapse-toggle icon-button" type="button"
            aria-label={sidebarCollapsed ? 'Expand workspace sidebar' : 'Collapse workspace sidebar'}
            title={sidebarCollapsed ? 'Expand workspace sidebar' : 'Collapse workspace sidebar'}
            aria-expanded={!sidebarCollapsed} aria-controls="workspace-sidebar"
            onClick={() => changeSidebarCollapsed(!sidebarCollapsed)}>
            {sidebarCollapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
          </button>
          <button className="icon-button" onClick={disconnect} title="Disconnect and clear token" aria-label="Disconnect and clear token" disabled={conversationMutationBusy || projectInstructionsSaving}>↪</button>
        </div>
        <CommandPalette handle={commandPaletteRef} commands={workspaceCommands} search={client && activeProjectId ? {
          client, projectId: activeProjectId, tasks,
          onOpenTask: openTaskDetails,
          onOpenMemory: memoryId => { if (openWorkspace('memory')) setFocusedMemoryId(memoryId); },
          onOpenMessage: (conversationId, messageId) => {
            if (openChatWorkspace('chat')) { setConversationView('active'); void openSearchMessage(conversationId, messageId); }
          }
        } : undefined} />
        <button className="new-task-button" type="button" aria-label="New task" title="New task" onClick={openNewTask} disabled={projectInstructionsSaving}>
          <Plus aria-hidden="true" /><span>New task</span>
        </button>
        <WorkspaceNavigation view={primaryView} disabled={projectInstructionsSaving} attentionCount={inboxAttention} agentPresence={agentPresence}
          onNavigate={view => {
            if (view === 'chat' || view === 'developer') { openChatWorkspace(view); return; }
            if (view === 'agents') setPersonalAgentFocusId(null);
            openWorkspace(view);
          }} />
        {isPersonalView ? <section className="project-context" aria-label="Current project">
          {sidebarCollapsed && <button className="collapsed-project-switch" type="button" title={`Current project: ${activeProject?.name ?? 'None'}`}
            aria-label={`Choose project. Current project: ${activeProject?.name ?? 'None'}`}
            onClick={() => { changeSidebarCollapsed(false); requestAnimationFrame(() => document.getElementById('project-context-select')?.focus()); }}>
            <FolderKanban aria-hidden="true" />
          </button>}
          <label htmlFor="project-context-select">CURRENT PROJECT</label>
          <select id="project-context-select" value={activeProjectId ?? ''} onChange={event => {
            const nextProjectId = event.target.value || null;
            if (nextProjectId === activeProjectId || !confirmDiscardProjectInstructions()) return;
            selectActiveProject(nextProjectId);
          }} disabled={projectInstructionsSaving}>
            <option value="" disabled>Choose a project</option>
            {projects.map(project => <option value={project.id} key={project.id}>{project.name}</option>)}
          </select>
          <button type="button" className="project-context-manage" onClick={() => openWorkspace('projects')} disabled={projectInstructionsSaving}><FolderKanban aria-hidden="true" />Manage projects</button>
        </section> : <>
        {sidebarCollapsed && <button className="collapsed-project-switch chat-project-switch" type="button"
          title={`Current project: ${activeProject?.name ?? 'None'}`} aria-label={`Choose project. Current project: ${activeProject?.name ?? 'None'}`}
          onClick={() => { changeSidebarCollapsed(false); requestAnimationFrame(() => document.getElementById('workspace-search')?.focus()); }}>
          <FolderKanban aria-hidden="true" />
        </button>}
        <div className="sidebar-conversation-list">
        <label className="search-label" htmlFor="workspace-search">Search workspaces</label>
        <input id="workspace-search" className="search-input" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search projects or chats" disabled={conversationMutationBusy} />
        <div className="section-heading"><span>PROJECTS</span><button className="text-button" disabled={conversationControlsBusy} onClick={() => setShowProjectForm(value => !value)} aria-label="Create project">+ New</button></div>
        {showProjectForm && <form className="inline-form" onSubmit={addProject}>
          <label htmlFor="project-name">Project name</label><input id="project-name" autoFocus maxLength={200} value={projectName} onChange={event => setProjectName(event.target.value)} required disabled={conversationControlsBusy} />
          <button className="primary-button" type="submit" disabled={conversationControlsBusy}>Create project</button>
        </form>}
        <nav className="project-list" aria-label="Projects">
          {filteredProjects.length === 0 && <p className="sidebar-empty">{projects.length ? 'No matching projects' : 'Create a project to begin.'}</p>}
          {filteredProjects.map(project => <button key={project.id} className={`nav-item ${project.id === activeProjectId ? 'selected' : ''}`} disabled={conversationControlsBusy}
            onClick={() => { selectActiveProject(project.id); setMobilePanel('chat'); }} aria-current={project.id === activeProjectId ? 'page' : undefined}>
            <span className="project-icon" aria-hidden="true">◈</span><span className="nav-text">{project.name}</span>
          </button>)}
        </nav>
        {activeProject && <>
          <div className="section-heading chats-heading"><span>{conversationView === 'active' ? 'CONVERSATIONS' : conversationView === 'archived' ? 'ARCHIVED' : conversationView === 'trash' ? 'TRASH' : 'TEMPORARY CHATS'}</span>
            {conversationView === 'active' && <button className="text-button" disabled={conversationControlsBusy} onClick={() => setShowConversationForm(value => !value)}>+ New</button>}
          </div>
          <label className="conversation-view-control" htmlFor="conversation-view">Conversation view</label>
          <select id="conversation-view" ref={conversationViewSelectRef} className="conversation-view-select" value={conversationView}
            onChange={event => changeConversationView(event.target.value as ConversationView)} disabled={conversationControlsBusy}>
            <option value="active">Active</option><option value="archived">Archived</option><option value="trash">Trash</option><option value="temporary">Temporary</option>
          </select>
          {['active', 'temporary'].includes(conversationView) && <button className="text-button temporary-chat-start" type="button" onClick={() => void startTemporaryConversation()} disabled={conversationControlsBusy}>
            Start temporary chat
          </button>}
          {conversationView === 'temporary' && <p className="help-text temporary-chat-sidebar-note" role="note">
            Temporary chats expire after 24 hours, do not appear in normal history or message search, and are excluded from saved memory. Ending one removes it immediately; database journals or backups may retain data beyond its expiry.
          </p>}
          {showConversationForm && conversationView === 'active' && <form className="inline-form" onSubmit={addConversation}>
            <label htmlFor="conversation-title">Conversation title</label><input id="conversation-title" autoFocus maxLength={200} value={conversationTitle} onChange={event => setConversationTitle(event.target.value)} required disabled={conversationControlsBusy} />
            <button className="primary-button" type="submit" disabled={conversationControlsBusy}>Create conversation</button>
          </form>}
          <nav className="conversation-list" aria-label={conversationView === 'active' ? 'Active conversations' : conversationView === 'archived' ? 'Archived conversations' : conversationView === 'trash' ? 'Deleted conversations in Trash' : 'Temporary conversations'} aria-busy={conversationListBusy}>
            {conversationListBusy && <p className="help-text" role="status">Loading {conversationView === 'trash' ? 'Trash' : `${conversationView} conversations`}…</p>}
            {!conversationListBusy && filteredConversations.length === 0 && <p className="sidebar-empty">{visibleConversations.length ? 'No matching conversations' : conversationView === 'active' ? 'No conversations yet.' : conversationView === 'archived' ? 'No archived conversations.' : conversationView === 'trash' ? 'Trash is empty.' : 'No temporary chats. Start one when you need a private session.'}</p>}
            {filteredConversations.map(conversation => {
              const parent = conversation.parentId ? allKnownConversations.find(item => item.id === conversation.parentId) : undefined;
              const expiryLabel = conversation.expiresAt
                ? Date.parse(conversation.expiresAt) <= currentTime ? `Expired ${shortDate(conversation.expiresAt)}` : `Expires ${shortDate(conversation.expiresAt)}`
                : '';
              const mutationLabel = conversationMutation?.conversationId === conversation.id
                ? conversationMutation.kind === 'rename' ? 'Saving name…' : conversationMutation.kind === 'archive' ? 'Archiving…'
                  : conversationMutation.kind === 'restore' ? 'Restoring…' : conversationMutation.kind === 'trash' ? 'Moving to Trash…'
                    : conversationMutation.kind === 'undelete' ? 'Restoring from Trash…' : conversationMutation.kind === 'purge' ? 'Deleting permanently…' : 'Ending temporary chat…'
                : '';
              return <div className="conversation-row" key={conversation.id} data-conversation-row-id={conversation.id}>
                <button ref={element => { if (element) conversationNavButtonRefs.current.set(conversation.id, element); else conversationNavButtonRefs.current.delete(conversation.id); }}
                  data-conversation-id={conversation.id} className={`nav-item conversation-item ${conversation.id === activeConversationId ? 'selected' : ''}`} disabled={conversationControlsBusy}
                  onClick={() => { newConversationProjectRef.current = null; setActiveConversationId(conversation.id); currentConversationRef.current = conversation.id; setMobilePanel('chat'); }}
                  aria-current={conversation.id === activeConversationId ? 'page' : undefined}>
                  <span aria-hidden="true">{conversation.parentId ? '⑂' : '▤'}</span><span className="nav-text">{conversation.title}</span>
                </button>
                {conversation.isTemporary && <span className="conversation-state-badge temporary" data-expires-at={conversation.expiresAt ?? ''}>Temporary · {expiryLabel}</span>}
                {conversation.archivedAt && <span className="conversation-state-badge">Archived</span>}
                {conversation.deletedAt && <span className="conversation-state-badge deleted">In Trash</span>}
                {parent?.archivedAt && !parent.deletedAt && <span className="conversation-parent-archived">Parent archived</span>}
                {parent?.deletedAt && <span className="conversation-parent-archived">Parent in Trash</span>}
                <button type="button" className="text-button conversation-action-toggle" aria-expanded={conversationActionsId === conversation.id}
                  aria-controls={conversationActionsId === conversation.id ? `conversation-actions-${conversation.id}` : undefined}
                  aria-label={`Actions for ${conversation.title}`} title={`Actions for ${conversation.title}`}
                  disabled={conversationControlsBusy} onClick={() => openConversationActions(conversation)}>More</button>
                {conversationActionsId === conversation.id && <div className="conversation-action-panel" id={`conversation-actions-${conversation.id}`} aria-busy={conversationMutation?.conversationId === conversation.id}>
                  {mutationLabel && <p className="help-text" role="status">{mutationLabel}</p>}
                  {renamingConversationId === conversation.id ? <form className="conversation-rename-form" onSubmit={event => void renameConversation(event, conversation)} aria-busy={conversationMutation?.conversationId === conversation.id}>
                    <label htmlFor={`rename-conversation-${conversation.id}`}>Rename conversation</label>
                    <input id={`rename-conversation-${conversation.id}`} autoFocus maxLength={200} value={conversationNameDraft}
                      onChange={event => setConversationNameDraft(event.target.value)} disabled={conversationControlsBusy} required />
                    {conversationMutation?.conversationId === conversation.id && conversationMutation.kind === 'rename' && <p className="help-text" role="status">Saving conversation name…</p>}
                    <div className="conversation-action-buttons">
                      <button className="primary-button" type="submit" disabled={conversationControlsBusy || !conversationNameDraft.trim()}>{conversationMutation?.kind === 'rename' ? 'Saving…' : 'Save name'}</button>
                      <button className="text-button" type="button" onClick={() => cancelConversationRename(conversation.id)} disabled={conversationControlsBusy}>Cancel</button>
                    </div>
                  </form> : deleteConfirmId === conversation.id ? <div className="conversation-confirmation" role="group" aria-labelledby={`confirm-delete-label-${conversation.id}`}>
                    <p id={`confirm-delete-label-${conversation.id}`} className="help-text">{conversation.isTemporary
                      ? 'End this temporary chat now? It cannot be restored. Local database journals or retained backups may keep data beyond its 24-hour expiry.'
                      : 'Move only this conversation to Trash? Independent branches and copies remain and must be deleted separately. Trash can be restored for 30 days.'}</p>
                    <div className="conversation-action-buttons">
                      <button ref={deleteConversationConfirmButtonRef} data-conversation-action={conversation.isTemporary ? 'Confirm end temporary chat' : 'Confirm move to Trash'} className="primary-button danger-confirm" type="button" disabled={conversationControlsBusy}
                        onClick={() => void (conversation.isTemporary ? endTemporaryConversation(conversation) : moveConversationToTrash(conversation))}>
                        {conversation.isTemporary ? 'Confirm end temporary chat' : 'Confirm move to Trash'}
                      </button>
                      <button className="text-button" type="button" disabled={conversationControlsBusy} onClick={() => { setDeleteConfirmId(null); focusConversationAfterAction(conversation.id); }}>Cancel</button>
                    </div>
                  </div> : permanentDeleteConfirmId === conversation.id ? <div className="conversation-confirmation" role="group" aria-labelledby={`confirm-purge-label-${conversation.id}`}>
                    <p id={`confirm-purge-label-${conversation.id}`} className="help-text">Permanently delete this conversation? This cannot be undone. Independent branches and copies remain and must be deleted separately.</p>
                    {purgeReviewQuery.isPending && <p role="status">Checking linked task data…</p>}
                    {purgeReviewQuery.isError && <p role="alert">Could not review this conversation. <button className="text-button" type="button" onClick={() => void purgeReviewQuery.refetch()}>Retry review</button></p>}
                    {purgeReviewQuery.data?.task && <p className="help-text">Linked task {purgeReviewQuery.data.task.id}: {purgeReviewQuery.data.task.objective} ({purgeReviewQuery.data.task.state}).
                      {purgeReviewQuery.data.eligible && ' Confirming also permanently deletes this task.'}</p>}
                    {purgeReviewQuery.data?.task?.evidence && <details><summary>Review saved task evidence</summary><p className="help-text">{purgeReviewQuery.data.task.evidence}</p></details>}
                    {purgeReviewQuery.data?.task && purgeReviewQuery.data.eligible && purgeReviewQuery.data.task.revision > 1 && <p className="help-text">This removes the task record and saved evidence from ECHA. It cannot recall data already sent to a provider or undo external actions.</p>}
                    {purgeReviewQuery.data && !purgeReviewQuery.data.eligible && <p role="alert">{purgeReviewQuery.data.reason === 'cancel-first'
                      ? 'The task must be completed, failed or cancelled before deletion. Review its state in Tasks, then refresh this review.'
                      : 'This task has dependent records or history that cannot be safely deleted here. The conversation remains in Trash.'}
                      <button className="text-button" type="button" onClick={() => void purgeReviewQuery.refetch()}>Refresh review</button></p>}
                    <div className="conversation-action-buttons">
                      <button ref={permanentDeleteButtonRef} data-conversation-action="Confirm permanent deletion" className="primary-button danger-confirm" type="button" disabled={conversationControlsBusy || !purgeReviewQuery.data?.eligible || purgeReviewQuery.isFetching}
                        onClick={() => void permanentlyDeleteConversation(conversation)}>Confirm permanent deletion</button>
                      <button ref={permanentDeleteCancelRef} className="text-button" type="button" disabled={conversationControlsBusy} onClick={() => { setPermanentDeleteConfirmId(null); focusConversationAfterAction(conversation.id); }}>Cancel</button>
                    </div>
                  </div> : <>
                    {!conversation.archivedAt && !conversation.deletedAt && !conversation.isTemporary && <button data-conversation-action="Rename" className="text-button" type="button" onClick={() => startConversationRename(conversation)} disabled={conversationControlsBusy}>Rename</button>}
                    {conversation.deletedAt ? <>
                      <button data-conversation-action="Restore from Trash" className="text-button" type="button" onClick={() => void restoreFromTrash(conversation)} disabled={conversationControlsBusy}>Restore from Trash</button>
                      <button data-conversation-action="Delete permanently…" className="text-button danger" type="button" onClick={() => { setPermanentDeleteConfirmId(conversation.id); setDeleteConfirmId(null); }} disabled={conversationControlsBusy}>Delete permanently…</button>
                    </> : conversation.archivedAt ? <>
                      <button data-conversation-action="Restore to Active" className="text-button" type="button" onClick={() => void restoreConversation(conversation)} disabled={conversationControlsBusy}>Restore to Active</button>
                      <button data-conversation-action="Move to Trash…" className="text-button danger" type="button" onClick={() => { setDeleteConfirmId(conversation.id); setPermanentDeleteConfirmId(null); }} disabled={conversationControlsBusy}>Move to Trash…</button>
                    </> : conversation.isTemporary ? <button data-conversation-action="End temporary chat…" className="text-button danger" type="button" onClick={() => { setDeleteConfirmId(conversation.id); setPermanentDeleteConfirmId(null); }} disabled={conversationControlsBusy}>End temporary chat…</button>
                      : <>
                        <button data-conversation-action="Archive" className="text-button" type="button" onClick={() => void archiveConversation(conversation)} disabled={conversationControlsBusy}>Archive</button>
                        <button data-conversation-action="Move to Trash…" className="text-button danger" type="button" onClick={() => { setDeleteConfirmId(conversation.id); setPermanentDeleteConfirmId(null); }} disabled={conversationControlsBusy}>Move to Trash…</button>
                      </>}
                  </>}
                </div>}
              </div>;
            })}
          </nav>
          {client && activeProjectId && !conversationControlsBusy && <ConversationSearch key={activeProjectId} client={client} projectId={activeProjectId}
            view={conversationView} onOpen={(id, messageId) => void openSearchMessage(id, messageId, conversationView)} />}
        </>}
        </div>
        <div className="sidebar-foot"><span className="status-dot" /> Local host <span className="foot-muted">· Protected API</span></div>
        </>}
      </aside>

      <main id={primaryView !== 'settings' ? 'workspace-main' : undefined} hidden={primaryView === 'settings'} tabIndex={-1} data-workspace-focus={primaryView !== 'settings' ? '' : undefined} className={`main-panel ${mobilePanel === 'chat' ? 'mobile-active' : ''}`}>
        {isPersonalView ? <div className="personal-main-content">
          {error && <div className="alert banner" role="alert"><span>{error}</span><button onClick={() => setError('')} aria-label="Dismiss error">×</button></div>}
          {notice && <div className="notice banner" role="status"><span>{notice}</span><button onClick={() => setNotice('')} aria-label="Dismiss notice">×</button></div>}
          <Suspense fallback={<WorkspaceLoading />}>
          {primaryView === 'home' && <HomeWorkspace projectId={activeProject?.id ?? null} projectName={activeProject?.name ?? null}
            artifacts={projectContentArtifacts} artifactsLoading={projectArtifactsQuery.isLoading} artifactsError={projectArtifactsQuery.isError}
            onRetryArtifacts={() => { void projectArtifactsQuery.refetch(); }} onOpenArtifact={openProjectArtifact}
            onOpenArtifacts={() => { openWorkspace('artifacts'); }}
            taskDraft={{ value: homeTaskDraft.draft, onChange: homeTaskDraft.update, confirm: homeTaskDraft.confirm,
              pending: homeTaskDraft.pending, begin: homeTaskDraft.begin, finish: homeTaskDraft.finish }}
            tasks={tasks.map(task => ({ id: task.id, title: task.objective, state: task.state, updatedAt: task.updatedAt, agentName: personalAgentNameByTaskId.get(task.id) }))}
            events={recentEvents} inboxItems={activityInbox} backgroundDaemonStatus={backgroundDaemonQuery.data}
            backgroundDaemonLoading={backgroundDaemonQuery.isLoading} backgroundDaemonError={backgroundDaemonQuery.isError}
            onRetryBackgroundDaemon={() => { void backgroundDaemonQuery.refetch(); }} streamStatus={activityStreamStatus}
            loading={tasksQuery.isLoading || recentEventsQuery.isLoading || inboxQuery.isLoading}
            agentActivityLoading={personalAgentActivityQuery.isLoading}
            agentActivityError={personalAgentActivityQuery.isError ? friendlyError(personalAgentActivityQuery.error) : null}
            onRetryAgentActivity={() => { void personalAgentActivityQuery.refetch(); }}
            error={tasksQuery.isError ? friendlyError(tasksQuery.error) : recentEventsQuery.isError ? friendlyError(recentEventsQuery.error) : inboxQuery.isError ? friendlyError(inboxQuery.error) : null}
            onCreateTask={createTask} onCreateAndStartLocalTask={createAndStartHomeLocalTask}
            localTaskModelName={homeLocalToolModel?.id} localTaskRunning={runningTask}
            onCancelLocalTask={homeRun && matchesProjectScope(activeProjectScopeRef.current, homeRun.projectId, homeRun.generation) && !homeRun.cancelling
              ? cancelHomeLocalTask : undefined}
            onOpenChat={() => openChatWorkspace('chat')} onOpenProjects={() => openWorkspace('projects')} onOpenTasks={() => openWorkspace('tasks')}
            onOpenActivity={() => openWorkspace('activity')} onOpenInbox={() => openWorkspace('inbox')} onOpenInboxQuestion={openInboxQuestion}
            onOpenAgents={() => { setPersonalAgentFocusId(null); openWorkspace('agents'); }} onReviewInboxItem={openInboxReviewItem}
            onSelectTask={openTaskDetails} />}
          {primaryView === 'activity' && <ActivityCenter key={`activity:${activeProjectId ?? 'none'}`} view="activity" events={activityEvents}
            artifacts={projectContentArtifacts} onArtifactSelect={openProjectArtifact}
            tasks={tasks.map(task => ({ id: task.id, title: task.objective, state: task.state, updatedAt: task.updatedAt, agentName: personalAgentNameByTaskId.get(task.id) }))}
            agentRuns={agentRunActivityQuery.data?.pages.flatMap(page => page.items) ?? []} agentRunsTruncated={agentRunActivityQuery.hasNextPage ?? false}
            agentRunsLoading={agentRunActivityQuery.isLoading}
            agentRunsLoadingMore={agentRunActivityQuery.isFetchingNextPage}
            onLoadMoreAgentRuns={() => { if (agentRunActivityQuery.hasNextPage && !agentRunActivityQuery.isFetchingNextPage) void agentRunActivityQuery.fetchNextPage(); }}
            agentRunsError={agentRunActivityQuery.isError ? friendlyError(agentRunActivityQuery.error) : null}
            onRetryAgentRuns={() => { void agentRunActivityQuery.refetch(); }}
            inboxItems={activityInbox} onOpenQuestion={openInboxQuestion} streamStatus={activityStreamStatus} isLoading={recentEventsQuery.isLoading || tasksQuery.isLoading || inboxQuery.isLoading}
            taskStatesLoading={tasksQuery.isLoading} taskStatesError={tasksQuery.isError}
            onRetryLiveUpdates={() => setActivityStreamRetry(current => current + 1)}
            error={recentEventsQuery.isError ? friendlyError(recentEventsQuery.error) : tasksQuery.isError ? friendlyError(tasksQuery.error) : inboxQuery.isError ? friendlyError(inboxQuery.error) : null}
            onRetry={() => { void recentEventsQuery.refetch(); void tasksQuery.refetch(); void inboxQuery.refetch(); }}
            historyHasMore={activityHistoryQuery.hasNextPage ?? false} historyLoading={activityHistoryQuery.isLoading}
            historyLoadingMore={activityHistoryQuery.isFetchingNextPage}
            historyPageCount={activityHistoryQuery.data?.pages.length ?? 0}
            historyError={activityHistoryQuery.isError ? 'Try again in a moment.' : null}
            onLoadOlderActivity={() => {
              if (activityHistoryQuery.isError && !activityHistoryQuery.data) void activityHistoryQuery.refetch();
              else if (activityHistoryQuery.hasNextPage && !activityHistoryQuery.isFetchingNextPage) void activityHistoryQuery.fetchNextPage();
            }}
            onReviewApproval={openInboxReviewItem}
            onTaskSelect={openTaskDetails} />}
          {primaryView === 'tasks' && <TasksWorkspace tasks={tasks} selectedTaskId={selectedWorkspaceTaskId} focusTaskRequest={taskSearchFocus}
            reviewDrafts={taskReviewRecovery.drafts} onReviewDraftChange={taskReviewRecovery.change}
            onReviewDraftSubmitted={taskReviewRecovery.submitted} reviewRecoveryStatus={taskReviewRecovery.status}
            onEnableReviewRecovery={taskReviewRecovery.enableRecovery} onDisableReviewRecovery={taskReviewRecovery.disableRecovery}
            projectRepositoryName={projectRepositoryQuery.isError ? null : projectRepositoryQuery.data?.name}
            onRunWithProjectRepository={activeProjectId ? taskId => runNextTask({ taskId, useProjectRepository: true }) : undefined}
            onOpenWorkspaceSettings={() => { openWorkspace('settings'); requestAnimationFrame(() => document.getElementById('workspace-root')?.focus()); }}
            securityWorkspaceRoot={workspaceRoot.trim() || undefined}
            onSecurityReview={activeProjectId ? taskId => runNextTask({ taskId, securityReviewAuthorized: true }) : undefined}
            onIsolatedTests={activeProjectId ? taskId => runNextTask({ taskId, isolatedTestsAuthorized: true }) : undefined}
            onSelectedTaskChange={setSelectedWorkspaceTaskId} isLoading={tasksQuery.isLoading}
            error={tasksQuery.isError ? friendlyError(tasksQuery.error) : null} runningTask={runningTask}
            disabled={!activeProjectId || temporaryConversationActive} hasProject={Boolean(activeProjectId)}
            browserDownload={browserDownloadReady?.projectId === activeProjectId ? browserDownloadReady : null}
            onSaveBrowserDownload={saveBrowserDownloadToDevice} onDismissBrowserDownload={() => setBrowserDownloadReady(null)}
            scheduledAgentWork={scheduledAgentWork} scheduledAgentWorkLoading={scheduledAgentWorkLoading} scheduledAgentWorkError={scheduledAgentWorkError}
            onManageSchedules={agentId => { setPersonalAgentFocusId(agentId ?? null); openWorkspace('agents'); }}
            onRetryScheduledAgentWork={() => { if (personalAgentsQuery.isError) void personalAgentsQuery.refetch(); personalAgentScheduleQueries.forEach(query => { if (query.isError) void query.refetch(); }); }}
            onCreateTask={createTask}
            onCancelTask={id => { const task = tasks.find(item => item.id === id); if (task) void cancelTask(task); }}
            onPauseTask={id => transitionQueuedTask(id, 'paused')}
            onResumeTask={id => transitionQueuedTask(id, 'queued')}
            reviewClient={client} onOpenDeveloper={id => { setSelectedWorkspaceTaskId(id); openWorkspace('developer'); }}
            onVerifyTask={(id, evidence, decision, review) => { const task = tasks.find(item => item.id === id); return task ? verifyTask(task, evidence, decision, undefined, review) : Promise.resolve(false); }}
            onRunTask={activeProjectId ? (taskId, browserUrl, browserAction, browserScreenshotConsent, browserUpload) => runNextTask({ taskId, browserUrl, browserAction, browserScreenshotConsent, browserUpload }) : undefined}
            onRunNext={activeProjectId ? taskId => void runNextTask({ taskId }) : undefined} onRetry={() => void tasksQuery.refetch()}
            taskDetail={client && activeProjectId && selectedWorkspaceTask && <div className="task-detail-integrations">
              {(['completed', 'blocked', 'failed', 'cancelled'].includes(selectedWorkspaceTask.state) || selectedWorkspaceTask.state === 'verifying') &&
                <DeveloperFollowUp key={`${activeProjectId}:${selectedWorkspaceTask.id}:${activeProjectScopeRef.current.generation}`}
                  client={client} projectId={activeProjectId} taskId={selectedWorkspaceTask.id} onSubmit={async (instruction, key) => {
                    const projectId = activeProjectId, generation = activeProjectScopeRef.current.generation;
                    const created = await client.createTaskFollowUp(projectId, selectedWorkspaceTask.id, instruction, key);
                    if (!matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) return;
                    await queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) });
                    if (!matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) return;
                    openTaskDetails(created.id); setNotice('Follow-up queued for review and execution.');
                  }} />}
              <TaskPlanPanel client={client} projectId={activeProjectId} task={selectedWorkspaceTask} />
              <AgentAssignmentsPanel client={client} projectId={activeProjectId} task={selectedWorkspaceTask}
                privacy={privacy} model={explicitModel?.id} providerId={explicitModel?.providerId} workspaceRoot={workspaceRoot.trim() || undefined}
                canRun={!(taskExecutionRequiresModel(conversationMode, privacy, 'native') && !selectedModel)} canRunLocal={canRunLocalToolModel} />
              <TaskEffects client={client} projectId={activeProjectId} taskId={selectedWorkspaceTask.id} />
              <TaskPatchReviews key={`${activeProjectId}:${selectedWorkspaceTask.id}`} client={client} projectId={activeProjectId}
                taskId={selectedWorkspaceTask.id} onReview={item => openTaskPatchReview({ ...item, taskId: selectedWorkspaceTask.id })} />
              {currentPatchRecovery?.taskId === selectedWorkspaceTask.id && patchRecoveryPanel()}
              {appliedPatchId && currentApprovedPatchProposalId === appliedPatchId && !currentPatchProposal && <section className="inline-form" aria-label="Confirmed file operation">
                <p className="help-text">The applied change was confirmed.</p><Button variant="destructive" type="button" onClick={() => void rollbackApprovedPatch()}>Rollback applied change</Button>
              </section>}
              {currentPatchProposal && currentPatchProposal.taskId === selectedWorkspaceTask.id && <section className="inline-form" aria-label="Patch proposal review">
                <h3>{currentPatchProposal.operation === 'create' ? 'Proposed new file' : 'Proposed file change'}</h3><p><strong>{currentPatchProposal.path}</strong></p>
                <p className="help-text">This proposal is bound to the current and proposed SHA-256 hashes. Review both contents before approval.</p>
                <label htmlFor="task-patch-before">{currentPatchProposal.operation === 'create' ? 'Current state · file absent' : 'Current contents'}</label><pre id="task-patch-before" className="patch-preview">{currentPatchProposal.oldContent}</pre>
                <label htmlFor="task-patch-after">Proposed contents</label><pre id="task-patch-after" className="patch-preview">{currentPatchProposal.newContent}</pre>
                {activeProjectId && currentPatchProposal.state === 'pending' && !patchReviewExpired && <PatchProposalVerification
                  key={JSON.stringify([activeProjectId, activeProjectScopeRef.current.generation, currentPatchProposal.id, currentPatchProposal.originalSha256, currentPatchProposal.updatedSha256])}
                  client={client} projectId={activeProjectId} proposal={currentPatchProposal} />}
                <div className="knowledge-actions">{appliedPatchId === currentPatchProposal.id
                  ? <p className="help-text" role="status">The change was applied. You can restore the previous contents.</p>
                  : patchReviewExpired ? <p className="help-text" role="status">This proposal or its approval has expired. Reject it and create a new proposal.</p>
                  : currentPatchProposal.state === 'approved' ? <p className="help-text" role="status">The exact change is approved for a short-lived, single-use apply.</p>
                  : <Button type="button" onClick={() => void approvePatchProposal()}>Approve exact change</Button>}
                  {appliedPatchId !== currentPatchProposal.id && <Button type="button" variant="outline" disabled={Boolean(rejectingPatchId)} onClick={() => void rejectPatchProposal(currentPatchProposal.id)}>
                    {rejectingPatchId === currentPatchProposal.id ? 'Rejecting…' : 'Reject proposal'}</Button>
                  }
                  <Button type="button" variant="outline" onClick={() => setPatchProposal(null)}>Close review</Button></div>
                {currentApprovedPatchProposalId === currentPatchProposal.id && <div className="knowledge-actions">{appliedPatchId === currentPatchProposal.id
                  ? <Button type="button" variant="destructive" onClick={() => void rollbackApprovedPatch()}>Rollback applied change</Button>
                  : !patchReviewExpired && <Button type="button" onClick={() => void applyApprovedPatch()}>Apply approved change</Button>}</div>}
              </section>}
            </div>} />}
          {primaryView === 'developer' && <DeveloperWorkspace projectId={activeProjectId} projectName={activeProject?.name ?? null}
            tasks={tasks} selectedTaskId={selectedWorkspaceTask?.id ?? null} onSelectTask={setSelectedWorkspaceTaskId}
            events={activityEvents} codexEngineeringStatus={codexEngineeringStatusQuery.data ?? null}
            codexEngineeringStatusLoading={codexEngineeringStatusQuery.isLoading}
            codexEngineeringStatusError={codexEngineeringStatusQuery.isError ? friendlyError(codexEngineeringStatusQuery.error) : null}
            codexReadiness={codexProbe} codexChecking={codexChecking} onProbeCodexWithoutTask={checkCodexAppServer}
            loading={tasksQuery.isLoading} error={tasksQuery.isError ? friendlyError(tasksQuery.error) : null}
            onRetryTasks={() => { void tasksQuery.refetch(); }}
            remotePanel={client && activeProjectId ? <RemoteWorkersPanel key={activeProjectId} client={client} projectId={activeProjectId} /> : null}
            filePanel={client && activeProjectId ? <DeveloperFilesPanel
              key={[activeProjectId, selectedWorkspaceTask?.id ?? '', activeProjectScopeRef.current.generation].join(':')}
              client={client} projectId={activeProjectId} taskId={selectedWorkspaceTask?.id ?? null}
              taskState={selectedWorkspaceTask?.state ?? null} projectScopeGeneration={activeProjectScopeRef.current.generation}
              onVerifyEvidence={(ids, review) => selectedWorkspaceTask ? verifyTask(selectedWorkspaceTask, 'Selected build, isolated tests, and any attached lint evidence were reviewed against the current saved source snapshot.', undefined, ids, review) : Promise.resolve(false)}
              onRestoreCheckpoint={(id) => selectedWorkspaceTask ? restoreDeveloperCheckpoint(selectedWorkspaceTask.id, id) : Promise.resolve()}
              onCreatePatch={createDeveloperPatchProposal} /> : null}
            selectedTaskDetail={selectedWorkspaceTask && <div className="task-detail-integrations">
              <p className="help-text">Updated {shortDate(selectedWorkspaceTask.updatedAt)}{personalAgentNameByTaskId.get(selectedWorkspaceTask.id)
                ? ` · Personal agent ${personalAgentNameByTaskId.get(selectedWorkspaceTask.id)}` : ''}</p>
              {selectedWorkspaceTask.evidence && <section aria-label="Task verification evidence">
                <h3>Verification evidence</h3><p className="help-text">{selectedWorkspaceTask.evidence}</p>
              </section>}
              <div className="knowledge-actions" aria-label="Engineering task actions">
                {selectedWorkspaceTask.state === 'queued' && <Button type="button" onClick={() => void runNextTask({ taskId: selectedWorkspaceTask.id })}
                  disabled={runningTask || !activeProjectId}>Run this task</Button>}
                {selectedWorkspaceTask.state === 'paused' && <Button type="button" onClick={() => void transitionQueuedTask(selectedWorkspaceTask.id, 'queued')}
                  disabled={!activeProjectId}>Resume task</Button>}
                {!['completed', 'failed', 'blocked', 'cancelled'].includes(selectedWorkspaceTask.state) && <Button type="button" variant="outline"
                  onClick={() => void cancelTask(selectedWorkspaceTask)}>Cancel task</Button>}
              </div>
              {client && activeProjectId && (['completed', 'blocked', 'failed', 'cancelled'].includes(selectedWorkspaceTask.state) ||
                (selectedWorkspaceTask.state === 'verifying' && (selectedWorkspaceTask.reviewMode === 'workspace-evidence' || !!selectedWorkspaceTask.workspaceClaims?.length))) &&
                <DeveloperFollowUp key={`${activeProjectId}:${selectedWorkspaceTask.id}:${activeProjectScopeRef.current.generation}`}
                  client={client} projectId={activeProjectId} taskId={selectedWorkspaceTask.id} onSubmit={async (instruction, key) => {
                  const projectId = activeProjectId, generation = activeProjectScopeRef.current.generation;
                  if (!client || !projectId) return;
                  const created = await client.createTaskFollowUp(projectId, selectedWorkspaceTask.id, instruction, key);
                  if (!matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) return;
                  void queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) });
                  setSelectedWorkspaceTaskId(created.id); setNotice('Follow-up queued for review and execution.');
                }} />}
              {client && activeProjectId && <>
                <TaskPlanPanel client={client} projectId={activeProjectId} task={selectedWorkspaceTask} />
                <AgentAssignmentsPanel client={client} projectId={activeProjectId} task={selectedWorkspaceTask}
                  privacy={privacy} model={explicitModel?.id} providerId={explicitModel?.providerId} workspaceRoot={workspaceRoot.trim() || undefined}
                  canRun={!(taskExecutionRequiresModel(conversationMode, privacy, 'native') && !selectedModel)} canRunLocal={canRunLocalToolModel} />
                {['blocked', 'failed', 'recovering'].includes(selectedWorkspaceTask.state) &&
                  <TaskEffects client={client} projectId={activeProjectId} taskId={selectedWorkspaceTask.id} />}
              </>}
            </div>}
            terminalPanel={developerStateIsCurrent && <div className="developer-terminal-controls">
              <p className="help-text">Only the fixed, bounded project commands shown here can run. Git log requires a separate short-lived approval.</p>
              <div className="knowledge-actions">
                <Button variant="outline" size="sm" type="button" onClick={() => void runTerminal('git-status')} disabled={!activeProjectId}>Git status</Button>
                <Button variant="outline" size="sm" type="button" onClick={() => void runTerminal('git-diff-stat')} disabled={!activeProjectId}>Git diff summary</Button>
                <Button variant="outline" size="sm" type="button" onClick={() => void runTerminal('node-version')} disabled={!activeProjectId}>Node version</Button>
                <Button variant="outline" size="sm" type="button" onClick={() => void approveTerminalLog()} disabled={!activeProjectId}>Approve Git log</Button>
                <Button variant="outline" size="sm" type="button" onClick={() => void runTerminal('git-log')} disabled={!currentTerminalApprovalId}>Run approved Git log</Button>
              </div>
              {currentTerminalOutput && <pre className="patch-preview" aria-live="polite">{currentTerminalOutput}</pre>}
              <section className="inline-form" aria-label="Git object inspection session">
                <strong>Git object inspection</strong>
                <p className="help-text">Sessions and bounded output are saved locally. After a server restart, interrupted commands remain visible and are never replayed.</p>
                {terminalHistory.length > 0 && <div className="terminal-history" aria-label="Saved terminal sessions">{terminalHistory.map(session =>
                  <button key={session.id} className={`terminal-history-item${terminalSession?.id === session.id ? ' selected' : ''}`} type="button"
                    onClick={() => void loadObjectSession(session.id)}><span>{session.command} · {session.state}</span>
                    <small>{shortDate(session.createdAt)} · {session.eventCount} events</small></button>)}</div>}
                <Button variant="outline" size="sm" type="button" onClick={() => void startObjectSession()}
                  disabled={!activeProjectId || terminalSession?.state === 'running' || terminalSession?.state === 'starting'}>Start inspection</Button>
                {terminalSession && <>
                  <p className="help-text">Session {terminalSession.id.slice(0, 8)} · {terminalSession.state}
                    {terminalSession.state === 'interrupted' ? ' · command was not replayed' : ''}{terminalSession.outputTruncated ? ' · output capped' : ''}</p>
                  <label htmlFor="developer-git-object-id">Object IDs</label>
                  <textarea id="developer-git-object-id" className="terminal-object-input" value={terminalObjectId} onChange={event => setTerminalObjectId(event.target.value)}
                    placeholder="One 40 or 64 character hexadecimal ID per line" rows={3} maxLength={4096} aria-describedby="developer-git-object-help" disabled={terminalSession.state !== 'running'} />
                  <p id="developer-git-object-help" className="help-text">Inspect up to 32 complete IDs at once. Separate IDs with spaces or new lines.</p>
                  <div className="knowledge-actions">
                    <Button variant="outline" size="sm" type="button" onClick={() => void submitObjectId()} disabled={terminalSession.state !== 'running'}>Inspect objects</Button>
                    <Button variant="outline" size="sm" type="button" onClick={() => void refreshObjectSession()}>Refresh output</Button>
                    <Button variant="destructive" size="sm" type="button" onClick={() => void stopObjectSession()} disabled={terminalSession.state !== 'running'}>Stop session</Button>
                  </div>
                  {client && activeProjectId ? <TerminalOutput key={terminalSession.id} client={client} projectId={activeProjectId} session={terminalSession} /> : <pre className="patch-preview" aria-live="polite">{terminalSession.events.filter(event => event.stream !== 'state').map(event => event.text).join('')}
                    {terminalSession.state === 'exited' ? `\nExited: ${terminalSession.exitCode ?? terminalSession.signal ?? 'unknown'}` : ''}
                    {terminalSession.state === 'interrupted' ? '\nInterrupted after restart. The command was not replayed.' : ''}
                    {terminalSession.state === 'failed' ? '\nThe command could not be started.' : ''}</pre>}
                </>}
              </section>
            </div>}
            patchReviewPanel={developerStateIsCurrent && <div className="developer-patch-controls">
              {patchRecoveryPanel()}
              {currentPatchProposalIds.length === 0 && !currentPatchProposal && !currentApprovedPatchProposalId &&
                <p className="help-text">No proposed changes are waiting for review.</p>}
              {currentPatchProposalIds.length > 0 && <section className="inline-form" aria-label="Workspace patch proposals"><strong>Patch proposals need review</strong>
                {currentPatchProposalIds.map(id => <Button key={id} variant="outline" size="sm" type="button" onClick={() => void loadPatchProposal(id)}>
                  Review proposal {id.slice(0, 8)}</Button>)}</section>}
              {currentPatchProposal && <section className="inline-form" aria-label="Patch proposal preview">
                <h3>{currentPatchProposal.operation === 'create' ? 'Proposed new file' : 'Proposed file replacement'}</h3><p><strong>{currentPatchProposal.path}</strong></p>
                <p className="help-text">Before: {currentPatchProposal.originalSha256}<br />After: {currentPatchProposal.updatedSha256}</p>
                <label htmlFor="developer-patch-before">Current contents</label><pre id="developer-patch-before" className="patch-preview">{currentPatchProposal.oldContent}</pre>
                <label htmlFor="developer-patch-after">Proposed contents</label><pre id="developer-patch-after" className="patch-preview">{currentPatchProposal.newContent}</pre>
                {activeProjectId && currentPatchProposal.state === 'pending' && !patchReviewExpired && <PatchProposalVerification
                  key={JSON.stringify([activeProjectId, activeProjectScopeRef.current.generation, currentPatchProposal.id, currentPatchProposal.originalSha256, currentPatchProposal.updatedSha256])}
                  client={client} projectId={activeProjectId} proposal={currentPatchProposal} />}
                <p className="help-text">{appliedPatchId === currentPatchProposal.id ? 'The change was applied.' : patchReviewExpired ? 'This proposal or its approval has expired. Reject it and create a new proposal.' : currentPatchProposal.state === 'approved' ? 'This exact replacement is approved for a single apply.' : 'Approval allows this exact path and content hash for five minutes.'}</p>
                <div className="knowledge-actions">{currentPatchProposal.state === 'pending' && !patchReviewExpired && <Button type="button" onClick={() => void approvePatchProposal()}>Approve exact replacement</Button>}
                  {currentPatchProposal.state === 'approved' && !patchReviewExpired && appliedPatchId !== currentPatchProposal.id && <Button type="button" onClick={() => void applyApprovedPatch()}>Apply approved replacement</Button>}
                  {appliedPatchId === currentPatchProposal.id && <Button variant="destructive" type="button" onClick={() => void rollbackApprovedPatch()}>Rollback applied replacement</Button>}
                  {appliedPatchId !== currentPatchProposal.id && <Button variant="outline" type="button" disabled={Boolean(rejectingPatchId)} onClick={() => void rejectPatchProposal(currentPatchProposal.id)}>
                    {rejectingPatchId === currentPatchProposal.id ? 'Rejecting…' : 'Reject proposal'}</Button>
                  }
                  <Button variant="outline" type="button" onClick={() => setPatchProposal(null)}>Close review</Button></div>
              </section>}
              {currentApprovedPatchProposalId && !currentPatchProposal && <section className="inline-form" aria-label="Approved patch actions">
                <p className="help-text">{appliedPatchId === currentApprovedPatchProposalId ? 'The change was applied.' : 'Reopen the proposal to review its current approval.'}</p>
                {appliedPatchId === currentApprovedPatchProposalId
                  ? <Button variant="destructive" type="button" onClick={() => void rollbackApprovedPatch()}>Rollback applied replacement</Button>
                  : <Button type="button" onClick={() => void loadPatchProposal(currentApprovedPatchProposalId)}>Review approved proposal</Button>}
              </section>}
            </div>} />}
          {primaryView === 'projects' && <ProjectsWorkspace key={activeProjectId ?? 'no-project'} client={client} projects={projects} activeProjectId={activeProjectId}
            focusResearch={focusProjectResearch} onResearchFocused={clearProjectResearchFocus}
            summary={projectWorkspaceSummary} summaryLoading={projectWorkspaceSummaryLoading} summaryError={projectWorkspaceSummaryError}
            conversations={projectContentConversations.filter(conversation => conversation.projectId === activeProjectId && !conversation.isTemporary)}
            conversationsLoading={projectConversationsQuery.isLoading}
            conversationsError={projectConversationsQuery.isError ? friendlyError(projectConversationsQuery.error) : null}
            onRetryConversations={() => void projectConversationsQuery.refetch()}
            onSelectConversation={openProjectConversation} onBrowseConversations={openProjectConversationHistory}
            onOpenAttachmentMessage={attachment => {
              if (!attachment.messageId || !openChatWorkspace('chat')) return;
              setConversationView(attachment.conversationView);
              void openSearchMessage(attachment.conversationId, attachment.messageId, attachment.conversationView);
            }}
            artifacts={projectContentArtifacts} artifactsLoading={projectArtifactsQuery.isLoading}
            artifactsError={projectArtifactsQuery.isError ? friendlyError(projectArtifactsQuery.error) : null}
            onRetryArtifacts={() => void projectArtifactsQuery.refetch()}
            onSelectArtifact={openProjectArtifact} onOpenArtifacts={() => { openWorkspace('artifacts'); }}
            knowledgeSources={projectKnowledgeSourcesQuery.data ?? null} knowledgeSourcesLoading={projectKnowledgeSourcesQuery.isLoading}
            knowledgeSourcesError={projectKnowledgeSourcesQuery.isError ? friendlyError(projectKnowledgeSourcesQuery.error) : null}
            onRetryKnowledgeSources={() => void projectKnowledgeSourcesQuery.refetch()}
            onSelectKnowledgeSource={openProjectKnowledgeSource} onOpenKnowledge={() => { openChatWorkspace('developer'); }}
            instructions={projectInstructionsQuery.data ?? null} instructionsLoading={projectInstructionsQuery.isLoading}
            instructionsSaving={projectInstructionsSaving}
            instructionsError={projectInstructionsQuery.isError ? friendlyError(projectInstructionsQuery.error) : null}
            onInstructionsDirtyChange={reportProjectInstructionsDirty}
            onSaveInstructions={(projectId, input) => saveProjectInstructionsMutation.mutateAsync({
              projectId, ...input, sessionGeneration: projectInstructionsSessionGenerationRef.current
            })}
            onReloadInstructions={async projectId => {
              if (projectId !== activeProjectId) throw new Error('ECHA_PROJECT_CHANGED');
              const result = await projectInstructionsQuery.refetch();
              if (result.error) throw result.error;
              if (!result.data) throw new Error('ECHA_PROJECT_INSTRUCTIONS_UNAVAILABLE');
              return result.data;
            }}
            isLoading={projectsQuery.isLoading} error={projectsQuery.isError ? friendlyError(projectsQuery.error) : null}
            onSelect={id => {
              if (id !== activeProjectId && !confirmDiscardProjectInstructions()) return;
              selectActiveProject(id);
              openWorkspace('home');
            }} onCreate={createProject}
            onSelectTask={openTaskDetails}
            onOpenTasks={() => { if (openWorkspace('tasks')) setSelectedWorkspaceTaskId(null); }} onOpenConversation={() => openChatWorkspace('chat')}
            onOpenMemory={() => openWorkspace('memory')}
            onOpenInbox={() => { openWorkspace('inbox'); }} onOpenInboxQuestion={openInboxQuestion}
            onReviewInboxItem={openInboxReviewItem}
            onSelectAgent={id => { if (openWorkspace('agents')) setPersonalAgentFocusId(id); }}
            onOpenAgents={() => { if (openWorkspace('agents')) setPersonalAgentFocusId(null); }} onRetry={() => void projectsQuery.refetch()} />}
          {primaryView === 'artifacts' && <ArtifactsWorkspace key={`${activeProjectId ?? 'no-project'}:${selectedProjectArtifactId ?? 'latest'}`}
            client={client} projectId={activeProjectId} initialArtifactId={selectedProjectArtifactId} />}
          {primaryView === 'memory' && <MemoryWorkspace key={`${activeProjectId ?? 'no-project'}:${focusedMemoryId ?? 'list'}`} client={client} projectId={activeProjectId} initialMemoryId={focusedMemoryId} memories={memories} captureStatus={memoryCaptureStatus}
            onOpenSource={source => { if (openChatWorkspace('chat')) { setConversationView(source.view); void openSearchMessage(source.conversationId, source.messageId, source.view); } }}
            onCorrected={item => {
              if (activeProjectScopeRef.current.projectId !== item.projectId) return;
              memoryRequests.current.changed();
              if (client) void refreshMemoryLists(client, item.projectId, activeProjectScopeRef.current.generation);
            }}
            settings={memorySettings} loading={memoryLoading} error={memoryError || null} settingsBusy={memorySettingsBusy}
            onSearch={searchMemories} onCreate={createMemory} onDelete={removeMemory} onSettingsChange={updateMemorySettings}
            onRetry={() => { if (activeProjectId && client) {
              const projectId = activeProjectId, generation = activeProjectScopeRef.current.generation;
              setMemoryLoading(true); setMemoryError('');
              void refreshMemoryLists(client, projectId, generation).finally(() => {
                if (matchesProjectScope(activeProjectScopeRef.current, projectId, generation)) setMemoryLoading(false);
              });
            } }} />}
          {primaryView === 'apps' && <AppsWorkspace projectId={activeProjectId} client={client} privacy={privacy} catalog={pluginCatalog} plugins={plugins}
            loading={pluginsQuery.isLoading || pluginCatalogQuery.isLoading} error={pluginsQuery.isError ? friendlyError(pluginsQuery.error) : pluginCatalogQuery.isError ? friendlyError(pluginCatalogQuery.error) : null}
            browserStatus={browserRuntimeQuery.data ?? null} browserLoading={browserRuntimeQuery.isLoading}
            browserError={browserRuntimeQuery.isError ? friendlyError(browserRuntimeQuery.error) : null}
            busy={Boolean(pluginBusy)} enableTargetId={pluginEnableTargetId} onInstall={id => void installPlugin(id)} onBeginEnable={beginPluginEnable}
            onCancelEnable={cancelPluginEnable} onConfirmEnable={(plugin, permissions) => void confirmPluginEnable(plugin, permissions)}
            onPluginAction={(plugin, action) => void changePlugin(plugin, action)} onUpdate={(plugin, version) => void updatePlugin(plugin, version)}
            onRefresh={() => { void pluginsQuery.refetch(); void pluginCatalogQuery.refetch(); void browserRuntimeQuery.refetch(); }}
            onOpenTasks={() => openWorkspace('tasks')} />}
          {primaryView === 'agents' && <PersonalAgentsWorkspace client={client} projectId={activeProjectId}
            initialAgentId={personalAgentFocusId} onInitialAgentSelected={setPersonalAgentFocusId}
            onOpenTask={openTaskDetails}
            onTaskCreated={task => { setSelectedWorkspaceTaskId(task.id); setNotice('Task saved to its personal agent and added to this project.'); setError(''); }}
            onRunTask={(taskId, taskPrivacy) => runNextTask({ taskId, privacy: taskPrivacy, forceNative: true })} />}
          {primaryView === 'inbox' && <ActivityCenter key={`inbox:${activeProjectId ?? 'none'}`} view="inbox" events={recentEvents}
            tasks={tasks.map(task => ({ id: task.id, title: task.objective, state: task.state, updatedAt: task.updatedAt }))}
            inboxItems={activityInbox} focusedQuestionId={focusedInboxQuestionId} isLoading={inboxQuery.isLoading || tasksQuery.isLoading}
            error={inboxQuery.isError ? friendlyError(inboxQuery.error) : tasksQuery.isError ? friendlyError(tasksQuery.error) : null}
            onRetry={() => { void inboxQuery.refetch(); void tasksQuery.refetch(); }}
            onTaskSelect={openTaskDetails}
            onReviewApproval={openInboxReviewItem} onAnswerQuestion={answerInboxQuestion}
            onDismissQuestion={dismissInboxQuestion} onSaveNotificationReceipt={saveInboxNotificationReceipt} onCleanNotificationReceipt={cleanInboxNotificationReceipt}
            onContinueTask={taskId => runNextTask({ taskId })} />}
          </Suspense>
        </div> : <div className={`conversation-workspace${chatPanelOpen ? ' with-side-panel' : ''}`} style={{ '--chat-panel-width': `${chatPanelPercent}%` } as CSSProperties}>
        <div className="conversation-pane">
        <header className="topbar">
          <div className="topbar-title"><div className="eyebrow">{activeProject?.name ?? 'NO PROJECT SELECTED'}</div><h1>{activeConversation?.title ?? 'New conversation'}</h1></div>
          <div className="topbar-actions">
            <span className="environment-badge">● Local API</span>
            <button className="secondary-button new-conversation-action" type="button" onClick={startNewConversation}
              disabled={!activeProjectId || conversationControlsBusy || attachmentSaveUncertain}>
              <Plus aria-hidden="true" /><span>New chat</span>
            </button>
            <button ref={chatPanelButtonRef} className="secondary-button chat-panel-toggle" type="button" aria-label="Open workspace panel" aria-expanded={chatPanelOpen}
              onClick={() => { setChatPanelArtifactId(null); setChatPanelOpen(true); }}><PanelRightOpen aria-hidden="true" /><span>Workspace</span></button>
            {activeConversation && !activeConversation.isTemporary && <button className="secondary-button" onClick={branchConversation} disabled={conversationControlsBusy || activeConversationReadOnly} aria-label="Create a branch with a copy of this conversation’s message history" title={activeConversationReadOnly ? 'Restore this conversation before branching' : 'Start a new conversation with a copy of this message history'}>Branch</button>}
            {client && activeConversation && !activeConversation.isTemporary && !activeConversation.deletedAt &&
              <ConversationExport key={activeConversation.id} client={client} conversation={activeConversation} />}
          </div>
        </header>
        <div className="work-area">
          {error && <div className="alert banner" role="alert"><span>{error}</span><button onClick={() => setError('')} aria-label="Dismiss error">×</button></div>}
          {notice && <div className="notice banner" role="status"><span>{notice}</span><button onClick={() => setNotice('')} aria-label="Dismiss notice">×</button></div>}
          {activeConversation?.archivedAt && !activeConversation.deletedAt && <p className="help-text archived-chat-notice" role="status">This conversation is archived and read-only. Restore it from the sidebar to continue.</p>}
          {activeConversation?.deletedAt && <p className="help-text archived-chat-notice" role="status">This conversation is in Trash and read-only. Restore it from Trash to continue, or confirm permanent deletion there.</p>}
          {activeConversationExpired && <p className="help-text archived-chat-notice" role="status">This temporary chat has expired and is read-only.</p>}
          {activeConversation?.isTemporary && <section className="temporary-chat-notice" aria-label="Temporary chat privacy and persistence" role="note">
            <p><strong>Temporary chat</strong>{activeConversation.expiresAt ? ` · expires ${new Date(activeConversation.expiresAt).toLocaleString()}` : ''}. It is excluded from saved memory, normal conversation history, and normal history search.</p>
            <p>Tasks and workspace actions are durable project records; leave temporary mode before creating or running tasks. The 24-hour app expiry does not guarantee removal from SQLite journals or retained backups.</p>
          </section>}
          <ConversationAnnouncements scope={activeProjectId && activeConversationId ? `${activeProjectId}:${activeConversationId}` : null} messages={messages} viewingHistory={!!newerCursor} />
          <div ref={viewport.viewportRef} className="messages" aria-label="Conversation messages" aria-live="off">
            {!activeProject && <div className="empty-chat"><div className="empty-emblem">✳</div><div className="eyebrow">YOUR SPACE, YOUR CONTROL</div><h2>Start with a project</h2><p>Create a project from the sidebar to keep conversations and tasks scoped together.</p><button className="primary-button" onClick={() => { setMobilePanel('spaces'); setShowProjectForm(true); }}>Create project</button></div>}
            {activeProject && messages.length === 0 && <div className="empty-chat"><div className="empty-emblem">✳</div><div className="eyebrow">READY WHEN YOU ARE</div><h2>What would you like to work on?</h2><p>Ask a question or start a task. Replies come from a real configured provider; unavailable models are shown on the right.</p></div>}
            {olderCursor && <button data-history-older className="text-button" type="button" disabled={loadingOlder} onClick={() => void loadOlderMessages()}>
              {loadingOlder ? 'Loading older messages…' : 'Load older messages'}
            </button>}
            <VirtualConversationList messages={messages} editingMessageId={editingMessageId} listRef={conversationListRef}
              onMessageFocused={() => { viewport.pauseFollowing(); setSearchMessageFocus(null); }} renderMessage={message => {
              const citations = message.role === 'assistant' ? safeMessageCitations(message.citations) : [];
              const feedbackRating = message.role === 'assistant' ? messageFeedbackRating(message) : null;
              const feedbackState = messageFeedbackStates[message.id];
              const linkedTasks = tasks.filter(task => task.conversationId === message.conversationId && task.sourceMessageId === message.id);
              return <article className={`message ${message.role}`} key={message.id} id={`conversation-message-${message.id}`} tabIndex={-1}>
              <div className="message-avatar" aria-hidden="true">{message.role === 'assistant' ? 'E' : message.role === 'user' ? 'Y' : 'S'}</div>
              <div className="message-content">
                <div className="message-meta"><strong>{message.role === 'assistant' ? 'ECHA' : message.role === 'user' ? 'You' : 'System'}</strong><time dateTime={message.createdAt}>{shortDate(message.createdAt)}</time></div>
                {editingMessageId === message.id && message.role === 'user' ? <form className="inline-form message-edit-form" aria-label="Edit this message" aria-busy={editBusy}
                  onSubmit={event => { event.preventDefault(); void editAndRegenerate(message); }}>
                  <label htmlFor={`edit-message-${message.id}`}>Edit your message</label>
                  <textarea id={`edit-message-${message.id}`} aria-label="Edit message content" rows={3} maxLength={100000} autoFocus
                    value={editingMessageDraft} onChange={event => setEditingMessageDraft(event.target.value)} disabled={editBusy} />
                  <p className="help-text">Saving creates a new conversation branch through this turn. Later messages stay in the original conversation.</p>
                  {editBusy && <p className="help-text" role="status">Saving the edited turn and generating a new response…</p>}
                  <div className="message-edit-actions">
                    <button className="secondary-button" type="button" onClick={cancelEditingMessage} disabled={editBusy}>Cancel</button>
                    <button className="primary-button" type="submit" disabled={editBusy || !editingMessageDraft.trim()}>{editBusy ? 'Saving and regenerating…' : 'Save and regenerate'}</button>
                  </div>
                </form> : <div className="message-text"><Suspense fallback={<div className="message-markdown-fallback whitespace-pre-wrap">{message.content}</div>}><MarkdownRenderer content={message.content} idPrefix={message.id}
                  allowGenerativeUI={message.role === 'assistant'} onGenerativeAction={action => handleGenerativeUIAction(message, action)}
                  onHtmlAppLaunch={client ? (html, signal) => client.createSandboxHtmlApp(html, signal) : undefined} /></Suspense></div>}
                {message.role === 'assistant' && safeModelProvenance(message.modelProvenance) && <p className="message-model-provenance" aria-label="Response model">
                  Model · {safeModelProvenance(message.modelProvenance)!.model} · {safeModelProvenance(message.modelProvenance)!.providerId} · {safeModelProvenance(message.modelProvenance)!.kind === 'local' ? 'Local' : 'Cloud gateway'}
                </p>}
                {citations.length > 0 && <nav className="message-citations" aria-label="Sources cited in this answer">
                  {citations.map((citation, index) => {
                    const selected = knowledgeSource?.sourceId === citation.sourceId && knowledgeSource.sha256 === citation.sha256 &&
                      knowledgeSource.startLine === citation.startLine && knowledgeSource.endLine === citation.endLine;
                    const label = `Open cited source ${index + 1}, lines ${citation.startLine} to ${citation.endLine}`;
                    return <Button className="citation-button" key={`${citation.sourceId}:${citation.sha256}:${citation.startLine}:${citation.endLine}:${index}`}
                      variant="outline" size="sm" type="button" data-message-citation={index + 1}
                      aria-label={label} aria-expanded={selected} aria-controls="knowledge-source-preview"
                      aria-busy={knowledgeSourceBusy === citation.sourceId}
                      disabled={knowledgeSourceBusy !== null && knowledgeSourceBusy !== citation.sourceId}
                      onClick={event => void openKnowledgeSource(citation, event.currentTarget)}>
                      <FileText aria-hidden="true" /><span>Source {index + 1}</span><span className="citation-lines">Lines {citation.startLine}–{citation.endLine}</span>
                    </Button>;
                  })}
                </nav>}
                {message.role === 'user' && (message.attachments?.length ?? 0) > 0 && <ul className="message-attachments" aria-label="Files attached to this message">
                  {message.attachments?.map(attachment => <li key={attachment.id}>
                    <Button className="message-attachment-button" variant="outline" size="sm" type="button"
                      data-message-attachment={attachment.id} aria-label={`Preview attachment ${attachment.name}, ${formatDocumentSize(attachment.byteLength)}`}
                      aria-expanded={attachmentPreview?.attachment?.id === attachment.id}
                      aria-controls="attachment-preview-panel" disabled={!client || !activeProjectId}
                      onClick={event => {
                        if (client && activeProjectId) void openAttachmentPreview(attachment, activeProjectId, message.conversationId, event.currentTarget);
                      }}>
                      <Paperclip aria-hidden="true" /><span>{attachment.name}</span><small>{attachment.format.toUpperCase()} · {formatDocumentSize(attachment.byteLength)}</small>
                    </Button>
                  </li>)}
                </ul>}
                {linkedTasks.map(task => <section className="engineering-task-link" key={task.id} aria-label={`Engineering task ${task.id}, ${task.state}`}>
                  <div className="engineering-task-link-head"><strong>Engineering task</strong><span className={`task-state ${task.state}`}>{task.state}</span></div>
                  <p>{task.state === 'verifying' ? 'The run produced evidence. An independent check is required before this task can be marked complete.' : `Task ${task.id} is ${task.state}.`}</p>
                  {task.evidence && <pre className="engineering-task-evidence">{task.evidence.slice(0, 600)}{task.evidence.length > 600 ? '\n… evidence shortened' : ''}</pre>}
                  <Button variant="outline" size="sm" type="button" onClick={() => setMobilePanel('activity')}>Review task in Activity</Button>
                </section>)}
                <div className="message-actions">
                  {message.role === 'assistant' && <MessageCopy text={message.content} />}
                  {message.role === 'assistant' && message.id?.trim() && <Suspense fallback={<span role="status">Loading speech controls…</span>}><LocalSpeechOutput text={message.content} apiToken={token} /></Suspense>}
                  {message.role === 'assistant' && message.id?.trim() && activeConversation && !activeConversation.isTemporary &&
                    <Suspense fallback={<span role="status">Loading artifact actions…</span>}><ProjectArtifactActions client={client} projectId={activeProjectId} conversationId={message.conversationId} messageId={message.id}
                      artifact={projectArtifactsBySourceMessageId.get(message.id) ?? null}
                      artifactListUpdatedAt={projectArtifactsQuery.dataUpdatedAt}
                      onOpenWorkspace={id => { setChatPanelArtifactId(id); setChatPanelOpen(true); }}
                      disabled={activeConversationReadOnly || activeConversation.id !== message.conversationId} /></Suspense>}
                  {message.role === 'assistant' && message.id?.trim() && !activeConversationReadOnly && <>
                    <div className="message-feedback" role="group" aria-label="Rate this ECHA response">
                      <Button className="message-feedback-button" variant="ghost" size="sm" type="button" data-message-feedback="positive"
                        aria-label="Helpful" aria-pressed={feedbackRating === 'positive'} disabled={!client || !activeProjectId || feedbackMutationBusy || !activeConversationId}
                        onClick={() => void toggleMessageFeedback(message, 'positive')}>
                        <ThumbsUp aria-hidden="true" /><span>Helpful</span>
                      </Button>
                      <Button className="message-feedback-button" variant="ghost" size="sm" type="button" data-message-feedback="negative"
                        aria-label="Not helpful" aria-pressed={feedbackRating === 'negative'} disabled={!client || !activeProjectId || feedbackMutationBusy || !activeConversationId}
                        onClick={() => void toggleMessageFeedback(message, 'negative')}>
                        <ThumbsDown aria-hidden="true" /><span>Not helpful</span>
                      </Button>
                    </div>
                    {feedbackState?.status === 'saving' && <span className="message-feedback-status" role="status" aria-live="polite">Saving feedback…</span>}
                    {feedbackState?.status === 'clearing' && <span className="message-feedback-status" role="status" aria-live="polite">Removing feedback…</span>}
                    {feedbackState?.status === 'saved' && <span className="message-feedback-status" role="status" aria-live="polite">
                      {feedbackState.rating ? 'Feedback saved.' : 'Feedback removed.'}
                    </span>}
                    {feedbackState?.status === 'error' && <span className="message-feedback-status error" role="alert">
                      Feedback could not be saved: {feedbackState.error} Choose a vote again to retry.
                    </span>}
                  </>}
                  {message.role === 'user' && editingMessageId !== message.id && <button className="text-button" type="button" onClick={() => startEditingMessage(message)}
                    disabled={conversationControlsBusy || activeConversationReadOnly || Boolean(activeConversation?.isTemporary) || !currentConversationCanRun} aria-label={`Edit message: ${message.content.trim().replace(/\s+/g, ' ').slice(0, 72)}${message.content.trim().length > 72 ? '…' : ''}`}
                    title="Edit this turn and regenerate in a new conversation branch">Edit</button>}
                  {message.role === 'assistant' && message.id === latestMessage?.id && latestUserMessage && !activeConversation?.isTemporary && <button className="text-button" type="button"
                    onClick={() => void regenerateFromMessage(latestUserMessage)} disabled={conversationControlsBusy || activeConversationReadOnly || !currentConversationCanRun}
                    aria-label="Regenerate the latest answer in a new conversation branch" title="Keep the original conversation and generate a fresh answer in a child conversation">Regenerate</button>}
                </div>
              </div>
            </article>;
            }} />
            {newerCursor && <div className="conversation-newer-controls" role="group" aria-label="Newer conversation history">
              <button className="text-button" type="button" disabled={loadingNewer} onClick={() => void loadNewerMessages()}>Load newer messages</button>
              <button className="text-button" type="button" disabled={loadingNewer} onClick={() => void returnToLatestMessages()}>Return to latest messages</button>
            </div>}
            {attachmentPreview && <section id="attachment-preview-panel" className="attachment-preview-panel" role="region" aria-label="Attachment preview" aria-busy={attachmentPreview.loading}>
              <header><div><span className="eyebrow">FILE PREVIEW</span><h2>{attachmentPreview.attachment?.name ?? 'Attachment'}</h2></div>
                <Button variant="ghost" size="sm" type="button" onClick={closeAttachmentPreview} aria-label="Close attachment preview"><X aria-hidden="true" />Close</Button>
              </header>
              {attachmentPreview.loading && <p role="status" aria-live="polite">Loading the saved attachment preview…</p>}
              {attachmentPreview.error && <p className="alert" role="alert">{attachmentPreview.error}</p>}
              {attachmentPreview.attachment && <>
                <p className="attachment-preview-meta">{attachmentPreview.attachment.format.toUpperCase()} · {formatDocumentSize(attachmentPreview.attachment.byteLength)} · SHA-256 {attachmentPreview.attachment.sha256.slice(0, 12)}…</p>
                {attachmentPreview.attachment.format === 'image' && <p className="attachment-image-disclosure">The saved preview contains text extracted locally with OCR. For a new message, image pixels go only to a model verified for image understanding while Local only is active; otherwise only OCR text is sent to the model. Cloud assisted mode never sends image pixels to an external model provider.</p>}
                {attachmentPreview.attachment.chunks.length === 0
                  ? <p className="help-text" role="status">No text preview is available for this file.</p>
                  : <ol className="attachment-preview-chunks" aria-label="Extracted attachment preview">
                    {attachmentPreview.attachment.chunks.slice(0, 3).map(chunk => <li key={chunk.index}>
                      <strong>Chunk {chunk.index + 1}</strong><pre>{chunk.text.slice(0, 2400)}{chunk.text.length > 2400 ? '\n… preview shortened' : ''}</pre>
                      {chunk.references.length > 0 && <small>{chunk.references.map(documentReferenceLabel).join(' · ')}</small>}
                    </li>)}
                  </ol>}
                {attachmentPreview.attachment.chunks.length > 3 && <p className="help-text">Showing 3 of {attachmentPreview.attachment.chunks.length} stored chunks.</p>}
              </>}
            </section>}
            <StreamingResponseView store={streamingStore} busy={busy} activeConversationId={activeConversationId}
              providerId={conversationMode === 'engineering' && selectedEngineeringEngine === 'codex-app-server' ? 'Codex App Server' : selectedModel?.providerId ?? 'provider'} />
          </div>
          <JumpToLatest visible={viewport.showJump} onJump={viewport.jumpToLatest} />
          <div className={`composer-wrap${attachmentDropActive ? ' attachment-drop-active' : ''}`}
            onDragEnter={handleAttachmentDragEnter} onDragOver={handleAttachmentDragOver}
            onDragLeave={handleAttachmentDragLeave} onDrop={handleAttachmentDrop}>
            {attachmentDropActive && <div className="composer-drop-overlay" role="status" aria-live="polite">Drop files to attach · up to 10 files, {formatDocumentSize(MAX_ATTACHMENT_UPLOAD_BYTES)} each</div>}
            {newerCursor && <p className="help-text" role="status">You are viewing earlier history. Return to the latest messages to continue this conversation.</p>}
            {viewNeedsExistingChat && <p className="help-text" role="status">{conversationView === 'archived' ? 'Select an archived conversation to read it, or switch to Active to start a chat.' : conversationView === 'trash' ? 'Select a conversation in Trash to read it. Restore it before continuing.' : 'Start a temporary chat to message in this view.'}</p>}
            {temporaryConversationActive && <p className="help-text temporary-task-guard" role="status">Task records and agent runs are disabled in temporary chats. Switch to Active before creating or running a task.</p>}
            {messages.at(-1)?.role === 'user' && !busy && !editBusy && currentConversationCanRun && !editingMessageId && !activeConversationReadOnly && !conversationMutationBusy && <button className="retry-button" onClick={retryReply} disabled={!conversationCanCompose}>{conversationMode === 'engineering' ? 'Resume Engineering task' : 'Retry unanswered message'}</button>}
            {attachmentInputError && <p className="alert attachment-selection-error" role="alert">{attachmentInputError}</p>}
            {stagedAttachments.length > 0 && <section className="attachment-staging" aria-label="Files staged for the next message" aria-busy={stagedAttachments.some(item => item.status === 'uploading')}>
              <div className="attachment-staging-heading"><strong>Files for this message</strong><span>{stagedAttachments.length} selected · {formatDocumentSize(stagedAttachments.reduce((total, item) => total + item.file.size, 0))}</span></div>
              <ul className="attachment-staging-list" aria-live="polite">
                {stagedAttachments.map(item => <li key={item.idempotencyKey} className={`attachment-staged-item ${item.status}`}>
                  <Paperclip aria-hidden="true" />
                  <div className="attachment-staged-info"><strong>{item.file.name}</strong><small>{item.status === 'pending' ? 'Ready to upload' : item.status === 'uploading' ? 'Uploading securely…' : item.status === 'uploaded' ? `${item.attachment?.format.toUpperCase() ?? 'File'} · uploaded and ready to attach` : item.error || 'Upload failed; retry by sending again.'} · {formatDocumentSize(item.file.size)}</small></div>
                  {item.attachment && <Button variant="ghost" size="sm" type="button" aria-label={`Preview ${item.file.name}`} aria-expanded={attachmentPreview?.attachment?.id === item.attachment.id}
                    aria-controls="attachment-preview-panel" onClick={event => void openAttachmentPreview(item.attachment!, activeProjectId!, activeConversationId!, event.currentTarget, item.attachment!)}>
                    Preview
                  </Button>}
                  <Button className="attachment-remove" variant="ghost" size="sm" type="button" aria-label={`Remove ${item.file.name}`} disabled={busy || attachmentSaveUncertain || item.status === 'uploading'}
                    onClick={() => void removeStagedAttachment(item.idempotencyKey)}><X aria-hidden="true" /></Button>
                </li>)}
              </ul>
              {stagedVisionImages.length > 0 && <p className="attachment-image-disclosure" role="status" aria-live="polite">
                {privacy === 'cloud-assisted'
                  ? 'Images use local OCR. Cloud assisted mode may send the extracted text to the selected provider, but image pixels are never sent to an external model provider.'
                  : selectedModelHasVerifiedVision && stagedVisionLimitExceeded
                    ? `This visual request supports up to ${MAX_VISION_IMAGES} images and ${formatDocumentSize(MAX_VISION_TOTAL_BYTES)} total. Remove images to continue.`
                  : selectedModelHasVerifiedVision
                    ? `Image understanding is available through ${selectedModel?.id}, verified by the local Ollama service. Pixels are sent to that loopback service only; OCR text is also included.`
                    : visionModelsQuery.isPending
                      ? 'Checking installed local image models. Until a verified vision model is selected, only OCR text will be sent.'
                      : visionModelsQuery.isError
                        ? 'Local vision capability could not be verified. Only OCR text will be sent until the local model service is available.'
                      : 'Only OCR text will be sent for this image. Choose a local model marked “Vision verified” to enable visual analysis; pixels stay local.'}
              </p>}
              {attachmentSaveUncertain && <p className="help-text" role="status">The save response was interrupted. Retry the unchanged message to reuse its safe request key before editing or removing files.</p>}
            </section>}
            <div className="composer-mode-control">
              <label htmlFor="conversation-mode">Mode</label>
              <select id="conversation-mode" data-conversation-mode value={conversationMode} aria-describedby="conversation-mode-help"
                disabled={!activeProjectId || busy || editBusy || conversationModeBusy || activeConversationReadOnly || conversationView !== 'active'}
                onChange={event => void changeConversationMode(event.target.value as ConversationMode)}>
                <option value="chat">Chat</option>
                <option value="engineering">Engineering</option>
                <option value="research">Research</option>
                <option value="computer" disabled>Computer · unavailable</option>
                <option value="personal-agent" disabled>Personal Agent · unavailable</option>
              </select>
              <p id="conversation-mode-help" className="help-text" role="status" aria-live="polite">
                {conversationModeBusy ? 'Saving this conversation’s mode…' : conversationMode === 'engineering'
                  ? `Each text request becomes a scoped, durable task (up to ${MAX_ENGINEERING_TASK_CHARACTERS.toLocaleString()} characters). File changes require tool approval, and completion requires independent verification. Attachments are not supported yet.`
                  : conversationMode === 'research'
                    ? 'Research answers use saved project sources and cite verified source ranges. Manage remote search and source imports in Projects. Remote search requires a configured service and cloud-assisted project privacy.'
                    : conversationMode === 'computer'
                      ? 'Computer mode is unavailable in chat. Windows controls are available in Settings when the native service is ready.'
                      : conversationMode === 'personal-agent'
                        ? 'Personal Agent mode is unavailable in chat. Manage agents, schedules and background work in ECHA Agent.'
                        : 'General conversation using the selected privacy mode and an available chat model.'}
              </p>
              {conversationMode === 'research' && <button className="text-button" type="button" disabled={!activeProjectId} onClick={() => {
                if (openWorkspace('projects')) setFocusProjectResearch(true);
              }}>Manage project research sources</button>}
              {conversationMode === 'computer' && <button className="text-button" type="button" onClick={() => { openWorkspace('settings'); }}>Open Windows controls</button>}
              {conversationMode === 'personal-agent' && <button className="text-button" type="button" onClick={() => { openWorkspace('agents'); }}>Open personal agents</button>}
            </div>
            {conversationMode === 'engineering' && <EngineeringEngineControl engine={engineeringEngine} privacy={privacy}
              codexAvailable={codexEngineeringAvailable} checkingAvailability={codexEngineeringStatusQuery.isPending}
              availabilityReason={codexEngineeringStatusQuery.data?.available === false ? codexEngineeringStatusQuery.data.reason : undefined}
              projectInstructions={projectInstructionsQuery.data?.instructions}
              onChange={setEngineeringEngine} />}
            {client && activeProjectId && activeConversationId && !activeConversation?.isTemporary && conversationMode !== 'engineering' &&
              <Suspense fallback={<p role="status">Loading project image picker…</p>}>
                <ProjectImageAttachmentPicker key={`${imagePickerScope}:${imagePickerGeneration}`} projectId={activeProjectId} client={client}
                  disabled={!canAttachProjectImage} onStage={file => {
                    if (!canAttachProjectImage || imagePickerVisit.current.generation !== imagePickerGeneration ||
                        activeProjectIdRef.current !== activeProjectId || currentConversationRef.current !== activeConversationId) return false;
                    const before = stagedAttachmentsRef.current.length;
                    stageAttachmentFiles([file]);
                    return stagedAttachmentsRef.current.length > before;
                  }} />
              </Suspense>}
            <details className="composer-media-capture" onToggle={event => setCapturePanelOpen(event.currentTarget.open)}>
                <summary>Capture camera, screen or video frame</summary>
                {capturePanelOpen && <Suspense fallback={<p role="status">Loading capture controls…</p>}><MediaCapture scopeId={activeProjectId ? JSON.stringify([activeProjectId, activeConversationId, conversationView]) : null}
                  projectId={activeProjectId} assetClient={client}
                  disabled={!canStageAttachments || !capturePanelOpen} onCapture={file => {
                    if (canStageAttachments) stageAttachmentFiles([file]);
                  }} /></Suspense>}
                {videoFrameStatus.isError && <p role="alert">Could not check local video extraction. <Button variant="outline" onClick={() => void videoFrameStatus.refetch()}>Retry</Button></p>}
                {activeProjectId && videoFrameStatus.isLoading ? <p role="status">Checking local video extraction…</p> :
                  capturePanelOpen && !videoFrameStatus.isError && <Suspense fallback={<p role="status">Loading video controls…</p>}><VideoFrameCapture scopeId={activeProjectId ? JSON.stringify([activeProjectId, activeConversationId, conversationView]) : null}
                    configured={videoFrameStatus.data?.configured === true} disabled={!canStageAttachments || !capturePanelOpen}
                    projectId={activeProjectId} assetClient={client}
                    extract={client && activeProjectId ? (file, seconds, signal) => client.extractLocalVideoFrame(activeProjectId, file, seconds, signal) : null}
                    onCapture={file => { if (canStageAttachments) stageAttachmentFiles([file]); }} /></Suspense>}
            </details>
            <details className="composer-media-capture" onToggle={event => setAudioImportOpen(event.currentTarget.open)}>
              <summary>Transcribe a local audio file</summary>
              {audioImportOpen && <Suspense fallback={<p role="status">Loading transcription controls…</p>}><AudioTranscriptionImport scopeId={audioImportScope} apiToken={token}
                disabled={!audioImportOpen || !activeProject || !composerCanCompose || busy || editBusy || conversationMutationBusy || conversationListBusy || activeConversationReadOnly || attachmentSaveUncertain}
                onTranscript={transcript => {
                  if (audioImportScopeRef.current !== audioImportScope) return;
                  setDraft(current => current.trim() ? `${current.trim()}\n${transcript}` : transcript);
                }} /></Suspense>}
            </details>
            <details className="composer-media-capture" onToggle={event => setWakePanelOpen(event.currentTarget.open)}>
              <summary>Wake phrase settings</summary>
              {wakePanelOpen && <Suspense fallback={<p role="status">Loading wake controls…</p>}><WakePhraseListener key={audioImportScope ?? 'no-project'} apiToken={token}
                disabled={!wakePanelOpen || !activeProject || !composerCanCompose || busy || editBusy || conversationMutationBusy || conversationListBusy || activeConversationReadOnly || attachmentSaveUncertain}
                onWake={() => {
                  if (audioImportScopeRef.current !== audioImportScope) return;
                  setNotice('Wake phrase detected.');
                  document.getElementById('message-draft')?.focus();
                }}
                onTranscript={transcript => {
                  if (audioImportScopeRef.current !== audioImportScope) return;
                  setDraft(current => current.trim() ? `${current.trim()}\n${transcript}` : transcript);
                  setNotice('Follow-up added to the draft. Review it before sending.');
                  document.getElementById('message-draft')?.focus();
                }} /></Suspense>}
            </details>
            <form className="composer" onSubmit={event => { if (newerCursorRef.current) { event.preventDefault(); return; } void sendMessage(event); }}>
              <Input ref={attachmentFileInputRef} id="message-attachments" className="sr-only" type="file" multiple accept={supportedDocumentAccept}
                onChange={chooseAttachments} disabled={!activeProjectId || !composerCanCompose || busy || attachmentSaveUncertain || activeConversationReadOnly || conversationMode === 'engineering'}
                aria-label="Choose files to attach to your message" />
              <Button className="attach-button" variant="outline" type="button" aria-label="Attach files" title="Attach files"
                disabled={!activeProjectId || !composerCanCompose || busy || attachmentSaveUncertain || activeConversationReadOnly || conversationMode === 'engineering'}
                onClick={() => attachmentFileInputRef.current?.click()}><Paperclip aria-hidden="true" /></Button>
              <Suspense fallback={<span role="status">Loading microphone controls…</span>}><PushToTalk key={`${activeProjectId ?? ''}:${activeConversationId ?? ''}:${privacy}`} apiToken={token} disabled={!activeProject || !currentConversationCanRun || editBusy || conversationMutationBusy || conversationListBusy || !composerCanCompose || Boolean(editingMessageId) || activeConversationReadOnly || attachmentSaveUncertain}
                onTranscript={transcript => {
                  if (voiceTaskScopeRef.current !== voiceTaskScope) return;
                  setDraft(current => current.trim() ? `${current.trim()}\n${transcript}` : transcript);
                  if (voiceTaskScope) setVoiceTaskDraft({ scope: voiceTaskScope, transcript, reviewing: false });
                }} /></Suspense>
              <label className="sr-only" htmlFor="message-draft">Message ECHA</label>
              <MessageDraftInput value={draft} onChange={setDraft} mode={composerSendMode}
                placeholder={activeProject ? currentConversationCanRun ? conversationView === 'temporary' && !activeConversationId ? 'Start a temporary chat first' : 'Message ECHA…' : 'No model available in this privacy mode' : 'Create a project first'}
                disabled={!!newerCursor || !activeProject || !currentConversationCanRun || busy || editBusy || conversationMutationBusy || conversationListBusy || !composerCanCompose || Boolean(editingMessageId) || activeConversationReadOnly || attachmentSaveUncertain} />
              {busy ? <button className="stop-button" type="button" onClick={() => requestRef.current?.abort()}>Stop</button>
                : <button className="send-button" type="submit" disabled={!!newerCursor || !activeProject || !currentConversationCanRun || (!draft.trim() && stagedAttachments.length === 0) || editBusy || conversationMutationBusy || conversationListBusy || !composerCanCompose || Boolean(editingMessageId) || activeConversationReadOnly} aria-label="Send message">↗</button>}
            </form>
            {voiceTaskDraft && voiceTaskDraft.scope === voiceTaskScope && <div className="voice-task-panel">
              {voiceTaskDraft.reviewing ? <VoiceTaskReview scopeId={voiceTaskScope} initialTranscript={voiceTaskDraft.transcript}
                disabled={activeConversationReadOnly || editBusy || conversationMutationBusy || conversationListBusy}
                onCreate={createReviewedVoiceTask} onStart={startReviewedVoiceTask} onCancelRun={cancelReviewedVoiceTask} onOpenTask={openTaskDetails}
                startDisabled={runningTask || !visibleModels.some(model => model.kind === 'local')}
                onClose={() => setVoiceTaskDraft(null)} /> :
                <Button type="button" variant="outline" onClick={() => setVoiceTaskDraft(current => current && { ...current, reviewing: true })}>
                  Review transcript as a task
                </Button>}
            </div>}
            {privacy === 'cloud-assisted' && client && activeProjectId && <Suspense fallback={<p role="status">Loading cloud voice controls…</p>}>
              <OpenAIRealtimeVoice key={`${activeProjectId}:${activeProjectScopeRef.current.generation}:${privacy}`} client={client} projectId={activeProjectId}
                onReviewTask={voiceTaskScope && composerCanCompose && !activeConversationReadOnly && !editBusy && !conversationMutationBusy && !conversationListBusy && !busy && !voiceTaskDraft?.reviewing ? transcript => {
                  if (voiceTaskScopeRef.current !== voiceTaskScope) return;
                  setVoiceTaskDraft({ scope: voiceTaskScope, transcript, reviewing: true });
                  setNotice('Review the voice task before creating it.');
                } : undefined}
                onUseTranscript={voiceTaskScope && composerCanCompose && !activeConversationReadOnly && !editBusy && !conversationMutationBusy && !conversationListBusy && !busy ? transcript => {
                  if (!voiceTaskScope || voiceTaskScopeRef.current !== voiceTaskScope || !composerCanCompose || activeConversationReadOnly ||
                      editBusy || conversationMutationBusy || conversationListBusy || busy) return;
                  setDraft(current => current.trim() ? `${current.trim()}\n${transcript}` : transcript);
                  setNotice('Voice transcript added to the draft. Review it before sending.');
                  document.getElementById('message-draft')?.focus();
                } : undefined} />
            </Suspense>}
            <details className="voice-privacy-details"><summary>Voice privacy</summary><p>Push-to-talk microphone audio is transcribed in this browser and is never sent to ECHA or a model provider. The pinned public speech model is stored on this device and served through ECHA’s authenticated local service. For first-time setup, install it with <code>pnpm --dir web exec node scripts/verify-local-stt.mjs --install-only</code>. The recording is discarded after transcription; the transcript is added to your draft for review and follows the selected privacy mode only if you choose to send it. OpenAI live cloud voice is a separate opt-in session.</p></details>
            <ComposerSendPreferences mode={composerSendMode} onChange={changeComposerSendMode} />
            <div className="composer-foot"><span>{composerShortcutHint(composerSendMode)} · Drop files or use Attach files</span><span>Voice transcription runs on this device</span></div>
          </div>
        </div>
        </div>
        {chatPanelOpen && <>
          <PanelDivider percent={chatPanelPercent} onChange={setChatPanelPercent} />
          <ChatSidePanel key={`${activeProjectId ?? 'no-project'}:${chatPanelArtifactId ?? 'latest'}`} client={client} projectId={activeProjectId}
            artifacts={projectContentArtifacts} artifactsLoading={projectArtifactsQuery.isLoading} artifactsError={projectArtifactsQuery.isError}
            tasks={tasks} initialArtifactId={chatPanelArtifactId} onRetryArtifacts={() => void projectArtifactsQuery.refetch()}
            onClose={() => { restoreChatPanelFocus.current = true; setChatPanelOpen(false); }}
            onOpenArtifact={openProjectArtifact} onOpenTask={openTaskDetails} />
        </>}
        </div>}
      </main>

      <aside className={`inspector ${mobilePanel === 'activity' || (primaryView === 'settings' && mobilePanel === 'chat') ? 'mobile-active' : ''}`}
        id={primaryView === 'settings' ? 'workspace-main' : undefined}
        tabIndex={primaryView === 'settings' ? -1 : undefined} data-workspace-focus={primaryView === 'settings' ? '' : undefined}
        role={primaryView === 'settings' ? 'main' : undefined} aria-label="Session settings">
        <div className="inspector-top"><div className="eyebrow">CONTROL CENTER</div><h2>Session settings</h2></div>
        {primaryView === 'settings' && <ThemeControl />}
        {primaryView === 'settings' && <NotificationReceiptSettings client={client} />}
        <section className="inspector-section" aria-labelledby="privacy-heading">
          <h3 id="privacy-heading">Privacy mode</h3>
          <div className="segmented" role="group" aria-label="Privacy mode">
            <button aria-pressed={privacy === 'local-only'} className={privacy === 'local-only' ? 'active' : ''} onClick={() => changePrivacyMode('local-only')}>Local only</button>
            <button aria-pressed={privacy === 'cloud-assisted'} className={privacy === 'cloud-assisted' ? 'active' : ''} onClick={() => changePrivacyMode('cloud-assisted')}>Cloud assisted</button>
          </div>
          {cloudDisclosureOpen && <CloudProcessingDisclosure onCancel={() => setCloudDisclosureOpen(false)} onConfirm={() => {
            setCloudDisclosureOpen(false); setPrivacy('cloud-assisted'); setModelKey(''); setReasoningEffort('automatic');
          }} />}
          <p className="help-text">{privacy === 'local-only' ? 'Only local Ollama models can receive your messages.' : 'Configured gateways may send your messages to external providers.'}</p>
        </section>
        <section className="inspector-section" aria-labelledby="model-heading">
          <div className="section-title-row"><h3 id="model-heading">Model</h3><button className="text-button" type="button" onClick={() => void refreshModels()} disabled={modelsLoading} aria-busy={modelsLoading}>Refresh</button></div>
          <label className="sr-only" htmlFor="model-select">Choose model</label>
          <select id="model-select" value={selectedModel ? modelSelectionKey(selectedModel) : ''} onChange={event => { setModelKey(event.target.value); setReasoningEffort('automatic'); }} disabled={visibleModels.length === 0}>
            {visibleModels.length === 0 && <option value="">No available models</option>}
            {visibleModels.map(candidate => <option key={modelSelectionKey(candidate)} value={modelSelectionKey(candidate)}>{candidate.id} · {candidate.providerId}{verifiedLocalVisionModels.some(model => model.id === candidate.id && model.providerId === candidate.providerId) ? ' · Vision verified' : ''}</option>)}
          </select>
          <ProjectModelPreferenceControl key={`${activeProjectId ?? 'none'}:${activeProjectScopeRef.current.generation}:${privacy}`}
            client={client} projectId={activeProjectId} privacy={privacy} query={projectModelPreference} selectedModel={selectedModel} manualSelection={Boolean(explicitModel)}
            savedModelAvailable={Boolean(projectModelPreference.data?.route && visibleModels.some(model =>
              model.providerId === projectModelPreference.data?.route?.providerId && model.id === projectModelPreference.data?.route?.model))}
            onClearManualSelection={() => {
              setManualModelSelection(current => current === manualModelSelection ? null : current);
              setReasoningEffort('automatic');
            }} />
          {advertisedReasoningEfforts.length > 0 ? <div className="reasoning-effort-control">
            <label className="help-text reasoning-effort-label" htmlFor="reasoning-effort">Reasoning effort</label>
            <select id="reasoning-effort" value={selectedReasoningEffort ?? 'automatic'} onChange={event => {
              const value = event.target.value;
              setReasoningEffort(value === 'automatic' ? 'automatic' : advertisedReasoningEfforts.includes(value as ReasoningEffort) ? value as ReasoningEffort : 'automatic');
            }}>
              <option value="automatic">Automatic · provider default</option>
              {advertisedReasoningEfforts.map(effort => <option key={effort} value={effort}>{reasoningEffortLabels[effort]}</option>)}
            </select>
            <p className="help-text">Only effort choices advertised for this model are available.</p>
          </div> : <p className="help-text reasoning-effort-status" role="status" aria-live="polite">
            Reasoning effort is automatic. {selectedModel ? 'This model does not advertise manual effort choices.' : 'Manual effort choices are unavailable until a model is selected.'}
          </p>}
          <ModelCatalogDetails providers={providers} {...(selectedModel ? { selectedModel } : {})} loading={modelsLoading} error={modelsError} />
          <ModelCapabilityPanel key={privacy} client={client} privacy={privacy} providers={providers} {...(selectedModel ? { selectedModel } : {})} />
          <ModelRoutingObservations key={privacy} client={client} privacy={privacy} />
        </section>
        <Suspense fallback={<p role="status">Loading local diagnostics…</p>}><DiagnosticsControl client={client} projectId={activeProjectId} tasks={tasks} /></Suspense>
        <section className="inspector-section" aria-labelledby="codex-app-server-heading">
          <h3 id="codex-app-server-heading">Codex App Server</h3>
          <p className="help-text">Check the local Codex stdio connection. This probe sends no task or workspace content and starts no thread or model turn.</p>
          <button className="text-button" type="button" onClick={() => void checkCodexAppServer()} disabled={codexChecking}>
            {codexChecking ? 'Checking local connection…' : 'Check local connection'}
          </button>
          {codexProbe && <p role="status" className="help-text">
            {codexProbe.available ? `Connected over ${codexProbe.transport}${codexProbe.version ? ` · ${codexProbe.version}` : ''}. Inference was not started.` : `Not available · ${codexProbe.reason}.`}
          </p>}
        </section>
        <section className="inspector-section" aria-labelledby="memory-heading">
          <h3 id="memory-heading">Project memory</h3>
          <button className="text-button" type="button" disabled={!activeProjectId} onClick={() => openWorkspace('memory')}>Manage and correct memories</button>
          <p className="help-text">Automatic capture starts off. When enabled, ECHA considers stable preferences and project facts from new user messages, skips secret-like messages, and records provenance. Automatic captures expire after the selected period. Manual notes stay until you remove them. Retrieved memories follow the selected chat privacy mode.</p>
          <label className="memory-capture-toggle"><input type="checkbox" checked={memorySettings.autoCaptureEnabled} onChange={event => updateMemorySettings({ ...memorySettings, autoCaptureEnabled: event.target.checked })} disabled={!activeProjectId || memorySettingsBusy} /> Automatically remember eligible messages</label>
          <label className="help-text" htmlFor="memory-retention">Automatic capture retention</label>
          <select className="memory-retention-select" id="memory-retention" value={memorySettings.retentionDays} onChange={event => updateMemorySettings({ ...memorySettings, retentionDays: Number(event.target.value) as MemorySettings['retentionDays'] })} disabled={!activeProjectId || memorySettingsBusy}>
            <option value={30}>30 days</option><option value={90}>90 days</option><option value={365}>365 days</option>
          </select>
          <p className="help-text" aria-live="polite">Capture queue · {memoryCaptureStatus.queued} waiting · {memoryCaptureStatus.processing} processing · {memoryCaptureStatus.completed} saved · {memoryCaptureStatus.skipped} skipped · {memoryCaptureStatus.failed} failed. Retrieved memories follow the selected chat privacy mode.</p>
          <form className="inline-form" onSubmit={saveMemory}>
            <label htmlFor="memory-draft">Remember</label>
            <textarea id="memory-draft" rows={2} maxLength={4000} value={memoryDraft} onChange={event => setMemoryDraft(event.target.value)} placeholder="A preference, decision, or project fact" />
            <button className="text-button" type="submit" disabled={!activeProjectId || !memoryDraft.trim()}>Save memory</button>
          </form>
          <div className="inline-form"><label htmlFor="memory-query">Find memory</label><input id="memory-query" maxLength={200} value={memoryQuery} onChange={event => setMemoryQuery(event.target.value)} /><button className="text-button" type="button" onClick={() => void searchMemories()}>Search</button></div>
          <div className="task-list">{memories.map(item => <article className="task-card" key={item.id}><p>{item.content}</p><p className="help-text">{item.memoryType} · confidence {Math.round(item.confidence * 100)}% · saved from {item.source} · {shortDate(item.createdAt)}{item.expiresAt ? ` · expires ${shortDate(item.expiresAt)}` : ' · kept until forgotten'}</p><button className="text-button danger" type="button" onClick={() => removeMemory(item.id)}>Forget</button></article>)}{memories.length === 0 && <p className="help-text">No matching memories.</p>}</div>
        </section>
        <section className="inspector-section" aria-labelledby="plugins-heading">
          <div className="section-title-row"><h3 id="plugins-heading">Project plugins</h3><button className="text-button" type="button" onClick={() => void pluginsQuery.refetch()} disabled={!activeProjectId || pluginsQuery.isFetching}>Refresh</button></div>
          <p className="help-text">Installations and grants are scoped to this project. Sample plugins provide declarative skill guidance and access only to tools already allowed by the local MCP configuration. Arbitrary plugin code is disabled.</p>
          {!activeProjectId && <p className="help-text">Choose a project to manage its plugins.</p>}
          {activeProjectId && pluginsQuery.isLoading && <p className="help-text" role="status">Loading project plugins…</p>}
          {activeProjectId && pluginsQuery.isError && <p className="alert" role="alert">Could not load plugins: {friendlyError(pluginsQuery.error)}</p>}
          {activeProjectId && plugins.length === 0 && !pluginsQuery.isLoading && <p className="help-text">No plugins are installed in this project.</p>}
          <div className="task-list" aria-label="Installed project plugins">
            {plugins.map(plugin => {
              const catalogItem = pluginCatalog.find(item => item.id === plugin.id);
              const latestVersion = catalogItem?.versions.at(-1);
              const canUpdate = Boolean(latestVersion && catalogItem && catalogItem.versions.indexOf(latestVersion) > catalogItem.versions.indexOf(plugin.version));
              return <article className="task-card" key={plugin.id}>
                <div className="task-card-top"><strong>{plugin.name}</strong><span className={`task-state ${plugin.status === 'enabled' ? 'completed' : plugin.status === 'revoked' ? 'failed' : 'queued'}`}>{plugin.status}</span></div>
                <p>{plugin.description}</p>
                <p className="help-text">Version {plugin.version} · declarative manifest · requested: {plugin.permissions.join(', ') || 'none'} · granted: {plugin.grantedPermissions.join(', ') || 'none'}</p>
                <p className="help-text">Manifest SHA-256 · <code>{plugin.manifestSha256}</code></p>
                <div className="knowledge-actions" aria-label={`${plugin.name} actions`}>
                  {plugin.status === 'disabled' && <button className="text-button" type="button" ref={node => { if (node) pluginToggleButtonRefs.current.set(plugin.id, node); else pluginToggleButtonRefs.current.delete(plugin.id); }} onClick={() => beginPluginEnable(plugin)} disabled={Boolean(pluginBusy)}>Review permissions and enable</button>}
                  {plugin.status === 'enabled' && <button className="text-button" type="button" ref={node => { if (node) pluginToggleButtonRefs.current.set(plugin.id, node); else pluginToggleButtonRefs.current.delete(plugin.id); }} onClick={() => void changePlugin(plugin, 'disable')} disabled={Boolean(pluginBusy)}>Disable</button>}
                  {plugin.status !== 'revoked' && <button className="text-button danger" type="button" onClick={() => void changePlugin(plugin, 'revoke')} disabled={Boolean(pluginBusy)}>Revoke grants</button>}
                  {plugin.status === 'revoked' && <span className="help-text">Revoked grants cannot be restored. Uninstall to remove this project record.</span>}
                  {canUpdate && latestVersion && <button className="text-button" type="button" onClick={() => void updatePlugin(plugin, latestVersion)} disabled={Boolean(pluginBusy)}>Update to {latestVersion}</button>}
                  <button className="text-button danger" type="button" onClick={() => void changePlugin(plugin, 'uninstall')} disabled={Boolean(pluginBusy)}>Uninstall</button>
                </div>
                {pluginEnableTargetId === plugin.id && plugin.status === 'disabled' && <PluginScopeConfirmation
                  key={`${activeProjectId}-${plugin.id}`}
                  pluginId={plugin.id}
                  pluginName={plugin.name}
                  requestedPermissions={plugin.permissions}
                  busy={Boolean(pluginBusy)}
                  onCancel={() => cancelPluginEnable(plugin.id)}
                  onConfirm={permissions => void confirmPluginEnable(plugin, permissions)}
                />}
                {primaryView === 'settings' && activeProjectId && client && plugin.status !== 'revoked' && <Suspense fallback={<WorkspaceLoading />}><PluginSettings
                  key={`${activeProjectId}/${plugin.id}/${plugin.version}`}
                  client={client} projectId={activeProjectId} pluginId={plugin.id} disabled={Boolean(pluginBusy)}
                /></Suspense>}
                {plugin.skills.map(skill => <div className="inline-form" key={skill.id}>
                  <strong>{skill.description}</strong>
                  <button className="text-button" type="button" onClick={() => void viewPluginSkill(plugin, skill.id)} disabled={Boolean(pluginBusy) || plugin.status !== 'enabled' || !plugin.grantedPermissions.includes('skills.read')}>View declared skill</button>
                </div>)}
                {plugin.status === 'enabled' && plugin.skills.length > 0 && !plugin.grantedPermissions.includes('skills.read') && <p className="help-text">Grant skills.read to load this plugin’s declared instructions.</p>}
                {plugin.status === 'enabled' && plugin.mcpTools.length > 0 && plugin.grantedPermissions.includes('mcp.read') && <div className="inline-form">
                  <label htmlFor={`plugin-args-${plugin.id}`}>JSON arguments for declared MCP tools</label>
                  <textarea id={`plugin-args-${plugin.id}`} rows={3} maxLength={10000} value={pluginArgs} onChange={event => setPluginArgs(event.target.value)} />
                  <div className="knowledge-actions">{plugin.mcpTools.map(toolName => <button key={toolName} className="text-button" type="button" onClick={() => void callPluginTool(plugin, toolName)} disabled={Boolean(pluginBusy)}>Call {toolName}</button>)}</div>
                </div>}
                {plugin.status === 'enabled' && plugin.mcpTools.length > 0 && !plugin.grantedPermissions.includes('mcp.read') && <p className="help-text">Grant mcp.read to call this plugin’s declared tools.</p>}
                <p className="help-text">Installed {shortDate(plugin.installedAt)} · updated {shortDate(plugin.updatedAt)}</p>
              </article>;
            })}
          </div>
          {pluginCatalogQuery.isError && <p className="alert" role="alert">Could not load the local plugin catalog: {friendlyError(pluginCatalogQuery.error)}</p>}
          {pluginCatalog.filter(item => !plugins.some(plugin => plugin.id === item.id)).map(item => <article className="task-card" key={item.id}>
            <strong>{item.name}</strong><p>{item.description}</p><p className="help-text">Published by {item.publisher} · version {item.versions.at(-1)} · requested permissions: {item.permissions.join(', ') || 'none'}</p>
            <button className="primary-button" type="button" onClick={() => void installPlugin(item.id)} disabled={!activeProjectId || Boolean(pluginBusy)}>Install for this project</button>
          </article>)}
          <p className="help-text" aria-live="polite">{pluginBusy ? `Plugin ${pluginBusy} in progress…` : pluginSkill ? `Skill ${pluginSkill.id} · ${pluginSkill.description}` : pluginOutput ? 'Plugin operation result' : ''}</p>
          {pluginSkill && <pre className="patch-preview" aria-label="Declared plugin skill instructions">{pluginSkill.instructions}</pre>}
          {pluginOutput && <pre className="patch-preview" aria-label="Plugin result" aria-live="polite">{pluginOutput}</pre>}
        </section>
        {primaryView === 'settings' && activeProjectId && client && <section className="inspector-section" aria-label="Native Windows computer tools">
          <Suspense fallback={<WorkspaceLoading />}><WindowsUiaPanel key={activeProjectId} client={client} projectId={activeProjectId} /></Suspense>
        </section>}
        <section className="inspector-section tasks-section" aria-labelledby="tasks-heading">
          <div className="section-title-row"><h3 id="tasks-heading">Task records</h3>{activeProject && <button className="text-button" onClick={() => setShowTaskForm(value => !value)} disabled={temporaryConversationActive}>+ New</button>}</div>
          <p className="help-text">Run a bounded model task. Tool access remains restricted to registered, granted capabilities; completion requires independent verification.</p>
          {temporaryConversationActive && <p className="help-text temporary-task-guard" role="status">Creating or running durable tasks is disabled while a temporary chat is active. Switch the conversation view to Active first.</p>}
          <label className="help-text" htmlFor="workspace-root">Workspace folder (within server allowed root)</label><input id="workspace-root" value={workspaceRoot} onChange={event => setWorkspaceRoot(event.target.value)} placeholder="C:\Projects\my-project" />
          <section className="inline-form knowledge-panel" aria-labelledby="knowledge-heading">
            <h4 id="knowledge-heading">Project knowledge</h4>
            <p className="help-text">Index bounded text and source files for this project. Searches recheck each result against its current file hash, so changed or unavailable files stay out of results until the next sync.</p>
            <div className="knowledge-actions">
              <Button className="primary-button" type="button" onClick={syncProjectKnowledge} disabled={knowledgeBusy || !workspaceRoot.trim()} aria-busy={knowledgeBusy}><FolderSync aria-hidden="true" />{knowledgeBusy ? 'Syncing library…' : 'Index or refresh folder'}</Button>
              <Button aria-label="Clear project knowledge index" variant="destructive" size="sm" type="button" onClick={clearProjectKnowledge} disabled={knowledgeBusy || knowledgeIndex.documentCount === 0}><Trash2 aria-hidden="true" />Clear index</Button>
            </div>
            <p className="help-text" aria-live="polite">{knowledgeIndex.documentCount} files indexed{knowledgeIndex.indexedAt ? ` · last synced ${shortDate(knowledgeIndex.indexedAt)}` : ''}{knowledgeIndex.rootPath ? ` · ${knowledgeIndex.rootPath}` : ''}</p>
            {client && activeProjectId && <KnowledgeRefreshControls key={activeProjectId} client={client} projectId={activeProjectId}
              hasRoot={knowledgeIndexProjectId === activeProjectId && !!knowledgeIndex.rootPath} />}
            {client && activeProjectId && <KnowledgeSearchControls key={`${activeProjectId}:${activeProjectScopeRef.current.generation}`}
              client={client} projectId={activeProjectId} query={knowledgeQuery} onQueryChange={changeKnowledgeQuery}
              mode={knowledgeSearchMode} onModeChange={changeKnowledgeSearchMode} onSearch={() => void searchProjectKnowledge()}
              busy={knowledgeBusy} hasDocuments={knowledgeIndexProjectId === activeProjectId && knowledgeIndex.documentCount > 0} />}
            {knowledgeNeedsSync && <p className="alert" role="status">{knowledgeStaleCount} changed or unavailable file result(s) were withheld. Refresh the index to update the library.</p>}
            {knowledgeIndexNotice && <p className="help-text" role="status">{knowledgeIndexNotice}</p>}
            <div className="knowledge-results" role="list" aria-label="Project knowledge results">
              {knowledgeResults.map(result => <article className="knowledge-result" role="listitem" key={`${result.path}:${result.sha256}`}>
                <strong>{result.path}</strong><p>{result.excerpt}</p><small>Modified {shortDate(result.modifiedAt)} · source context lines {result.startLine}–{result.endLine}</small>
                <Button variant="ghost" size="sm" type="button" data-knowledge-source-open={result.sourceId}
                  aria-label={`Open indexed source ${result.path}`} aria-expanded={knowledgeSource?.sourceId === result.sourceId}
                  aria-controls="knowledge-source-preview" aria-busy={knowledgeSourceBusy === result.sourceId}
                  disabled={knowledgeSourceBusy !== null && knowledgeSourceBusy !== result.sourceId}
                  onClick={event => void openKnowledgeSource(result, event.currentTarget)}>
                  {knowledgeSourceBusy === result.sourceId ? 'Opening source…' : 'Open source'}
                </Button>
              </article>)}
              <KnowledgeSearchFeedback state={knowledgeSearchState} count={knowledgeResults.length} />
            </div>
            {knowledgeSourceError && <div className="knowledge-source-error"><p className="alert" role="alert" tabIndex={-1}>{knowledgeSourceError}</p>
              {knowledgeSourceReturnFocus && <Button className="knowledge-source-dismiss" variant="ghost" size="sm" type="button" onClick={closeKnowledgeSource}>Close source notice</Button>}
            </div>}
            {knowledgeSourceBusy && <div className="knowledge-source-loading"><p role="status" aria-live="polite">Verifying the source against the current indexed file…</p>
              {knowledgeSourceReturnFocus && <Button variant="ghost" size="sm" type="button" onClick={closeKnowledgeSource}>Cancel source preview</Button>}
            </div>}
            {knowledgeSource && <>
              <p className="sr-only" role="status" aria-live="polite">Opened {knowledgeSource.path}, source context lines {knowledgeSource.startLine} through {knowledgeSource.endLine}.</p>
              <section id="knowledge-source-preview" className="knowledge-source-preview" role="region" aria-labelledby="knowledge-source-title" tabIndex={-1}>
              <div className="knowledge-source-heading">
                <div><h5 id="knowledge-source-title">Source preview · {knowledgeSource.path}</h5>
                  <p className="help-text">Source context lines {knowledgeSource.startLine}–{knowledgeSource.endLine} of {knowledgeSource.lineCount} · verified against the current indexed version.</p></div>
                <Button variant="ghost" size="sm" type="button" onClick={closeKnowledgeSource}>Close source</Button>
              </div>
              <pre tabIndex={0} aria-label={`Source lines ${knowledgeSource.startLine} to ${knowledgeSource.endLine}`}>
                {knowledgeSource.content.split('\n').map((line, index) => <span className="knowledge-source-line" key={knowledgeSource.startLine + index}>
                  <span aria-hidden="true" className="knowledge-source-line-number">{knowledgeSource.startLine + index}</span>{line || ' '}
                </span>)}
              </pre>
              </section>
            </>}
          </section>
          <section className="inline-form document-parser" aria-labelledby="document-parser-heading">
            <h4 id="document-parser-heading">Temporary document extraction</h4>
            <p className="help-text">Extract source-grounded chunks from a local document. The file is sent to ECHA for this request only; its content and extracted text are not added to project knowledge or saved.</p>
            <form className="document-upload-form" onSubmit={event => { event.preventDefault(); void parseSelectedDocument(); }}>
              <label htmlFor="document-file">Choose a supported file</label>
              <Input
                ref={documentFileInputRef}
                id="document-file"
                type="file"
                accept={supportedDocumentAccept}
                onChange={chooseDocument}
                disabled={!activeProjectId || documentBusy}
                aria-invalid={documentError ? true : undefined}
                aria-describedby={documentError ? 'document-file-help document-file-error' : 'document-file-help'}
              />
              <p className="help-text" id="document-file-help">Supports text and code, PDF, DOCX, XLSX, PPTX, PNG, and JPEG. OCR requires local Tesseract. Maximum size: {formatDocumentSize(MAX_DOCUMENT_UPLOAD_BYTES)}.</p>
              {!activeProjectId && <p className="help-text">Select a project before extracting a document.</p>}
              {documentFile && <p className="document-file-meta" role="status">Ready: <strong>{documentFile.name}</strong> · {formatDocumentSize(documentFile.size)}</p>}
              {documentError && <p className="alert document-error" id="document-file-error" role="alert">{documentError}</p>}
              <div className="document-actions">
                <Button className="primary-button" type="submit" disabled={!activeProjectId || !documentFile || documentBusy} aria-busy={documentBusy}>
                  <FileText aria-hidden="true" />{documentBusy ? 'Extracting…' : 'Extract chunks'}
                </Button>
                {documentBusy && <Button variant="outline" type="button" onClick={cancelDocumentParse}>Cancel</Button>}
                {(documentFile || currentParsedDocument || documentError) && <Button variant="ghost" type="button" onClick={clearDocumentPreview}>Clear</Button>}
              </div>
            </form>
            {documentBusy && <p className="document-status" role="status" aria-live="polite">Reading and extracting the selected file locally…</p>}
            {!documentBusy && !documentFile && !currentParsedDocument && !documentError && <p className="help-text document-empty" role="status">No file selected. Choose a supported file to preview its extracted chunks and source references.</p>}
            {!documentBusy && documentFile && !currentParsedDocument && !documentError && <p className="help-text document-empty" role="status">The file is ready. Select “Extract chunks” to parse it.</p>}
            {currentParsedDocument && <div className="document-output" role="region" aria-label="Document extraction result">
              <div className="document-output-heading">
                <div><strong>{currentParsedDocument.name}</strong><p className="help-text">{currentParsedDocument.format.toUpperCase()} · {formatDocumentSize(currentParsedDocument.byteLength)} · {currentParsedDocument.chunks.length} chunks</p></div>
                <span className="document-local-badge">Temporary</span>
              </div>
              {currentParsedDocument.chunks.length === 0
                ? <p className="help-text" role="status">No extractable text was found in this file.</p>
                : <>
                  <ol className="document-chunks" aria-label="Extracted document chunks">
                    {currentParsedDocument.chunks.slice(0, visibleDocumentChunkCount).map(chunk => <li className="document-chunk" key={chunk.index}>
                      <h5>Chunk {chunk.index + 1}</h5>
                      <pre className="document-chunk-text">{chunk.text}</pre>
                      <div className="document-reference-group" aria-label={`Source references for chunk ${chunk.index + 1}`}>
                        <span className="document-reference-label">Sources</span>
                        {chunk.references.length > 0
                          ? <ul className="document-references">{chunk.references.map((reference, index) => <li key={`${reference.kind}-${index}`}>{documentReferenceLabel(reference)}</li>)}</ul>
                          : <span className="help-text">No source references returned.</span>}
                      </div>
                    </li>)}
                  </ol>
                  <div className="document-chunk-navigation">
                    {visibleDocumentChunkCount < currentParsedDocument.chunks.length && <Button variant="outline" size="sm" type="button" onClick={() => setVisibleDocumentChunkCount(count => Math.min(count + 6, currentParsedDocument.chunks.length))}>Show next chunks ({Math.min(6, currentParsedDocument.chunks.length - visibleDocumentChunkCount)})</Button>}
                    {visibleDocumentChunkCount > 6 && <Button variant="ghost" size="sm" type="button" onClick={() => setVisibleDocumentChunkCount(6)}>Show first 6</Button>}
                    <span className="help-text">Showing {Math.min(visibleDocumentChunkCount, currentParsedDocument.chunks.length)} of {currentParsedDocument.chunks.length}</span>
                  </div>
                  <div className="document-chat-action">
                    <Button variant="outline" type="button" onClick={addDocumentToChat}><FileText aria-hidden="true" />Add extracted text to chat</Button>
                    <p className="help-text">This adds bounded, source-labeled text to your editable message. The original file is not stored. Extracted text becomes part of the conversation only after you send it.</p>
                  </div>
                </>}
            </div>}
          </section>
          {currentPatchProposalIds.length > 0 && <section className="inline-form" aria-label="Workspace patch review"><strong>Patch proposals need review</strong>{currentPatchProposalIds.map(id => <button key={id} className="text-button" type="button" onClick={() => loadPatchProposal(id)}>Review proposal {id.slice(0, 8)}</button>)}</section>}
          {currentPatchProposal && <section className="inline-form" aria-label="Patch proposal preview"><h4>Proposed file replacement</h4><p><strong>{currentPatchProposal.path}</strong></p><p className="help-text">Before: {currentPatchProposal.originalSha256}<br/>After: {currentPatchProposal.updatedSha256}</p><label htmlFor="patch-before">Current contents</label><pre id="patch-before" className="patch-preview">{currentPatchProposal.oldContent}</pre><label htmlFor="patch-after">Proposed contents</label><pre id="patch-after" className="patch-preview">{currentPatchProposal.newContent}</pre><p className="help-text">{patchReviewExpired ? 'This proposal or its approval has expired.' : 'Approval allows this exact path and content hash for five minutes.'}</p>{currentPatchProposal.state === 'pending' && !patchReviewExpired && <button className="primary-button" type="button" onClick={approvePatchProposal}>Approve exact replacement</button>}{appliedPatchId !== currentPatchProposal.id && <button className="text-button" type="button" disabled={Boolean(rejectingPatchId)} onClick={() => void rejectPatchProposal(currentPatchProposal.id)}>Reject proposal</button>}<button className="text-button" type="button" onClick={() => setPatchProposal(null)}>Close</button></section>}
          {currentApprovedPatchProposalId && <section className="inline-form" aria-label="Approved patch actions"><p className="help-text">Approved patch {currentApprovedPatchProposalId.slice(0, 8)} {currentApprovedPatchId && `· grant ${currentApprovedPatchId.slice(0, 8)}`}</p>{appliedPatchId === currentApprovedPatchProposalId ? <button className="text-button danger" type="button" onClick={rollbackApprovedPatch}>Rollback applied replacement</button> : <><button className="primary-button" type="button" onClick={() => void loadPatchProposal(currentApprovedPatchProposalId)}>Review approved proposal</button>{!patchReviewExpired && <button className="text-button" type="button" onClick={applyApprovedPatch}>Apply approved replacement</button>}<button className="text-button" type="button" disabled={Boolean(rejectingPatchId)} onClick={() => void rejectPatchProposal(currentApprovedPatchProposalId)}>Reject approved proposal</button></>}</section>}
          {taskSkillOptions.length > 0 && <label>Plugin skill{' '}
            <select id="task-plugin-skill" value={taskSkill?.key ?? ''} disabled={runningTask || temporaryConversationActive} onChange={event => setTaskSkillKey(event.target.value)}>
              <option value="">None</option>
              {taskSkillOptions.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
            </select>
          </label>}
          <button className="primary-button" type="button" onClick={() => void runNextTask()} disabled={runningTask || temporaryConversationActive || !currentConversationCanRun || !tasks.some(task => task.state === 'queued')}>{runningTask ? 'Running task…' : 'Run next queued task'}</button>
          {developerStateIsCurrent && <section className="inline-form" aria-label="Workspace terminal">
            <p className="help-text">Run a bounded read command in the server workspace.</p>
            <button className="text-button" type="button" onClick={() => runTerminal('git-status')}>Git status</button>
            <button className="text-button" type="button" onClick={() => runTerminal('git-diff-stat')}>Git diff summary</button>
            <button className="text-button" type="button" onClick={() => runTerminal('node-version')}>Node version</button>
            <button className="text-button" type="button" onClick={approveTerminalLog}>Approve Git log</button>
            <button className="text-button" type="button" onClick={() => runTerminal('git-log')} disabled={!currentTerminalApprovalId}>Run approved Git log</button>
            {currentTerminalOutput && <pre className="patch-preview" aria-live="polite">{currentTerminalOutput}</pre>}
          </section>}
          {developerStateIsCurrent && <section className="inline-form" aria-label="Git object inspection session">
            <strong>Git object inspection</strong>
            <p className="help-text">Sessions and bounded output are saved locally. After a server restart, interrupted commands remain visible and are never replayed.</p>
            {terminalHistory.length > 0 && <div className="terminal-history" aria-label="Saved terminal sessions">{terminalHistory.map(session => <button key={session.id} className={`terminal-history-item${terminalSession?.id === session.id ? ' selected' : ''}`} type="button" onClick={() => loadObjectSession(session.id)}><span>{session.command} · {session.state}</span><small>{shortDate(session.createdAt)} · {session.eventCount} events</small></button>)}</div>}
            <button className="text-button" type="button" onClick={startObjectSession} disabled={terminalSession?.state === 'running' || terminalSession?.state === 'starting'}>Start inspection</button>
            {terminalSession && <>
              <p className="help-text">Session {terminalSession.id.slice(0, 8)} · {terminalSession.state}{terminalSession.state === 'interrupted' ? ' · command was not replayed' : ''}{terminalSession.outputTruncated ? ' · output capped' : ''}</p>
              <label htmlFor="git-object-id">Object IDs</label>
              <textarea id="git-object-id" value={terminalObjectId} onChange={event => setTerminalObjectId(event.target.value)} placeholder="One 40 or 64 character hexadecimal ID per line" rows={3} maxLength={4096} aria-describedby="git-object-help" disabled={terminalSession.state !== 'running'} />
              <p id="git-object-help" className="help-text">Inspect up to 32 complete IDs at once. Separate IDs with spaces or new lines.</p>
              <button className="text-button" type="button" onClick={submitObjectId} disabled={terminalSession.state !== 'running'}>Inspect objects</button>
              <button className="text-button" type="button" onClick={refreshObjectSession}>Refresh output</button>
              <button className="text-button danger" type="button" onClick={stopObjectSession} disabled={terminalSession.state !== 'running'}>Stop session</button>
              <pre className="patch-preview" aria-live="polite">{terminalSession.events.filter(event => event.stream !== 'state').map(event => event.text).join('')}{terminalSession.state === 'exited' ? `\nExited: ${terminalSession.exitCode ?? terminalSession.signal ?? 'unknown'}` : ''}{terminalSession.state === 'interrupted' ? '\nInterrupted after restart. The command was not replayed.' : ''}{terminalSession.state === 'failed' ? '\nThe command could not be started.' : ''}</pre>
            </>}
          </section>}
          {showTaskForm && <form className="inline-form" onSubmit={addTask}><label htmlFor="task-objective">Task objective</label><textarea id="task-objective" rows={3} maxLength={10000} required value={taskObjective} onChange={event => setTaskObjective(event.target.value)} disabled={temporaryConversationActive} /><button className="primary-button" type="submit" disabled={temporaryConversationActive}>Create record</button></form>}
          <section className="inline-form" aria-label="MCP tools"><strong>MCP tools</strong><button className="text-button" type="button" onClick={discoverMcpTools}>Discover configured tools</button>{mcpTools.length > 0 && <><label htmlFor="mcp-args">JSON arguments</label><textarea id="mcp-args" rows={3} maxLength={10000} value={mcpArgs} onChange={event => setMcpArgs(event.target.value)} />{mcpTools.map(tool => <button className="text-button" type="button" key={tool.name} onClick={() => callMcpTool(tool.name)}>Call {tool.name}</button>)}</>}{mcpOutput && <pre className="patch-preview" aria-live="polite">{mcpOutput}</pre>}</section>
          <div className="task-list">{tasks.map(task => <article className="task-card" key={task.id} data-task-id={task.id}><div className="task-card-top"><span className={`task-state ${task.state}`}>{task.state}</span><time dateTime={task.updatedAt}>{shortDate(task.updatedAt)}</time></div><p>{task.objective}</p>{task.evidence && <p className="help-text">{task.evidence}</p>}{client && activeProjectId && <TaskPlanPanel client={client} projectId={activeProjectId} task={task} />}{client && activeProjectId && <AgentAssignmentsPanel client={client} projectId={activeProjectId} task={task}
            privacy={privacy} model={explicitModel?.id} providerId={explicitModel?.providerId} workspaceRoot={workspaceRoot.trim() || undefined}
            canRun={!(taskExecutionRequiresModel(conversationMode, privacy, 'native') && !selectedModel)} canRunLocal={canRunLocalToolModel} />}{client && activeProjectId && ['blocked', 'failed', 'recovering'].includes(task.state) && <TaskEffects client={client} projectId={activeProjectId} taskId={task.id} />}{task.state === 'verifying' && task.workspaceClaims?.length && <button className="text-button" type="button" onClick={() => { setSelectedWorkspaceTaskId(task.id); openWorkspace('tasks'); }}>Review workspace in Tasks</button>}{task.state === 'verifying' && !task.workspaceClaims?.length && <div className="inline-form"><label htmlFor={`verify-${task.id}`}>Independent verification evidence</label><textarea id={`verify-${task.id}`} rows={2} maxLength={10000} value={verificationText[task.id] ?? ''} onChange={event => setVerificationText(current => ({ ...current, [task.id]: event.target.value }))} placeholder="Describe the check and result"/><button className="primary-button" type="button" onClick={() => verifyTask(task)}>Verify task</button></div>}{!['cancelled','completed','failed','blocked'].includes(task.state) && <button className="text-button danger" onClick={() => cancelTask(task)}>Cancel task</button>}</article>)}
            {tasks.length === 0 && <p className="help-text">No task records in this project.</p>}
          </div>
        </section>
        <div className="inspector-foot">ECHA foundation · Live status from local API</div>
      </aside>

      <nav className="mobile-nav" aria-label="Mobile workspace navigation">
        <button type="button" className={mobilePanel === 'spaces' ? 'active' : ''} aria-current={mobilePanel === 'spaces' ? 'page' : undefined} onClick={() => setMobilePanel('spaces')} disabled={projectInstructionsSaving}><Plus aria-hidden="true" />More</button>
        <button type="button" className={primaryView === 'chat' ? 'active' : ''} aria-current={primaryView === 'chat' ? 'page' : undefined} onClick={() => openChatWorkspace('chat')} disabled={projectInstructionsSaving}><MessageSquare aria-hidden="true" />Chat</button>
        <button type="button" className={primaryView === 'activity' || mobilePanel === 'activity' ? 'active' : ''} aria-current={primaryView === 'activity' || mobilePanel === 'activity' ? 'page' : undefined} onClick={() => openWorkspace('activity')} disabled={projectInstructionsSaving}><Activity aria-hidden="true" />Activity</button>
        <button type="button" className={primaryView === 'home' ? 'active' : ''} aria-current={primaryView === 'home' ? 'page' : undefined} onClick={() => openWorkspace('home')} disabled={projectInstructionsSaving}><Home aria-hidden="true" />Home</button>
        <button type="button" className={primaryView === 'developer' ? 'active' : ''} aria-current={primaryView === 'developer' ? 'page' : undefined} onClick={() => openChatWorkspace('developer')} disabled={projectInstructionsSaving}><Code2 aria-hidden="true" />Developer</button>
        <button type="button" aria-haspopup="dialog" aria-label="Search workspace" disabled={projectInstructionsSaving} onClick={event => commandPaletteRef.current?.open(event.currentTarget)}><Search aria-hidden="true" />Search</button>
      </nav>
    </div>
  );
}
