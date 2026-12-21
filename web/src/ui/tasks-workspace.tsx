import { useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowRight, CalendarClock, CheckCircle2, CircleDashed, Clock3, Download, Pause, Play, Plus, X } from 'lucide-react';
import { MAX_BROWSER_TASK_DOWNLOAD_BYTES, MAX_BROWSER_TASK_UPLOAD_BYTES, type BrowserAction, type BrowserDownloadMediaType,
  type BrowserFormAction, type BrowserLinkAction,
  type BrowserUploadMediaType, type BrowserUploadRequest, type PersonalAgentSchedule, type Task, type TaskState, type WorkspaceReviewAcknowledgment, type createApi } from '../api';
import { WorkspaceReviewCheck } from './workspace-review-check';
import { WorkspaceVerificationReceiptPanel } from './workspace-verification-receipt';
import { Button } from './button';
import { TaskIsolatedTestConsent } from './task-isolated-test-consent';
import { Input } from './input';
import { TaskFilters, type TaskFilter, type TaskSort } from './task-filters';
import { taskListFocusTarget } from './task-list-navigation';
import { clearSubmittedTaskReview, taskReviewDraftKey, updateTaskReviewDraft, type TaskReviewDrafts } from './task-review-drafts';
import type { ReviewRecoveryStatus } from '../use-task-review-recovery';

export type ScheduledAgentWork = {
  agentId: string;
  agentName: string;
  schedule: PersonalAgentSchedule;
};

export type TasksWorkspaceProps = {
  tasks: readonly Task[];
  selectedTaskId?: string | null;
  focusTaskRequest?: { taskId: string; sequence: number } | null;
  reviewDrafts?: TaskReviewDrafts;
  onReviewDraftChange?: (key: string, text: string) => void;
  onReviewDraftSubmitted?: (key: string, text: string) => void;
  reviewRecoveryStatus?: ReviewRecoveryStatus;
  onEnableReviewRecovery?: () => void;
  onDisableReviewRecovery?: () => void;
  onSelectedTaskChange?: (taskId: string) => void;
  isLoading?: boolean;
  error?: string | null;
  taskDetail?: ReactNode;
  runningTask?: boolean;
  disabled?: boolean;
  hasProject?: boolean;
  scheduledAgentWork?: readonly ScheduledAgentWork[];
  browserDownload?: { taskId: string; fileName: string; byteLength: number; blob: Blob } | null;
  onSaveBrowserDownload?: () => void;
  onDismissBrowserDownload?: () => void;
  scheduledAgentWorkLoading?: boolean;
  scheduledAgentWorkError?: string | null;
  onCreateTask: (objective: string) => Promise<boolean>;
  onCancelTask: (taskId: string) => void;
  onPauseTask?: (taskId: string) => Promise<boolean>;
  onResumeTask?: (taskId: string) => Promise<boolean>;
  onVerifyTask: (taskId: string, evidence: string, decision?: 'accept' | 'reject', review?: WorkspaceReviewAcknowledgment) => Promise<boolean>;
  reviewClient?: ReturnType<typeof createApi> | null;
  onOpenDeveloper?: (taskId: string) => void;
  onRunNext?: (taskId?: string) => void;
  projectRepositoryName?: string | null;
  onRunWithProjectRepository?: (taskId: string) => void | Promise<void | boolean>;
  onOpenWorkspaceSettings?: () => void;
  securityWorkspaceRoot?: string;
  onSecurityReview?: (taskId: string) => void | boolean | Promise<void | boolean>;
  onIsolatedTests?: (taskId: string) => void | boolean | Promise<void | boolean>;
  onRunTask?: (taskId: string, browserUrl: string, action?: BrowserAction, browserScreenshotConsent?: boolean,
    browserUpload?: BrowserUploadRequest) => void | boolean | Promise<void | boolean>;
  onManageSchedules?: (agentId?: string) => void;
  onRetryScheduledAgentWork?: () => void;
  onRetry?: () => void;
};

const terminalStates = new Set<TaskState>(['completed', 'failed', 'blocked', 'cancelled']);
const activeStates = new Set<TaskState>(['queued', 'running', 'waiting', 'recovering']);

/** Keep the displayed list and the selected task independent when filters change. */
export function filterWorkspaceTasks(tasks: readonly Task[], filter: TaskFilter, search: string, sort: TaskSort = 'updated-desc'): Task[] {
  const query = search.trim().toLocaleLowerCase();
  const byUpdated = (a: Task, b: Task) => a.updatedAt.localeCompare(b.updatedAt);
  return tasks.filter(task => {
    if (filter === 'active') return activeStates.has(task.state);
    if (filter === 'paused') return task.state === 'paused';
    if (filter === 'review') return task.state === 'verifying' || task.state === 'blocked';
    if (filter === 'finished') return terminalStates.has(task.state);
    return true;
  }).filter(task => task.objective.toLocaleLowerCase().includes(query) || task.id.toLocaleLowerCase().includes(query))
    .sort((a, b) => (sort === 'title' ? a.objective.localeCompare(b.objective, undefined, { sensitivity: 'base' })
      : sort === 'updated-asc' ? byUpdated(a, b) : byUpdated(b, a)) || a.id.localeCompare(b.id));
}
const browserUploadTypes: Readonly<Record<string, BrowserUploadMediaType>> = {
  txt: 'text/plain', csv: 'text/csv', json: 'application/json', pdf: 'application/pdf'
};

export type BrowserTaskUploadValidation =
  | { valid: true; mediaType: BrowserUploadMediaType }
  | { valid: false; message: string };

export function validateBrowserTaskUpload(fileName: string, byteLength: number): BrowserTaskUploadValidation {
  const extension = fileName.toLowerCase().split('.').at(-1) ?? '';
  const mediaType = browserUploadTypes[extension];
  if (!mediaType) return { valid: false, message: 'Choose a .txt, .csv, .json, or .pdf file.' };
  if (!Number.isSafeInteger(byteLength) || byteLength < 1) {
    return { valid: false, message: 'Choose a non-empty file.' };
  }
  if (byteLength > MAX_BROWSER_TASK_UPLOAD_BYTES) {
    return { valid: false, message: 'This file is larger than 512 KiB. Choose a smaller file.' };
  }
  const safeName = /^[\p{L}\p{N}][\p{L}\p{N} _().-]{0,119}\.(?:txt|csv|json|pdf)$/iu;
  const windowsReservedName = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/iu;
  if (!safeName.test(fileName) || fileName.length > 128 || new TextEncoder().encode(fileName).byteLength > 200 ||
      windowsReservedName.test(fileName)) {
    return { valid: false, message: 'This file name cannot be used for a local browser upload.' };
  }
  return { valid: true, mediaType };
}

export type BrowserTaskDownloadValidation = { valid: true; mediaType: BrowserDownloadMediaType } |
  { valid: false; message: string };

export function validateBrowserTaskDownload(fileName: string, mediaType: string, maxBytes: number): BrowserTaskDownloadValidation {
  const extension = fileName.toLowerCase().split('.').at(-1) ?? '';
  const expected: Readonly<Record<string, BrowserDownloadMediaType>> = {
    txt: 'text/plain', csv: 'text/csv', json: 'application/json', pdf: 'application/pdf'
  };
  if (expected[extension] !== mediaType) return { valid: false, message: 'Choose a supported .txt, .csv, .json, or .pdf file name and matching type.' };
  if (!/^[A-Za-z0-9][A-Za-z0-9 _().-]{0,119}\.(?:txt|csv|json|pdf)$/iu.test(fileName) ||
      /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/iu.test(fileName) || fileName.length > 128) {
    return { valid: false, message: 'This file name cannot be used for a local browser download.' };
  }
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_BROWSER_TASK_DOWNLOAD_BYTES) {
    return { valid: false, message: 'Choose a maximum between 1 byte and 512 KiB.' };
  }
  return { valid: true, mediaType: expected[extension]! };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 32_768;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
  }
  return btoa(binary);
}

function uploadFileSizeLabel(byteLength: number): string {
  if (byteLength < 1024) return `${byteLength} bytes`;
  return `${(byteLength / 1024).toFixed(byteLength < 10 * 1024 ? 1 : 0)} KiB`;
}

const stateLabels: Record<TaskState, string> = {
  queued: 'Queued', paused: 'Paused', running: 'Working', waiting: 'Waiting', verifying: 'Needs review',
  completed: 'Completed', failed: 'Failed', blocked: 'Blocked', cancelled: 'Cancelled', recovering: 'Recovering'
};

function dateLabel(value: string): string {
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(time) : 'Time unavailable';
}

function isLocalBrowserUrl(value: string): boolean {
  if (!value || value.length > 2048 || /[\u0000-\u001f\u007f]/u.test(value)) return false;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
      !url.username && !url.password;
  } catch { return false; }
}

function isSameOriginLocalBrowserDestination(value: string, pageValue: string): boolean {
  if (!isLocalBrowserUrl(value) || !isLocalBrowserUrl(pageValue)) return false;
  try {
    const destination = new URL(value);
    const page = new URL(pageValue);
    return destination.origin === page.origin && !destination.hash;
  } catch { return false; }
}

function scheduledDateLabel(schedule: PersonalAgentSchedule): string {
  const date = new Date(schedule.dueAt);
  if (!Number.isFinite(date.getTime())) return `${schedule.localDateTime} (${schedule.timeZone})`;
  try {
    return `${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: schedule.timeZone }).format(date)} (${schedule.timeZone})`;
  } catch {
    return `${schedule.localDateTime} (${schedule.timeZone})`;
  }
}

function scheduleCadence(schedule: PersonalAgentSchedule): string {
  if (!schedule.recurrence) return 'One-time task';
  if (schedule.recurrence.frequency === 'daily') return 'Every day';
  const weekday = (value: number) => new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' })
    .format(new Date(Date.UTC(2024, 0, value - 1)));
  return `Every ${schedule.recurrence.weekdays.map(weekday).join(', ')}`;
}

function ScheduledAgentWorkSection({ items, hasProject, isLoading, error, onManageSchedules, onRetry }: {
  items: readonly ScheduledAgentWork[];
  hasProject: boolean;
  isLoading: boolean;
  error: string | null;
  onManageSchedules?: (agentId?: string) => void;
  onRetry?: () => void;
}) {
  const scheduledItems = items.filter(item => item.schedule.state === 'scheduled');
  return <section className="tasks-scheduled" aria-labelledby="tasks-scheduled-title" aria-busy={isLoading}>
    <div className="tasks-scheduled-heading">
      <div><p className="tasks-eyebrow">PERSONAL AGENT</p><h2 id="tasks-scheduled-title">Scheduled work</h2>
        <p>Upcoming tasks saved to this project’s personal agents.</p></div>
      {hasProject && onManageSchedules && <Button variant="outline" size="sm" onClick={() => onManageSchedules()}>Manage personal agents</Button>}
    </div>
    {!hasProject && <p className="tasks-scheduled-empty" role="status">Choose a project to view its scheduled work.</p>}
    {hasProject && error && <div className="tasks-error" role="alert"><span>Scheduled work could not be loaded: {error}</span>
      {onRetry && <Button variant="outline" size="sm" onClick={onRetry}>Try again</Button>}
    </div>}
    {hasProject && isLoading && <p className="tasks-scheduled-empty" role="status">Loading scheduled work…</p>}
    {hasProject && !isLoading && !error && scheduledItems.length === 0 && <p className="tasks-scheduled-empty">No upcoming scheduled work for this project.</p>}
    {hasProject && scheduledItems.length > 0 && <ul className="tasks-scheduled-list">
      {scheduledItems.map(({ agentId, agentName, schedule }) => <li key={schedule.id} data-schedule-id={schedule.id} data-agent-id={agentId}>
        <article className="tasks-scheduled-item">
          <span className="tasks-scheduled-icon" aria-hidden="true"><CalendarClock /></span>
          <div className="tasks-scheduled-copy">
            <div className="tasks-scheduled-meta"><span className="tasks-badge state-queued">Scheduled</span><span>{scheduleCadence(schedule)}</span></div>
            <h3>{schedule.objective}</h3>
            <p><span>Personal agent:</span> {agentName} · <span>Next run:</span> {scheduledDateLabel(schedule)}</p>
            <p className="tasks-scheduled-permission">{schedule.backgroundAllowed ? 'Background permission is enabled for this schedule.' : 'Unattended background work is not allowed for this schedule.'}</p>
          </div>
          {onManageSchedules && <Button type="button" variant="outline" size="sm" onClick={() => onManageSchedules(agentId)} aria-label={`Manage schedules for ${agentName}`}>
            Manage schedule
          </Button>}
        </article>
      </li>)}
    </ul>}
  </section>;
}

export function TasksWorkspace({ tasks, isLoading = false, error = null, taskDetail, runningTask = false, focusTaskRequest = null,
  reviewDrafts: controlledReviewDrafts, onReviewDraftChange, onReviewDraftSubmitted, reviewRecoveryStatus,
  onEnableReviewRecovery, onDisableReviewRecovery,
  selectedTaskId: controlledSelectedTaskId, onSelectedTaskChange, disabled = false, hasProject = true, scheduledAgentWork = [],
  scheduledAgentWorkLoading = false, scheduledAgentWorkError = null, browserDownload = null, onSaveBrowserDownload, onDismissBrowserDownload, onCreateTask, onCancelTask, onVerifyTask, reviewClient, onOpenDeveloper,
  onPauseTask, onResumeTask, onRunNext, onRunTask, projectRepositoryName, onRunWithProjectRepository, onOpenWorkspaceSettings, securityWorkspaceRoot, onSecurityReview, onIsolatedTests, onManageSchedules, onRetryScheduledAgentWork, onRetry }: TasksWorkspaceProps) {
  const [objective, setObjective] = useState('');
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<TaskFilter>('all');
  const [sort, setSort] = useState<TaskSort>('updated-desc');
  const [internalSelectedTaskId, setInternalSelectedTaskId] = useState<string | null>(null);
  const taskHeading = useRef<HTMLHeadingElement>(null);
  const taskListButtons = useRef(new Map<string, HTMLButtonElement>());
  const handledFocusRequest = useRef<number | null>(null);
  const cancelTrigger = useRef<HTMLButtonElement>(null);
  const cancelConfirmation = useRef<HTMLHeadingElement>(null);
  const [cancelTargetId, setCancelTargetId] = useState<string | null>(null);
  const [localReviewDrafts, setReviewDrafts] = useState<TaskReviewDrafts>({});
  const reviewDrafts = controlledReviewDrafts ?? localReviewDrafts;
  const [reviewErrors, setReviewErrors] = useState<Record<string, string>>({});
  const [verifyingKeys, setVerifyingKeys] = useState<ReadonlySet<string>>(new Set());
  const reviewRequests = useRef(new Set<string>());
  const reviewInput = useRef<HTMLTextAreaElement>(null);
  const [transitioningTaskId, setTransitioningTaskId] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const [browserUrl, setBrowserUrl] = useState('');
  const [securityConsent, setSecurityConsent] = useState(false);
  const [browserScreenshotConsent, setBrowserScreenshotConsent] = useState(false);
  const [browserFormId, setBrowserFormId] = useState('');
  const [browserFieldName, setBrowserFieldName] = useState('');
  const [browserFieldValue, setBrowserFieldValue] = useState('');
  const [browserSubmitButtonId, setBrowserSubmitButtonId] = useState('');
  const [browserDestinationUrl, setBrowserDestinationUrl] = useState('');
  const [browserLinkId, setBrowserLinkId] = useState('');
  const [browserLinkDestinationUrl, setBrowserLinkDestinationUrl] = useState('');
  const [browserDownloadAnchorId, setBrowserDownloadAnchorId] = useState('');
  const [browserDownloadDestinationUrl, setBrowserDownloadDestinationUrl] = useState('');
  const [browserDownloadFileName, setBrowserDownloadFileName] = useState('report.pdf');
  const [browserDownloadMediaType, setBrowserDownloadMediaType] = useState<BrowserDownloadMediaType>('application/pdf');
  const [browserDownloadMaxBytes, setBrowserDownloadMaxBytes] = useState(String(128 * 1024));
  const [browserDownloadConfirmed, setBrowserDownloadConfirmed] = useState(false);
  const [browserDownloadProcessing, setBrowserDownloadProcessing] = useState(false);
  const [browserDownloadError, setBrowserDownloadError] = useState('');
  const [browserDownloadNotice, setBrowserDownloadNotice] = useState('');
  const browserDownloadRunLock = useRef(false);
  const [browserUploadFormId, setBrowserUploadFormId] = useState('');
  const [browserUploadInputId, setBrowserUploadInputId] = useState('');
  const [browserUploadFieldName, setBrowserUploadFieldName] = useState('');
  const [browserUploadSubmitButtonId, setBrowserUploadSubmitButtonId] = useState('');
  const [browserUploadDestinationUrl, setBrowserUploadDestinationUrl] = useState('');
  const [browserUploadFile, setBrowserUploadFile] = useState<File | null>(null);
  const [browserUploadConfirmed, setBrowserUploadConfirmed] = useState(false);
  const [browserUploadProcessing, setBrowserUploadProcessing] = useState(false);
  const [browserUploadError, setBrowserUploadError] = useState('');
  const [browserUploadNotice, setBrowserUploadNotice] = useState('');
  const browserUploadFileInput = useRef<HTMLInputElement>(null);
  const browserUploadRunLock = useRef(false);

  const visibleTasks = useMemo(() => filterWorkspaceTasks(tasks, filter, search, sort), [tasks, filter, search, sort]);
  const selectedTaskId = controlledSelectedTaskId ?? internalSelectedTaskId;
  // Reordering the list should not change the inspected task before an explicit selection.
  const defaultTask = useMemo(() => filterWorkspaceTasks(tasks, filter, search)[0] ?? null, [tasks, filter, search]);
  const selectedTask = tasks.find(task => task.id === selectedTaskId) ?? defaultTask;
  useLayoutEffect(() => {
    if (!focusTaskRequest || handledFocusRequest.current === focusTaskRequest.sequence || selectedTask?.id !== focusTaskRequest.taskId) return;
    handledFocusRequest.current = focusTaskRequest.sequence;
    taskHeading.current?.focus({ preventScroll: true });
    if (window.matchMedia('(max-width: 780px)').matches) taskHeading.current?.scrollIntoView({ block: 'start' });
  }, [focusTaskRequest, selectedTask?.id]);
  const reviewKey = selectedTask ? taskReviewDraftKey(selectedTask.projectId, selectedTask.id) : null;
  const verification = reviewKey ? reviewDrafts[reviewKey] ?? '' : '';
  const verifying = reviewKey !== null && verifyingKeys.has(reviewKey);
  const reviewError = reviewKey ? reviewErrors[reviewKey] : '';
  const selectedOutsideFilters = Boolean(selectedTask && !visibleTasks.some(task => task.id === selectedTask.id));
  const browserUploadValidation = browserUploadFile ? validateBrowserTaskUpload(browserUploadFile.name, browserUploadFile.size) : undefined;
  const browserUploadIdsValid = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(browserUploadFormId) &&
    /^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(browserUploadInputId) &&
    /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/u.test(browserUploadFieldName) &&
    /^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(browserUploadSubmitButtonId);
  const browserUploadDestinationValid = isSameOriginLocalBrowserDestination(browserUploadDestinationUrl, browserUrl);
  const browserDownloadByteLimit = Number(browserDownloadMaxBytes);
  const browserDownloadValidation = validateBrowserTaskDownload(browserDownloadFileName, browserDownloadMediaType, browserDownloadByteLimit);
  const browserDownloadDestinationValid = isSameOriginLocalBrowserDestination(browserDownloadDestinationUrl, browserUrl);
  const browserDownloadAnchorValid = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(browserDownloadAnchorId);

  useLayoutEffect(() => {
    setCancelTargetId(null);
    setSecurityConsent(false);
    setBrowserUrl(''); setBrowserFormId(''); setBrowserFieldName(''); setBrowserFieldValue(''); setBrowserSubmitButtonId('');
    setBrowserDestinationUrl(''); setBrowserLinkId(''); setBrowserLinkDestinationUrl(''); setBrowserScreenshotConsent(false);
    setBrowserUploadFormId(''); setBrowserUploadInputId(''); setBrowserUploadFieldName(''); setBrowserUploadSubmitButtonId('');
    setBrowserUploadDestinationUrl(''); setBrowserUploadFile(null); setBrowserUploadConfirmed(false);
    setBrowserUploadProcessing(false); setBrowserUploadError(''); setBrowserUploadNotice('');
    setBrowserDownloadAnchorId(''); setBrowserDownloadDestinationUrl(''); setBrowserDownloadFileName('report.pdf');
    setBrowserDownloadMediaType('application/pdf'); setBrowserDownloadMaxBytes(String(128 * 1024)); setBrowserDownloadConfirmed(false);
    setBrowserDownloadProcessing(false); setBrowserDownloadError(''); setBrowserDownloadNotice('');
    if (browserUploadFileInput.current) browserUploadFileInput.current.value = '';
  }, [selectedTask?.id, securityWorkspaceRoot]);

  useLayoutEffect(() => {
    if (cancelTargetId) cancelConfirmation.current?.focus();
  }, [cancelTargetId]);

  function dismissCancelConfirmation() {
    setCancelTargetId(null);
    requestAnimationFrame(() => cancelTrigger.current?.focus());
  }

  useLayoutEffect(() => {
    if (selectedTask?.state !== 'queued' && browserUploadFile) {
      setBrowserUploadFile(null);
      setBrowserUploadConfirmed(false);
      setBrowserUploadError('');
      setBrowserUploadNotice('');
      if (browserUploadFileInput.current) browserUploadFileInput.current.value = '';
    }
  }, [selectedTask?.id, selectedTask?.state, browserUploadFile]);

  function selectTask(taskId: string) {
    setInternalSelectedTaskId(taskId);
    onSelectedTaskChange?.(taskId);
    requestAnimationFrame(() => {
      taskHeading.current?.focus({ preventScroll: true });
      if (window.matchMedia('(max-width: 780px)').matches) taskHeading.current?.scrollIntoView({ block: 'start' });
    });
  }

  function runBrowserTask(action?: BrowserAction) {
    if (!selectedTask || !onRunTask) return;
    const screenshotConsent = browserScreenshotConsent && action === undefined;
    setBrowserScreenshotConsent(false);
    if (browserUploadFile) clearBrowserUploadSelection();
    onRunTask(selectedTask.id, browserUrl, action, screenshotConsent);
  }

  async function runBrowserDownload() {
    if (!selectedTask || !onRunTask || browserDownloadRunLock.current) return;
    const validation = validateBrowserTaskDownload(browserDownloadFileName, browserDownloadMediaType, Number(browserDownloadMaxBytes));
    if (!browserDownloadAnchorValid || !browserDownloadDestinationValid || !validation.valid || !browserDownloadConfirmed ||
        !isLocalBrowserUrl(browserUrl)) {
      setBrowserDownloadError(validation.valid ? 'Review the local page, exact link, file name, byte limit, and one-time consent.' : validation.message);
      return;
    }
    browserDownloadRunLock.current = true;
    setBrowserDownloadProcessing(true);
    setBrowserDownloadError('');
    setBrowserDownloadNotice('');
    setBrowserScreenshotConsent(false);
    try {
      const action: BrowserAction = { kind: 'download-link', anchorId: browserDownloadAnchorId,
        destinationUrl: browserDownloadDestinationUrl, fileName: browserDownloadFileName,
        mediaType: validation.mediaType, maxBytes: Number(browserDownloadMaxBytes) };
      setBrowserDownloadConfirmed(false);
      const outcome = await Promise.resolve(onRunTask(selectedTask.id, browserUrl, action, false));
      if (outcome === false) setBrowserDownloadError('ECHA could not complete this one-time download. Review the task status before trying again.');
      else setBrowserDownloadNotice('The reviewed download has finished. Use the save button above to keep the file.');
    } catch {
      setBrowserDownloadError('ECHA could not prepare or complete this download. Review the task status and the exact local link before trying again.');
    } finally {
      browserDownloadRunLock.current = false;
      setBrowserDownloadProcessing(false);
    }
  }

  function clearBrowserUploadSelection() {
    setBrowserUploadFile(null);
    setBrowserUploadConfirmed(false);
    setBrowserUploadError('');
    setBrowserUploadNotice('');
    if (browserUploadFileInput.current) browserUploadFileInput.current.value = '';
  }

  async function runBrowserUpload() {
    const file = browserUploadFile;
    if (!selectedTask || !onRunTask || !file || browserUploadRunLock.current || browserUploadProcessing || runningTask || disabled) return;
    const validation = validateBrowserTaskUpload(file.name, file.size);
    const idsValid = browserUploadIdsValid;
    if (!validation.valid || !idsValid || !isLocalBrowserUrl(browserUrl) ||
        !browserUploadDestinationValid || !browserUploadConfirmed) {
      setBrowserUploadError(validation.valid ? 'Review the form IDs, same-origin destination, and one-time confirmation.' : validation.message);
      return;
    }

    browserUploadRunLock.current = true;
    setBrowserUploadProcessing(true);
    setBrowserUploadError('');
    setBrowserUploadNotice('');
    let bytes: Uint8Array | undefined;
    let request: BrowserUploadRequest | undefined;
    try {
      const buffer = await file.arrayBuffer();
      bytes = new Uint8Array(buffer);
      if (bytes.byteLength !== file.size || !validateBrowserTaskUpload(file.name, bytes.byteLength).valid) {
        throw new Error('Selected file changed before it could be read. Choose the file again.');
      }
      request = {
        formId: browserUploadFormId,
        inputId: browserUploadInputId,
        fieldName: browserUploadFieldName,
        submitButtonId: browserUploadSubmitButtonId,
        destinationUrl: browserUploadDestinationUrl,
        fileName: file.name,
        mediaType: validation.mediaType,
        contentBase64: bytesToBase64(bytes)
      };
      bytes.fill(0);
      bytes = undefined;
      clearBrowserUploadSelection();
      setBrowserScreenshotConsent(false);
      const outcome = await Promise.resolve(onRunTask(selectedTask.id, browserUrl, undefined, false, request));
      if (outcome === false) {
        setBrowserUploadError('ECHA could not start this one-time upload. Review the task status and try again.');
      } else {
        setBrowserUploadNotice('Upload request started. Follow the task activity for its result.');
      }
    } catch {
      setBrowserUploadError('ECHA could not prepare or start this upload. Choose the file again and retry after reviewing the local destination.');
    } finally {
      bytes?.fill(0);
      request = undefined;
      browserUploadRunLock.current = false;
      setBrowserUploadProcessing(false);
    }
  }

  async function submitTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = objective.trim();
    if (!trimmed || disabled || creating) return;
    setCreating(true);
    try {
      if (await onCreateTask(trimmed)) { setObjective(''); setActionError(''); }
      else setActionError('ECHA could not add this task. Review the project status and try again.');
    } catch {
      setActionError('ECHA could not add this task. Review the project status and try again.');
    } finally { setCreating(false); }
  }

  async function saveVerification(decision?: 'accept' | 'reject', review?: WorkspaceReviewAcknowledgment) {
    if (!selectedTask || !reviewKey || !(selectedTask.state === 'verifying' || (selectedTask.state === 'blocked' && selectedTask.evidence?.startsWith('Independent verification failed:'))) || !verification.trim() || reviewRequests.current.has(reviewKey) || disabled) return;
    const key = reviewKey;
    const submitted = verification;
    const fail = (message: string) => setReviewErrors(current => ({ ...current, [key]: message }));
    const personalAgentReport = selectedTask.reviewMode === 'personal-agent-report';
    if (personalAgentReport && !decision) {
      fail('Choose whether to approve this report or request more work.');
      return;
    }
    if (!personalAgentReport && decision) return;
    if (personalAgentReport && verification.trim().length < 20) {
      fail('Add at least 20 characters describing your review before recording a decision.');
      return;
    }
    reviewRequests.current.add(key);
    setVerifyingKeys(new Set(reviewRequests.current));
    setReviewErrors(current => { const next = { ...current }; delete next[key]; return next; });
    try {
      if (await onVerifyTask(selectedTask.id, submitted.trim(), decision, review)) {
        if (onReviewDraftSubmitted) onReviewDraftSubmitted(key, submitted);
        else setReviewDrafts(current => clearSubmittedTaskReview(current, key, submitted));
      } else fail('ECHA could not save the verification. Review the task status and try again.');
    } catch {
      fail('ECHA could not save the verification. Review the task status and try again.');
    } finally {
      reviewRequests.current.delete(key);
      setVerifyingKeys(new Set(reviewRequests.current));
    }
  }

  function changeReviewDraft(text: string) {
    if (!reviewKey) return;
    if (onReviewDraftChange) onReviewDraftChange(reviewKey, text);
    else setReviewDrafts(current => updateTaskReviewDraft(current, reviewKey, text));
    setReviewErrors(current => { const next = { ...current }; delete next[reviewKey]; return next; });
  }

  function discardReviewDraft() {
    changeReviewDraft('');
    reviewInput.current?.focus();
  }

  function submitVerification(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (reviewClient && selectedTask?.workspaceClaims?.length) return;
    void saveVerification();
  }

  async function changeQueueState(task: Task, state: 'paused' | 'queued') {
    const transition = state === 'paused' ? onPauseTask : onResumeTask;
    if (!transition || disabled || transitioningTaskId !== null) return;
    setTransitioningTaskId(task.id);
    setActionError('');
    try {
      if (!await transition(task.id)) setActionError(`ECHA could not ${state === 'paused' ? 'pause' : 'resume'} this task. Refresh the task list and try again.`);
    } catch {
      setActionError(`ECHA could not ${state === 'paused' ? 'pause' : 'resume'} this task. Refresh the task list and try again.`);
    } finally {
      setTransitioningTaskId(null);
    }
  }

  return <section className="tasks-workspace" aria-labelledby="tasks-workspace-title">
    <header className="tasks-workspace-header">
      <div><p className="tasks-eyebrow">YOUR WORKSPACE</p><h1 id="tasks-workspace-title">Tasks</h1>
        <p>Keep work moving, review what needs attention, and inspect each task’s recorded result.</p></div>
      <div className="tasks-header-actions">
        {onRunNext && <Button variant="outline" onClick={() => onRunNext()} disabled={disabled || runningTask || !tasks.some(task => task.state === 'queued')}>
          <ArrowRight aria-hidden="true" />{runningTask ? 'Running a task…' : 'Run next task'}
        </Button>}
        <span className="tasks-total"><strong>{tasks.length}</strong> {tasks.length === 1 ? 'task' : 'tasks'}</span>
      </div>
    </header>

    {reviewRecoveryStatus && <section className="tasks-review-recovery" aria-labelledby="task-review-recovery-title">
      <div><h2 id="task-review-recovery-title">Review draft recovery</h2>
        <p>Keep encrypted review notes for your projects in this browser tab to recover them after a reload and sign-in. Disconnecting clears them.</p></div>
      <div className="tasks-review-recovery-actions">
        {reviewRecoveryStatus === 'off' && <Button type="button" variant="outline" onClick={onEnableReviewRecovery}>Enable recovery</Button>}
        {(reviewRecoveryStatus === 'on' || reviewRecoveryStatus === 'save-error') && <Button type="button" variant="outline" onClick={onDisableReviewRecovery}>Turn off and clear saved drafts</Button>}
        {reviewRecoveryStatus === 'save-error' && <Button type="button" variant="outline" onClick={onEnableReviewRecovery}>Retry saving</Button>}
        {reviewRecoveryStatus === 'unreadable' && <Button type="button" variant="outline" onClick={onDisableReviewRecovery}>Clear unreadable saved drafts</Button>}
      </div>
      <p role={reviewRecoveryStatus === 'save-error' || reviewRecoveryStatus === 'unreadable' ? 'alert' : 'status'}>
        {reviewRecoveryStatus === 'on' ? 'Recovery is enabled for this tab.' : reviewRecoveryStatus === 'off' ? 'Recovery is off. Notes stay in memory while ECHA is open.' :
          reviewRecoveryStatus === 'loading' ? 'Checking saved recovery data…' : reviewRecoveryStatus === 'unreadable' ? 'Saved drafts could not be opened with this sign-in. Clear them to start fresh.' :
          reviewRecoveryStatus === 'save-error' ? 'The latest draft could not be saved for recovery. Keep this tab open and retry.' : 'Recovery is unavailable in this browser session.'}
      </p>
    </section>}

    {browserDownload && <section className="tasks-browser-download-ready" aria-labelledby="browser-download-ready-title">
      <div><p className="tasks-eyebrow">LOCAL FILE HANDOFF</p><h2 id="browser-download-ready-title">Your file is ready</h2>
        <p><strong>{browserDownload.fileName}</strong> · {uploadFileSizeLabel(browserDownload.byteLength)} · contents were not sent to the model or saved to task history.</p></div>
      <div className="tasks-review-actions">
        {onSaveBrowserDownload && <Button type="button" onClick={onSaveBrowserDownload}><Download aria-hidden="true" />Save to this device</Button>}
        {onDismissBrowserDownload && <Button type="button" variant="outline" onClick={onDismissBrowserDownload}>Dismiss</Button>}
      </div>
    </section>}

    <form className="tasks-create-card" onSubmit={event => void submitTask(event)}>
      <div className="tasks-create-icon" aria-hidden="true"><Plus /></div>
      <div className="tasks-create-fields"><label htmlFor="new-task-objective">What should ECHA take care of?</label>
        <textarea id="new-task-objective" value={objective} onChange={event => setObjective(event.target.value)}
          maxLength={10000} rows={2} placeholder="Describe an outcome or piece of work…" disabled={disabled || creating} />
        <small>Tasks are saved to the selected project and can be reviewed at any time.</small>
      </div>
      <Button type="submit" disabled={disabled || creating || !objective.trim()} aria-busy={creating}>{creating ? 'Adding…' : 'Add task'}</Button>
    </form>

    <TaskFilters search={search} filter={filter} sort={sort} onSearch={setSearch} onFilter={setFilter} onSort={setSort}
      onClear={() => { setSearch(''); setFilter('all'); setSort('updated-desc'); }} />
    {!isLoading && <p className="tasks-filter-summary" role="status">Showing {visibleTasks.length} of {tasks.length} tasks.</p>}

    {actionError && <p className="tasks-error" role="alert">{actionError}</p>}
    {error && <div className="tasks-error" role="alert"><span>{error}</span>{onRetry && <Button variant="outline" size="sm" onClick={onRetry}>Try again</Button>}</div>}
    <ScheduledAgentWorkSection items={scheduledAgentWork} hasProject={hasProject} isLoading={scheduledAgentWorkLoading}
      error={scheduledAgentWorkError} onManageSchedules={onManageSchedules} onRetry={onRetryScheduledAgentWork} />
    {isLoading && <p className="tasks-state-message" role="status">Loading project tasks…</p>}
    {!isLoading && !error && visibleTasks.length === 0 && <div className="tasks-empty">
      <CircleDashed aria-hidden="true" /><h2>{tasks.length === 0 ? 'No tasks yet' : 'No matching tasks'}</h2>
      <p>{tasks.length === 0 ? 'Add an outcome above and ECHA will keep its progress and result here.' : 'Try a different search or task status.'}</p>
    </div>}

    {!isLoading && selectedOutsideFilters && <div className="tasks-selection-notice" role="status">
      <span>The selected task is outside the current filters. Its details remain open.</span>
      <Button type="button" variant="outline" size="sm" onClick={() => { setSearch(''); setFilter('all'); }}>Show in list</Button>
    </div>}
    {!isLoading && (visibleTasks.length > 0 || selectedTask) && <div className={`tasks-content${visibleTasks.length === 0 ? ' tasks-content-detail-only' : ''}`}>
      {visibleTasks.length > 0 &&
      <section className="tasks-list-panel" aria-label="Project task list" aria-busy={isLoading}>
        <p className="tasks-list-navigation-hint" id="task-list-navigation-hint">Use Up and Down to move between tasks, Home and End to jump. Press Enter or Space to open details.</p>
        {visibleTasks.map(task => <button className={`tasks-list-item${selectedTask?.id === task.id ? ' selected' : ''}`} key={task.id} data-task-id={task.id}
          ref={node => { if (node) taskListButtons.current.set(task.id, node); else taskListButtons.current.delete(task.id); }}
          type="button" onClick={() => selectTask(task.id)} aria-current={selectedTask?.id === task.id ? 'true' : undefined}
          aria-describedby="task-list-navigation-hint" onKeyDown={event => {
            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
            const target = taskListFocusTarget(visibleTasks.map(item => item.id), task.id, event.key);
            if (!target) return;
            event.preventDefault(); taskListButtons.current.get(target)?.focus();
          }}>
          <span className={`tasks-state-dot state-${task.state}`} aria-hidden="true" />
          <span className="tasks-list-copy"><strong>{task.objective}</strong><span className={`tasks-badge state-${task.state}`}>{stateLabels[task.state]}</span></span>
          <time dateTime={task.updatedAt}>{dateLabel(task.updatedAt)}</time>
        </button>)}
      </section>}

      {selectedTask && <article className="tasks-detail-panel" aria-labelledby="selected-task-title">
        <div className="tasks-detail-heading"><div><p className="tasks-eyebrow">TASK DETAILS</p><span className={`tasks-badge state-${selectedTask.state}`}>{stateLabels[selectedTask.state]}</span></div>
          <div className="tasks-detail-actions">
            {selectedTask.state === 'queued' && onRunNext && <Button type="button" size="sm"
              onClick={() => onRunNext(selectedTask.id)} aria-label={`Run selected task: ${selectedTask.objective}`}
              aria-describedby="task-run-selected-help"
              disabled={disabled || runningTask || transitioningTaskId !== null}>
              <Play aria-hidden="true" />{runningTask ? 'Runner busy' : 'Run this task'}
            </Button>}
            {selectedTask.state === 'queued' && onPauseTask && <Button variant="outline" size="sm" onClick={() => void changeQueueState(selectedTask, 'paused')}
              aria-label={`Pause task: ${selectedTask.objective}`} disabled={disabled || transitioningTaskId !== null}>
              <Pause aria-hidden="true" />{transitioningTaskId === selectedTask.id ? 'Pausing…' : 'Pause'}
            </Button>}
            {selectedTask.state === 'paused' && onResumeTask && <Button variant="outline" size="sm" onClick={() => void changeQueueState(selectedTask, 'queued')}
              aria-label={`Resume task: ${selectedTask.objective}`} disabled={disabled || transitioningTaskId !== null}>
              <Play aria-hidden="true" />{transitioningTaskId === selectedTask.id ? 'Resuming…' : 'Resume'}
            </Button>}
            {!terminalStates.has(selectedTask.state) && <Button ref={cancelTrigger} variant="ghost" size="sm" className="tasks-cancel" aria-label={`Cancel task: ${selectedTask.objective}`} onClick={() => setCancelTargetId(selectedTask.id)} disabled={disabled || transitioningTaskId !== null}>
              <X aria-hidden="true" />Cancel task
            </Button>}
          </div>
        </div>
        <h2 id="selected-task-title" ref={taskHeading} tabIndex={-1}>{selectedTask.objective}</h2>
        {selectedTask.state === 'queued' && onRunNext && <p id="task-run-selected-help" className="help-text">
          Runs this task using the current execution, privacy and workspace settings. Individual tool approvals still apply.
        </p>}
        {cancelTargetId === selectedTask.id && !terminalStates.has(selectedTask.state) && <section className="tasks-cancel-confirm" aria-labelledby="task-cancel-confirm-title">
          <h3 id="task-cancel-confirm-title" ref={cancelConfirmation} tabIndex={-1}>Cancel this task?</h3>
          <p>{selectedTask.state === 'running' || selectedTask.state === 'recovering'
            ? 'ECHA will request that the active work stop. An in-flight action may take time to stop.'
            : 'This stops the task. Its saved record and any recorded results remain available.'}</p>
          <div className="tasks-review-actions">
            <Button type="button" variant="outline" onClick={dismissCancelConfirmation}>Keep task</Button>
            <Button type="button" variant="destructive" disabled={disabled || transitioningTaskId !== null} onClick={() => {
              setCancelTargetId(null); onCancelTask(selectedTask.id); requestAnimationFrame(() => taskHeading.current?.focus());
            }}>Confirm cancellation</Button>
          </div>
        </section>}
        {selectedTask.state === 'paused' && <p className="tasks-paused-note" role="status">This task is saved and will stay paused until you resume it.</p>}
        <div className="tasks-dates"><span><Clock3 aria-hidden="true" />Updated {dateLabel(selectedTask.updatedAt)}</span>
          <span>Created {dateLabel(selectedTask.createdAt)}</span></div>
        {selectedTask.state === 'queued' && selectedTask.requiresInheritedWorkspace && <section className="tasks-browser-access" aria-labelledby="task-inherited-workspace-title">
          <h3 id="task-inherited-workspace-title">Original workspace required</h3>
          <p>This follow-up must run in the same workspace as the original task. Select that folder in Settings, or use the connected project repository if it is the same folder.</p>
          {onOpenWorkspaceSettings && <Button type="button" variant="outline" onClick={onOpenWorkspaceSettings}>Open workspace settings</Button>}
        </section>}
        {selectedTask.state === 'queued' && onIsolatedTests && <TaskIsolatedTestConsent key={JSON.stringify([selectedTask.id, securityWorkspaceRoot])}
          taskId={selectedTask.id} workspaceRoot={securityWorkspaceRoot} disabled={disabled || runningTask || transitioningTaskId !== null} onRun={onIsolatedTests} />}
        {selectedTask.state === 'queued' && onSecurityReview && <section className="tasks-browser-access" aria-labelledby="task-security-review-title">
          <h3 id="task-security-review-title">Authorized local code review</h3>
          <p>ECHA can inspect up to 16 JavaScript and TypeScript files chosen for this task in the configured workspace. Findings require human review. This action uses a local model and cannot run commands or access external targets.</p>
          {securityWorkspaceRoot ? <>
            <p>Workspace <code>{securityWorkspaceRoot}</code></p>
            <label><input type="checkbox" checked={securityConsent} disabled={disabled || runningTask}
              onChange={event => setSecurityConsent(event.target.checked)} /> I authorize a read-only security review of this workspace for this task.</label>
            <Button variant="outline" disabled={disabled || runningTask || !securityConsent} onClick={() => {
              setSecurityConsent(false); void onSecurityReview(selectedTask.id);
            }}>Run authorized review</Button>
          </> : <p role="status">Configure the workspace folder in the project settings before authorizing a review.</p>}
        </section>}
        {selectedTask.state === 'queued' && projectRepositoryName && onRunWithProjectRepository &&
          <section className="tasks-browser-access" aria-labelledby="task-project-repository-title">
            <h3 id="task-project-repository-title">Project repository</h3>
            <p>Run this task with the connected repository <strong>{projectRepositoryName}</strong>. File changes and terminal actions retain their existing approval controls.</p>
            <Button type="button" variant="outline" disabled={disabled || runningTask} onClick={() => void onRunWithProjectRepository(selectedTask.id)}>
              Run with project repository
            </Button>
          </section>}
        {selectedTask.state === 'queued' && onRunTask && <section className="tasks-browser-access" aria-labelledby="task-browser-access-title">
          <h3 id="tasks-browser-access-title">Inspect a local test page</h3>
          <p>ECHA opens the exact local page you enter in a fresh browser profile and uses a local model. Visible text and accessibility information are available. You can separately allow one in-memory screenshot to be analyzed by local Ollama vision. Browser navigation, clicks, uploads, downloads, cookies and outside-site access require separate one-time review for the exact action below.</p>
          <label htmlFor="task-local-browser-url">Local page URL</label>
          <Input id="task-local-browser-url" type="url" maxLength={2048} value={browserUrl}
            onChange={event => { setBrowserUrl(event.target.value); setBrowserScreenshotConsent(false); setBrowserUploadConfirmed(false); setBrowserDownloadConfirmed(false); setBrowserUploadNotice(''); setBrowserDownloadNotice(''); if (browserUploadFile) clearBrowserUploadSelection(); }} placeholder="http://127.0.0.1:3000/" disabled={disabled || runningTask} />
          <div className="tasks-browser-screenshot-opt-in">
            <label htmlFor="task-browser-screenshot-consent">
              <input id="task-browser-screenshot-consent" type="checkbox" checked={browserScreenshotConsent}
                onChange={event => setBrowserScreenshotConsent(event.currentTarget.checked)}
                disabled={disabled || runningTask || !isLocalBrowserUrl(browserUrl)} aria-describedby="task-browser-screenshot-consent-help" />
              <span>Allow one local screenshot analysis for this run</span>
            </label>
            <p id="task-browser-screenshot-consent-help">This sends the visible page image, including any text it shows, to Ollama on this computer. Review the page first; do not enable this if it shows passwords, access codes, payment details, or other sensitive information. The screenshot stays in memory for this run, is not saved in ECHA, and is never sent to a cloud model. This option is off until you select it.</p>
          </div>
          <Button type="button" variant="outline" disabled={disabled || runningTask || !isLocalBrowserUrl(browserUrl)}
            onClick={() => runBrowserTask()} aria-label={`Run ${selectedTask.objective} with local browser${browserScreenshotConsent ? ' and screenshot analysis' : ''}`}>
            {runningTask ? 'Running with local browser…' : browserScreenshotConsent ? 'Run with local screenshot analysis' : 'Run with local browser'}
          </Button>
          <details className="tasks-browser-form-action">
            <summary>Approve one local form submission</summary>
            <p>Review the page, exact form destination, field and value below. ECHA will submit one same-origin POST request only if the page’s form matches that destination, then inspect the result. Other page writes remain blocked. If the page changes during review, ECHA stops without retry and asks you to review it again. The submitted value is not saved in ECHA’s event or tool-result journal.</p>
            <label htmlFor="task-browser-destination-url">Exact form destination</label>
            <Input id="task-browser-destination-url" type="url" maxLength={2048} value={browserDestinationUrl}
              onChange={event => setBrowserDestinationUrl(event.target.value)} placeholder="http://127.0.0.1:3000/search" disabled={disabled || runningTask} />
            <label htmlFor="task-browser-form-id">Form ID</label>
            <Input id="task-browser-form-id" value={browserFormId} maxLength={64} autoComplete="off"
              onChange={event => setBrowserFormId(event.target.value)} placeholder="search-form" disabled={disabled || runningTask} />
            <label htmlFor="task-browser-field-name">Field name</label>
            <Input id="task-browser-field-name" value={browserFieldName} maxLength={64} autoComplete="off"
              onChange={event => setBrowserFieldName(event.target.value)} placeholder="query" disabled={disabled || runningTask} />
            <label htmlFor="task-browser-field-value">Value to submit</label>
            <Input id="task-browser-field-value" value={browserFieldValue} maxLength={2000} autoComplete="off"
              onChange={event => setBrowserFieldValue(event.target.value)} disabled={disabled || runningTask} />
            <label htmlFor="task-browser-submit-id">Submit button ID</label>
            <Input id="task-browser-submit-id" value={browserSubmitButtonId} maxLength={64} autoComplete="off"
              onChange={event => setBrowserSubmitButtonId(event.target.value)} placeholder="search-submit" disabled={disabled || runningTask} />
            <Button type="button" variant="outline"
              disabled={disabled || runningTask || !isLocalBrowserUrl(browserUrl) || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(browserFormId) ||
                !isSameOriginLocalBrowserDestination(browserDestinationUrl, browserUrl) ||
                !/^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/u.test(browserFieldName) || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(browserSubmitButtonId) || browserFieldValue.length > 2000}
              onClick={() => {
                const action: BrowserFormAction = { kind: 'submit-form', formId: browserFormId, fieldName: browserFieldName,
                  value: browserFieldValue, submitButtonId: browserSubmitButtonId, destinationUrl: browserDestinationUrl };
                setBrowserFieldValue('');
                runBrowserTask(action);
              }}>
              {runningTask ? 'Submitting approved form…' : 'Approve and submit once'}
            </Button>
          </details>
          <details className="tasks-browser-form-action" aria-busy={browserUploadProcessing || runningTask}>
            <summary>Review one local file upload</summary>
            <p id="task-browser-upload-help">Choose one .txt, .csv, .json, or .pdf file up to 512 KiB. ECHA will use it only for this one-time upload to the same loopback origin as the page; the file is not added to the task description. Review the destination, form IDs, and file field name before approving. The upload is never retried automatically if its outcome is uncertain.</p>
            <label htmlFor="task-browser-upload-destination-url">Exact local upload destination</label>
            <Input id="task-browser-upload-destination-url" type="url" maxLength={2048} value={browserUploadDestinationUrl}
              onChange={event => { setBrowserUploadDestinationUrl(event.target.value); setBrowserUploadConfirmed(false); setBrowserUploadError(''); setBrowserUploadNotice(''); }}
              placeholder="http://127.0.0.1:3000/upload" disabled={disabled || runningTask || browserUploadProcessing}
              aria-invalid={Boolean(browserUploadDestinationUrl) && !browserUploadDestinationValid}
              aria-describedby="task-browser-upload-help task-browser-upload-destination-help" />
            <small id="task-browser-upload-destination-help">Use a full http or https loopback URL on the same host and port as the local page. A different origin or URL fragment cannot be approved.</small>
            <label htmlFor="task-browser-upload-form-id">Form ID</label>
            <Input id="task-browser-upload-form-id" value={browserUploadFormId} maxLength={64} autoComplete="off"
              onChange={event => { setBrowserUploadFormId(event.target.value); setBrowserUploadConfirmed(false); setBrowserUploadError(''); setBrowserUploadNotice(''); }}
              placeholder="upload-form" disabled={disabled || runningTask || browserUploadProcessing}
              aria-invalid={Boolean(browserUploadFormId) && !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(browserUploadFormId)}
              aria-describedby="task-browser-upload-id-help" />
            <label htmlFor="task-browser-upload-input-id">File input ID</label>
            <Input id="task-browser-upload-input-id" value={browserUploadInputId} maxLength={64} autoComplete="off"
              onChange={event => { setBrowserUploadInputId(event.target.value); setBrowserUploadConfirmed(false); setBrowserUploadError(''); setBrowserUploadNotice(''); }}
              placeholder="file-input" disabled={disabled || runningTask || browserUploadProcessing}
              aria-invalid={Boolean(browserUploadInputId) && !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(browserUploadInputId)}
              aria-describedby="task-browser-upload-id-help" />
            <label htmlFor="task-browser-upload-field-name">File field name</label>
            <Input id="task-browser-upload-field-name" value={browserUploadFieldName} maxLength={64} autoComplete="off"
              onChange={event => { setBrowserUploadFieldName(event.target.value); setBrowserUploadConfirmed(false); setBrowserUploadError(''); setBrowserUploadNotice(''); }}
              placeholder="document" disabled={disabled || runningTask || browserUploadProcessing}
              aria-invalid={Boolean(browserUploadFieldName) && !/^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/u.test(browserUploadFieldName)}
              aria-describedby="task-browser-upload-field-name-help" />
            <label htmlFor="task-browser-upload-submit-id">Submit button ID</label>
            <Input id="task-browser-upload-submit-id" value={browserUploadSubmitButtonId} maxLength={64} autoComplete="off"
              onChange={event => { setBrowserUploadSubmitButtonId(event.target.value); setBrowserUploadConfirmed(false); setBrowserUploadError(''); setBrowserUploadNotice(''); }}
              placeholder="upload-submit" disabled={disabled || runningTask || browserUploadProcessing}
              aria-invalid={Boolean(browserUploadSubmitButtonId) && !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(browserUploadSubmitButtonId)}
              aria-describedby="task-browser-upload-id-help" />
            <small id="task-browser-upload-id-help">Use the exact element ID from the local page. Start with a letter; use up to 64 letters, numbers, underscores, or hyphens.</small>
            <small id="task-browser-upload-field-name-help">Use the exact name attribute of the file input. Start with a letter; use up to 64 letters, numbers, underscores, hyphens, periods, or colons.</small>
            <label htmlFor="task-browser-upload-file">File to upload</label>
            <Input ref={browserUploadFileInput} id="task-browser-upload-file" type="file" accept=".txt,.csv,.json,.pdf"
              disabled={disabled || runningTask || browserUploadProcessing || !isLocalBrowserUrl(browserUrl)}
              aria-describedby="task-browser-upload-file-help task-browser-upload-help"
              aria-invalid={browserUploadFile && !browserUploadValidation?.valid ? true : undefined}
              onChange={event => {
                const file = event.currentTarget.files?.item(0) ?? null;
                setBrowserUploadFile(file);
                setBrowserUploadConfirmed(false);
                setBrowserUploadNotice('');
                setBrowserScreenshotConsent(false);
                setBrowserUploadError(file ? (() => {
                  const validation = validateBrowserTaskUpload(file.name, file.size);
                  return validation.valid ? '' : validation.message;
                })() : '');
              }} />
            <small id="task-browser-upload-file-help">The picker accepts supported file extensions. ECHA checks the file size and name again before reading it.</small>
            {browserUploadFile && <p role="status">Selected: {browserUploadFile.name} · {uploadFileSizeLabel(browserUploadFile.size)}</p>}
            {browserUploadFile && <Button type="button" variant="ghost" size="sm" onClick={clearBrowserUploadSelection}
              disabled={disabled || runningTask || browserUploadProcessing}>Clear selected file</Button>}
            <div className="tasks-browser-screenshot-opt-in">
              <label htmlFor="task-browser-upload-confirm">
                <input id="task-browser-upload-confirm" type="checkbox" checked={browserUploadConfirmed}
                  onChange={event => setBrowserUploadConfirmed(event.currentTarget.checked)}
                  disabled={disabled || runningTask || browserUploadProcessing || !browserUploadFile ||
                    !browserUploadIdsValid || !browserUploadValidation?.valid || !browserUploadDestinationValid || Boolean(browserUploadError)}
                  aria-describedby="task-browser-upload-confirm-help" />
                <span>{browserUploadFile
                  ? `I approve sending ${browserUploadFile.name} once to ${browserUploadDestinationUrl || 'the destination above'}.`
                  : 'I approve sending the selected file once to the destination above.'}</span>
              </label>
              <p id="task-browser-upload-confirm-help">This is a one-time approval for the selected file, exact form, file input, submit button, and destination shown above. Changing any of them clears your approval.</p>
            </div>
            {browserUploadError && <p className="tasks-error" role="alert">{browserUploadError}</p>}
            <Button type="button" variant="outline" disabled={disabled || runningTask || browserUploadProcessing ||
              !selectedTask || !onRunTask || !browserUploadFile || !browserUploadValidation?.valid || !browserUploadIdsValid ||
              !browserUploadDestinationValid ||
              !browserUploadConfirmed || Boolean(browserUploadError)}
              onClick={() => void runBrowserUpload()}>
              {browserUploadProcessing ? 'ECHA is working on this upload…' : 'Approve and upload once'}
            </Button>
            {browserUploadProcessing && <p role="status" aria-live="polite">ECHA is performing the approved local upload and checking the task result…</p>}
            {runningTask && !browserUploadProcessing && <p role="status" aria-live="polite">The task runner is busy. Wait for the current task to finish before starting an upload.</p>}
            {browserUploadNotice && !runningTask && <p role="status" aria-live="polite">{browserUploadNotice}</p>}
          </details>
          <details className="tasks-browser-form-action">
            <summary>Review one same-origin link destination</summary>
            <p>Confirm the anchor ID and full URL for this one-time review. Just before navigating, ECHA checks that the same link still points to that exact local destination. Changed links require a fresh review; redirects and new tabs are blocked, and ECHA will not retry automatically.</p>
            <label htmlFor="task-browser-link-destination-url">Exact link destination</label>
            <Input id="task-browser-link-destination-url" type="url" maxLength={2048} value={browserLinkDestinationUrl}
              onChange={event => setBrowserLinkDestinationUrl(event.target.value)} placeholder="http://127.0.0.1:3000/results" disabled={disabled || runningTask} />
            <label htmlFor="task-browser-link-id">Anchor ID</label>
            <Input id="task-browser-link-id" value={browserLinkId} maxLength={64} autoComplete="off"
              onChange={event => setBrowserLinkId(event.target.value)} placeholder="results-link" disabled={disabled || runningTask} />
            <Button type="button" variant="outline"
              disabled={disabled || runningTask || !isLocalBrowserUrl(browserUrl) ||
                !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(browserLinkId) ||
                !isSameOriginLocalBrowserDestination(browserLinkDestinationUrl, browserUrl)}
              onClick={() => {
                const action: BrowserLinkAction = { kind: 'navigate-link', anchorId: browserLinkId,
                  destinationUrl: browserLinkDestinationUrl };
                runBrowserTask(action);
              }}>
              {runningTask ? 'Navigating to reviewed link…' : 'Review and navigate once'}
            </Button>
          </details>
          <details className="tasks-browser-form-action" aria-busy={browserDownloadProcessing || runningTask}>
            <summary>Review one local file download</summary>
            <p id="task-browser-download-help">Choose the exact observed link and file details. ECHA accepts at most 512 KiB, streams into private temporary staging, keeps the file out of model context and task history, and provides a short-lived one-use save handoff. Redirects, oversized responses and uncertain results are blocked; ECHA will not retry automatically.</p>
            <label htmlFor="task-browser-download-destination-url">Exact local file URL</label>
            <Input id="task-browser-download-destination-url" type="url" maxLength={2048} value={browserDownloadDestinationUrl}
              onChange={event => { setBrowserDownloadDestinationUrl(event.target.value); setBrowserDownloadConfirmed(false); setBrowserDownloadError(''); setBrowserDownloadNotice(''); }}
              placeholder="http://127.0.0.1:3000/report.pdf" disabled={disabled || runningTask || browserDownloadProcessing}
              aria-invalid={Boolean(browserDownloadDestinationUrl) && !browserDownloadDestinationValid}
              aria-describedby="task-browser-download-help task-browser-download-destination-help" />
            <small id="task-browser-download-destination-help">The URL must use the same loopback origin and port as the local page. Redirects and URL fragments are not allowed.</small>
            <label htmlFor="task-browser-download-anchor-id">Observed link ID</label>
            <Input id="task-browser-download-anchor-id" value={browserDownloadAnchorId} maxLength={64} autoComplete="off"
              onChange={event => { setBrowserDownloadAnchorId(event.target.value); setBrowserDownloadConfirmed(false); setBrowserDownloadError(''); setBrowserDownloadNotice(''); }}
              placeholder="report-download" disabled={disabled || runningTask || browserDownloadProcessing}
              aria-invalid={Boolean(browserDownloadAnchorId) && !browserDownloadAnchorValid} />
            <label htmlFor="task-browser-download-file-name">Save as</label>
            <Input id="task-browser-download-file-name" value={browserDownloadFileName} maxLength={128} autoComplete="off"
              onChange={event => { setBrowserDownloadFileName(event.target.value); setBrowserDownloadConfirmed(false); setBrowserDownloadError(''); setBrowserDownloadNotice(''); }}
              aria-invalid={Boolean(browserDownloadFileName) && !browserDownloadValidation.valid}
              aria-describedby="task-browser-download-file-name-help" disabled={disabled || runningTask || browserDownloadProcessing} />
            <small id="task-browser-download-file-name-help">Use a safe file name ending in .txt, .csv, .json or .pdf.</small>
            <label htmlFor="task-browser-download-media-type">File type</label>
            <select id="task-browser-download-media-type" value={browserDownloadMediaType}
              onChange={event => { setBrowserDownloadMediaType(event.target.value as BrowserDownloadMediaType); setBrowserDownloadConfirmed(false); setBrowserDownloadError(''); }}
              disabled={disabled || runningTask || browserDownloadProcessing}>
              <option value="application/pdf">PDF</option><option value="text/plain">Plain text</option>
              <option value="text/csv">CSV</option><option value="application/json">JSON</option>
            </select>
            <label htmlFor="task-browser-download-max-bytes">Maximum file size in bytes</label>
            <Input id="task-browser-download-max-bytes" type="number" min={1} max={MAX_BROWSER_TASK_DOWNLOAD_BYTES} step={1}
              value={browserDownloadMaxBytes} onChange={event => { setBrowserDownloadMaxBytes(event.target.value); setBrowserDownloadConfirmed(false); setBrowserDownloadError(''); }}
              aria-invalid={!browserDownloadValidation.valid} aria-describedby="task-browser-download-help"
              disabled={disabled || runningTask || browserDownloadProcessing} />
            <div className="tasks-browser-screenshot-opt-in">
              <label htmlFor="task-browser-download-confirm">
                <input id="task-browser-download-confirm" type="checkbox" checked={browserDownloadConfirmed}
                  onChange={event => { setBrowserDownloadConfirmed(event.currentTarget.checked); setBrowserScreenshotConsent(false); }}
                  disabled={disabled || runningTask || browserDownloadProcessing || !isLocalBrowserUrl(browserUrl) ||
                    !browserDownloadAnchorValid || !browserDownloadDestinationValid || !browserDownloadValidation.valid}
                  aria-describedby="task-browser-download-confirm-help" />
                <span>I approve downloading {browserDownloadFileName || 'the file'} once from {browserDownloadDestinationUrl || 'the destination above'}.</span>
              </label>
              <p id="task-browser-download-confirm-help">This approval applies to this exact page, link ID, URL, file name, type and byte limit. Editing any detail clears it.</p>
            </div>
            {browserDownloadError && <p className="tasks-error" role="alert">{browserDownloadError}</p>}
            <Button id="task-browser-download-approve" type="button" variant="outline" disabled={disabled || runningTask || browserDownloadProcessing || !selectedTask || !onRunTask ||
              !isLocalBrowserUrl(browserUrl) || !browserDownloadAnchorValid || !browserDownloadDestinationValid ||
              !browserDownloadValidation.valid || !browserDownloadConfirmed || Boolean(browserDownloadError)}
              onClick={() => void runBrowserDownload()}>
              {browserDownloadProcessing ? 'ECHA is receiving the reviewed file…' : 'Approve and download once'}
            </Button>
            {browserDownloadProcessing && <p role="status" aria-live="polite">ECHA is receiving the bounded response and preparing the one-use local save handoff…</p>}
            {runningTask && !browserDownloadProcessing && <p role="status" aria-live="polite">The task runner is busy. Wait for the current task to finish before starting a download.</p>}
            {browserDownloadNotice && !runningTask && <p role="status" aria-live="polite">{browserDownloadNotice}</p>}
          </details>
        </section>}
        {selectedTask.evidence && <section className="tasks-evidence" aria-labelledby="task-evidence-title">
          <h3 id="task-evidence-title"><CheckCircle2 aria-hidden="true" />Recorded result</h3><p>{selectedTask.evidence}</p>
        </section>}
        {reviewClient && selectedTask.state === 'completed' && <WorkspaceVerificationReceiptPanel
          key={JSON.stringify([selectedTask.projectId, selectedTask.id, selectedTask.revision])} client={reviewClient}
          projectId={selectedTask.projectId} taskId={selectedTask.id} revision={selectedTask.revision} />}
        {selectedTask.state === 'verifying' && selectedTask.reviewMode === 'personal-agent-report' && <form className="tasks-verify-form" onSubmit={submitVerification}>
          <label htmlFor="task-verification">Review ECHA’s report</label>
          <p>The agent’s result is a report, not proof. Describe what you reviewed; your decision will be saved with your note.</p>
          <textarea ref={reviewInput} id="task-verification" value={verification} onChange={event => changeReviewDraft(event.target.value)} maxLength={10000} rows={3} required disabled={disabled || verifying}
            aria-describedby={'task-review-draft-help' + (reviewError ? ' task-review-error' : '')}
            placeholder="What did you review, and why do you accept it or want more work?" />
          <div className="tasks-review-actions">
            <Button type="button" data-review-decision="accept" disabled={disabled || verifying || verification.trim().length < 20}
              onClick={() => void saveVerification('accept')}>{verifying ? 'Saving decision…' : 'Approve report'}</Button>
            <Button type="button" variant="outline" data-review-decision="reject" disabled={disabled || verifying || verification.trim().length < 20}
              onClick={() => void saveVerification('reject')}>Decline report</Button>
          </div>
          <small id="task-review-draft-help">At least 20 characters are required. Your draft stays available while this Tasks workspace is open.</small>
          {verification && <Button type="button" variant="outline" disabled={verifying} onClick={discardReviewDraft}>Discard review draft</Button>}
          {reviewError && <p id="task-review-error" role="alert">{reviewError}</p>}
        </form>}
        {(selectedTask.state === 'verifying' || (selectedTask.state === 'blocked' && selectedTask.evidence?.startsWith('Independent verification failed:'))) && (!selectedTask.reviewMode || selectedTask.reviewMode === 'workspace-evidence') && <form className="tasks-verify-form" onSubmit={submitVerification}>
          <label htmlFor="task-verification">Independent verification</label><p>Describe the check and its result. ECHA re-reads the saved workspace files before accepting this task.</p>
          <textarea ref={reviewInput} id="task-verification" value={verification} onChange={event => changeReviewDraft(event.target.value)} maxLength={10000} rows={3} required disabled={disabled || verifying}
            aria-describedby={'task-review-draft-help' + (reviewError ? ' task-review-error' : '')}
            placeholder="What did you check, and what was the outcome?" />
          {reviewClient && selectedTask.workspaceClaims?.length ? <WorkspaceReviewCheck key={reviewKey} client={reviewClient} projectId={selectedTask.projectId} taskId={selectedTask.id}>
            {review => <Button type="button" disabled={disabled || verifying || !verification.trim() || !review} onClick={() => void saveVerification(undefined, review ?? undefined)}>{verifying ? 'Saving review…' : 'Submit verification'}</Button>}
          </WorkspaceReviewCheck> : <><Button type="submit" disabled={disabled || verifying || !verification.trim() || Boolean(reviewClient && !selectedTask.workspaceClaims?.length)}>{verifying ? 'Saving review…' : 'Submit verification'}</Button>
            {reviewClient && !selectedTask.workspaceClaims?.length && <p>Use the Developer workspace to verify build and test receipts when this task has no file claims.{' '}
              {onOpenDeveloper && <Button type="button" variant="outline" onClick={() => onOpenDeveloper(selectedTask.id)}>Open Developer workspace</Button>}</p>}</>}
          <small id="task-review-draft-help">Your draft stays available while this Tasks workspace is open.</small>
          {verification && <Button type="button" variant="outline" disabled={verifying} onClick={discardReviewDraft}>Discard review draft</Button>}
          {reviewError && <p id="task-review-error" role="alert">{reviewError}</p>}
        </form>}
        {selectedTask.state === 'verifying' && (selectedTask.reviewMode === 'specialist-assignment' || selectedTask.reviewMode === 'managed-review') &&
          <p className="tasks-paused-note" role="status">This task belongs to a coordinated agent run. Use the review controls below to inspect its evidence and make a decision.</p>}
        {taskDetail && <div className="tasks-detail-extension">{taskDetail}</div>}
        <p className="tasks-record-note">Task state and evidence reflect the local project record.</p>
      </article>}
    </div>}
  </section>;
}
