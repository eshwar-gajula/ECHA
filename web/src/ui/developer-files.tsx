import React, { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { developerNewFileDrafts, MAX_NEW_FILE_DRAFTS, newFileDraftScope, newFileDraftValid, type NewFileDraft } from './developer-new-file-drafts';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { createApi, TaskState, WorkspaceReviewAcknowledgment } from '../api';
import { ApiError, parseSelectedTestPaths } from '../api';
import { WorkspaceGitPanel } from './workspace-git-panel';
import { WorkspaceLintPanel } from './workspace-lint-panel';
import { WorkspaceEvidenceSelection } from './workspace-evidence-selection';
import { mayRestoreWorkspaceFocus, workspaceFileFocusReady, type WorkspaceFileFocus } from './workspace-file-focus';
import { nextEditorLocation, type EditorLocation } from './editor-location';
import { MAX_DEVELOPER_FILE_DRAFTS } from './developer-file-drafts';
import { developerFileDraftKey, developerFileDraftStore } from './developer-file-draft-store';
import { rebaseDeveloperFileDraft } from './developer-file-rebase';
import type { DeveloperFileDraft } from './developer-file-drafts';

const MonacoEditorView = lazy(() => import('./monaco-editor-view').then(module => ({ default: module.MonacoEditorView })));
const MonacoDiffView = lazy(() => import('./monaco-editor-view').then(module => ({ default: module.MonacoDiffView })));
type ApiClient = ReturnType<typeof createApi>;

function safeErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return 'ECHA could not load this workspace item. Try again.';
  const messages: Record<string, string> = {
    TASK_WORKSPACE_IDENTITY_NOT_FOUND: 'This task has no verified project folder attached. Set a workspace folder in Settings, then run the task.',
    NATIVE_WORKSPACE_FS_UNAVAILABLE: 'The native, bounded workspace reader is unavailable on this installation.',
    WORKSPACE_ROOT_CHANGED: 'The selected folder identity changed. Re-run the task to bind the current folder safely.',
    WORKSPACE_REVIEW_CHANGED: 'Workspace files changed while the review was running. Run the review again to inspect the current version.',
    WORKSPACE_VALIDATION_CHANGED: 'Workspace files changed during the check. Run it again to inspect the current version.',
    WORKSPACE_VALIDATION_BUSY: 'Workspace checks are busy. Try again shortly.',
    WORKSPACE_VALIDATION_TIMEOUT: 'The workspace check exceeded its time limit. Reduce the source size and try again.',
    WORKSPACE_VALIDATION_FAILED: 'The workspace check could not finish. Try again.',
    WORKSPACE_GIT_UNAVAILABLE: 'A Git repository with a committed HEAD is unavailable at the task workspace root.',
    WORKSPACE_FILE_TYPE_UNSUPPORTED: 'This file type cannot be safely opened as text.',
    WORKSPACE_FILE_NOT_UTF8: 'This file is not valid UTF-8 text.',
    WORKSPACE_BINARY_FILE: 'This file contains binary data and cannot be opened as source text.',
    WORKSPACE_FILE_UNREADABLE_OR_TOO_LARGE: 'This file is over the 64 KiB preview limit or contains binary data.',
    WORKSPACE_PRIVATE_CONTENT_BLOCKED: 'The file was withheld because its name or contents may contain a secret.',
    APPROVAL_PRECONDITION_FAILED: 'The file changed after it was opened. Reload it and review the latest version.',
    TASK_NOT_RUNNING: 'Run the engineering task before submitting a proposed change.',
    INVALID_WORKSPACE_REQUEST: 'The workspace request is invalid. Check the selected file and try again.',
    TEST_TSX_FACTORY_REQUIRED: 'The isolated runner requires an explicit classic JSX factory in each TSX file. Automatic JSX runtimes need a project dependency environment.',
    TEST_TSX_IMPORT_UNSUPPORTED: 'A TSX import is unsupported or its target was not captured. Use a relative import to a captured TSX file.',
    TEST_TSX_OUTPUT_COLLISION: 'A generated TSX module would overwrite a captured file. Rename the conflicting file before testing.',
    TEST_TSX_COMPILE_FAILED: 'A captured TSX file could not be transpiled. Check its syntax and run validation again.',
    TEST_TSX_PREPARATION_BUSY: 'TSX preparation is busy. Try again shortly.',
    TEST_TSX_PREPARATION_TIMEOUT: 'TSX preparation exceeded its time limit. Reduce the captured source size and try again.',
    ISOLATED_RUNNER_CLEANUP_UNCERTAIN: 'Container cleanup could not be confirmed. Check Activity for the container reference before running tests again.'
  };
  return messages[error.code] ?? 'Workspace request failed (' + error.code.toLowerCase().replaceAll('_', ' ') + ').';
}

function formatBytes(value: number): string {
  if (value < 1024) return value + ' B';
  if (value < 1024 * 1024) return (value / 1024).toFixed(1) + ' KB';
  return (value / (1024 * 1024)).toFixed(1) + ' MB';
}

export function DeveloperFilesPanel({ client, projectId, taskId, taskState, projectScopeGeneration, onCreatePatch, onVerifyEvidence, onRestoreCheckpoint }: {
  client: ApiClient;
  projectId: string;
  taskId: string | null;
  taskState: TaskState | null;
  projectScopeGeneration: number;
  onVerifyEvidence: (ids: string[], review?: WorkspaceReviewAcknowledgment) => Promise<boolean>;
  onRestoreCheckpoint: (id: string) => Promise<void>;
  onCreatePatch: (input: { projectId: string; taskId: string; path: string; content: string } & ({ originalSha256: string } | { create: true })) => Promise<void>;
}) {
  const [directory, setDirectory] = useState('');
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const focusIntent = useRef<{ intent: WorkspaceFileFocus; origin: HTMLElement } | null>(null);
  const browserElement = useRef<HTMLElement>(null);
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const fileErrorElement = useRef<HTMLDivElement>(null);
  const directoryErrorElement = useRef<HTMLDivElement>(null);
  const [submittedSearch, setSubmittedSearch] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const drafts = React.useSyncExternalStore(developerFileDraftStore.subscribe, developerFileDraftStore.snapshot, developerFileDraftStore.snapshot);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [patchError, setPatchError] = useState('');
  const [patchStatus, setPatchStatus] = useState('');
  const newFileKey = taskId ? newFileDraftScope(projectId, taskId) : '';
  const newFileDrafts = React.useSyncExternalStore(developerNewFileDrafts.subscribe, developerNewFileDrafts.snapshot, developerNewFileDrafts.snapshot);
  const newFileDraft = newFileDrafts[newFileKey];
  const newFileLimitReached = Object.keys(newFileDrafts).length >= MAX_NEW_FILE_DRAFTS;
  const newFileIsOpen = !!newFileDraft;
  const newFileInput = useRef<HTMLInputElement>(null);
  const newFileOpenButton = useRef<HTMLButtonElement>(null);
  const newFileDiscardButton = useRef<HTMLButtonElement>(null);
  const newFileCancelButton = useRef<HTMLButtonElement>(null);
  const newFileRestoreFocus = useRef(false);
  const [newFileDiscard, setNewFileDiscard] = useState<{ key: string; draft: NewFileDraft } | null>(null);
  const [newFileDiscardError, setNewFileDiscardError] = useState('');
  useLayoutEffect(() => {
    if (newFileDiscard?.key === newFileKey) newFileCancelButton.current?.focus();
    else if (newFileRestoreFocus.current) {
      newFileRestoreFocus.current = false;
      (newFileIsOpen ? newFileDiscardButton.current : newFileOpenButton.current)?.focus();
    }
  }, [newFileDiscard, newFileKey, newFileIsOpen]);
  useEffect(() => { setNewFileDiscard(null); setNewFileDiscardError(''); }, [newFileKey]);
  useEffect(() => { if (newFileIsOpen) newFileInput.current?.focus(); }, [newFileKey, newFileIsOpen]);
  const [draftConfirm, setDraftConfirm] = useState<{ action: 'discard' | 'reload'; key: string; text: string } | null>(null);
  const draftConfirmRef = useRef<typeof draftConfirm>(null);
  const cancelDraftConfirm = useRef<HTMLButtonElement>(null);
  const draftConfirmGroup = useRef<HTMLDivElement>(null);
  const draftTrigger = useRef<HTMLButtonElement | null>(null);
  const restoreDraftFocus = useRef(false);
  useEffect(() => { draftConfirmRef.current = null; setDraftConfirm(null); setPatchError(''); }, [selectedPath]);
  useLayoutEffect(() => {
    if (draftConfirm) cancelDraftConfirm.current?.focus();
    else if (restoreDraftFocus.current) {
      restoreDraftFocus.current = false;
      (draftTrigger.current?.isConnected ? draftTrigger.current : editorHeading.current)?.focus();
      draftTrigger.current = null;
    }
  }, [draftConfirm]);
  const [editorMode, setEditorMode] = useState<'edit' | 'diff' | 'git'>('edit');
  const [revealLocation, setRevealLocation] = useState<EditorLocation | null>(null);
  const [preview, setPreview] = useState<{ path: string; url: string } | null>(null);
  const previewController = useRef<AbortController | null>(null);
  const previewMutation = useMutation({ mutationFn: async (path: string) => {
    previewController.current?.abort();
    const controller = new AbortController(); previewController.current = controller;
    const url = await client.previewWorkspaceHtml(projectId, taskId!, path, controller.signal);
    if (!controller.signal.aborted) setPreview({ path, url });
  } });
  useEffect(() => {
    setPreview(null);
    previewController.current?.abort();
    return () => { previewController.current?.abort(); };
  }, [selectedPath]);

  const context = useQuery({
    queryKey: ['workspace-context', projectId, taskId, projectScopeGeneration],
    queryFn: ({ signal }) => client.workspaceContext(projectId, taskId!, signal),
    enabled: Boolean(taskId && taskState && !['queued', 'paused'].includes(taskState)),
    staleTime: 15_000, gcTime: 0, retry: false, refetchOnWindowFocus: false
  });
  const environments = useQuery({
    queryKey: ['workspace-environments', projectId, taskId, projectScopeGeneration],
    queryFn: ({ signal }) => client.workspaceEnvironments(projectId, taskId!, signal),
    enabled: Boolean(taskId && taskState && !['queued', 'paused'].includes(taskState)),
    staleTime: 15_000, gcTime: 0, retry: false, refetchOnWindowFocus: false
  });
  const evidence = useQuery({
    queryKey: ['workspace-verification-evidence', projectId, taskId, projectScopeGeneration],
    queryFn: ({ signal }) => client.workspaceEvidence(projectId, taskId!, signal),
    enabled: Boolean(taskId && taskState && !['queued', 'paused'].includes(taskState)),
    staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false
  });
  const [verifyingEvidence, setVerifyingEvidence] = useState(false);
  const [reviewReasons, setReviewReasons] = useState<Record<string, string>>({});
  const reviewController = useRef<AbortController | null>(null);
  const independentReview = useMutation({ mutationFn: () => {
    reviewController.current?.abort();
    const controller = new AbortController(); reviewController.current = controller;
    return client.reviewWorkspace(projectId, taskId!, controller.signal);
  }, onMutate: () => { setReviewReasons({}); } });
  useEffect(() => () => { reviewController.current?.abort(); }, [projectId, taskId, projectScopeGeneration]);
  const checkpoints = useQuery({
    queryKey: ['workspace-checkpoints', projectId, taskId, projectScopeGeneration],
    queryFn: ({ signal }) => client.workspaceCheckpoints(projectId, taskId!, signal),
    enabled: Boolean(taskId && taskState && !['queued', 'paused'].includes(taskState)),
    staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false
  });
  const restore = useMutation({ mutationFn: onRestoreCheckpoint });
  const [removeCheckpoint, setRemoveCheckpoint] = useState<string | null>(null);
  const removeCreated = useMutation({ mutationFn: (id: string) => client.rollbackPatchProposal(projectId, id),
    onSuccess: () => { setRemoveCheckpoint(null); void checkpoints.refetch(); void directoryQuery.refetch(); } });
  useEffect(() => { setRemoveCheckpoint(null); removeCreated.reset(); }, [projectId, taskId, projectScopeGeneration]);
  const review = independentReview.data;
  const reviewFindings = review?.findings.filter(finding => finding.severity === 'review') ?? [];
  const findingKey = (finding: { path: string; line: number; rule: string }) => JSON.stringify([finding.path, finding.line, finding.rule]);
  const reviewReady = !!review && !review.truncated && review.filesReviewed === review.filesAvailable && !review.findings.some(finding => finding.severity === 'high') &&
    reviewFindings.every(finding => (reviewReasons[findingKey(finding)] ?? '').trim().length >= 20);
  const validationController = useRef<AbortController | null>(null);
  const validation = useMutation({ mutationFn: (mode: 'check' | 'build') => {
    validationController.current?.abort();
    const controller = new AbortController();
    validationController.current = controller;
    return mode === 'build' ? client.buildWorkspace(projectId, taskId!, controller.signal) : client.validateWorkspace(projectId, taskId!, controller.signal);
  }, onSuccess: () => { void evidence.refetch(); } });
  useEffect(() => () => { validationController.current?.abort(); }, []);
  const testController = useRef<AbortController | null>(null);
  const testResultsSection = useRef<HTMLElement>(null);
  const [testScope, setTestScope] = useState<'all' | 'selected'>('all');
  const [testPaths, setTestPaths] = useState('');
  const parsedTestPaths = parseSelectedTestPaths(testPaths);
  const testScopeKey = JSON.stringify([projectId, taskId, projectScopeGeneration]);
  const isolatedTests = useMutation({ mutationFn: async (input: { paths: string[]; scopeKey: string }) => {
    testController.current?.abort();
    const controller = new AbortController();
    testController.current = controller;
    const result = await client.testWorkspace(projectId, taskId!, controller.signal, input.paths);
    return { result, scopeKey: input.scopeKey };
  }, onSuccess: () => { void evidence.refetch(); } });
  useEffect(() => {
    setTestScope('all'); setTestPaths('');
    return () => { testController.current?.abort(); };
  }, [projectId, taskId, projectScopeGeneration]);
  const testResult = isolatedTests.data?.scopeKey === testScopeKey ? isolatedTests.data.result : null;
  const testRequestIsCurrent = isolatedTests.variables?.scopeKey === testScopeKey;
  const scope = [projectId, taskId ?? '', projectScopeGeneration, taskState ?? ''] as const;
  const workspaceCanBeRead = Boolean(taskId && taskState && !['queued', 'paused'].includes(taskState));
  const directoryQuery = useQuery({
    queryKey: ['developer-workspace-directory', ...scope, directory],
    queryFn: ({ signal }) => client.workspaceDirectory(projectId, taskId!, directory, signal),
    enabled: workspaceCanBeRead, staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false
  });
  const searchQuery = useQuery({
    queryKey: ['developer-workspace-search', ...scope, submittedSearch],
    queryFn: ({ signal }) => client.searchWorkspace(projectId, taskId!, submittedSearch, signal),
    enabled: Boolean(workspaceCanBeRead && submittedSearch), staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false
  });
  const fileQuery = useQuery({
    queryKey: ['developer-workspace-file', ...scope, selectedPath ?? ''],
    queryFn: ({ signal }) => client.readWorkspaceFile(projectId, taskId!, selectedPath!, signal),
    enabled: Boolean(workspaceCanBeRead && selectedPath), staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false
  });
  const gitDiffQuery = useQuery({
    queryKey: ['developer-workspace-git-diff', ...scope, selectedPath ?? ''],
    queryFn: ({ signal }) => client.workspaceGitDiff(projectId, taskId!, selectedPath!, signal),
    enabled: Boolean(workspaceCanBeRead && selectedPath && editorMode === 'git'),
    staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false
  });
  const fileKey = useMemo(() => developerFileDraftKey(projectId, taskId ?? '', selectedPath ?? ''), [projectId, taskId, selectedPath]);
  const currentFileKey = useRef(fileKey);
  currentFileKey.current = fileKey;
  const patchBusy = developerFileDraftStore.isSubmitting(fileKey);

  const file = fileQuery.data;
  useLayoutEffect(() => {
    const pending = focusIntent.current;
    if (!pending || !workspaceFileFocusReady(pending.intent, { directory, directoryPath: directoryQuery.data?.path,
      directoryError: directoryQuery.isError, selectedPath, filePath: file?.path, fileError: fileQuery.isError })) return;
    focusIntent.current = null;
    if (!mayRestoreWorkspaceFocus(pending.origin, document.activeElement, document.body)) return;
    const intent = pending.intent;
    let target: HTMLElement | null | undefined;
    if (intent.kind === 'file') target = fileQuery.isError ? fileErrorElement.current : editorHeading.current;
    else if (directoryQuery.isError) target = directoryErrorElement.current;
    else {
      if (intent.returnTo) target = Array.from(browserElement.current?.querySelectorAll<HTMLElement>('[data-workspace-path]') ?? [])
        .find(element => element.dataset.workspacePath === intent.returnTo);
      target ??= browserElement.current?.querySelector<HTMLElement>('[aria-current="location"]');
    }
    target?.focus();
  }, [directory, directoryQuery.data, directoryQuery.isError, selectedPath, file, fileQuery.isError]);
  function navigateDirectory(path: string, origin: HTMLElement, returnTo?: string) {
    if (path === directory && !selectedPath) { focusIntent.current = null; return; }
    focusIntent.current = { intent: { kind: 'directory', path, ...(returnTo ? { returnTo } : {}) }, origin };
    setDirectory(path); setSelectedPath(null);
  }
  function openBrowserFile(path: string, origin: HTMLElement) {
    if (path === selectedPath && file?.path === path) { setEditorMode('edit'); editorHeading.current?.focus(); return; }
    focusIntent.current = { intent: { kind: 'file', path }, origin };
    setSelectedPath(path); setEditorMode('edit'); setPatchError(''); setRevealLocation(null);
  }
  const currentDraft = drafts[fileKey] ?? null;
  const draftCount = Object.keys(drafts).length;
  const draftLimitReached = !currentDraft && draftCount >= MAX_DEVELOPER_FILE_DRAFTS;
  const editorValue = currentDraft?.text ?? file?.text ?? '';
  const changed = Boolean(file && currentDraft && currentDraft.text !== currentDraft.originalText);
  const staleDraft = Boolean(file && currentDraft && file.sha256 !== currentDraft.originalSha256);
  const [rebasePreview, setRebasePreview] = useState<{ draft: DeveloperFileDraft; saved: { text: string; sha256: string }; merged: string; manual?: boolean } | null>(null);
  const [rebaseError, setRebaseError] = useState('');
  useEffect(() => { setRebasePreview(null); setRebaseError(''); }, [fileKey, file?.sha256]);
  const draftBytes = new TextEncoder().encode(editorValue).byteLength;
  const draftTooLarge = draftBytes > 65_536;
  const segments = directory ? directory.split('/') : [];

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = searchDraft.trim();
    if (!query || query.length > 200) return;
    setSubmittedSearch(query);
  }

  function openSearchMatch(match: { path: string; line: number }) {
    setSelectedPath(match.path);
    setEditorMode('edit');
    setPatchError('');
    setRevealLocation(previous => nextEditorLocation(previous, match.path, match.line));
  }

  function requestDraftConfirm(action: 'discard' | 'reload', trigger: HTMLButtonElement) {
    if (!currentDraft) return;
    draftTrigger.current = trigger;
    const confirmation = { action, key: fileKey, text: currentDraft.text };
    draftConfirmRef.current = confirmation;
    setDraftConfirm(confirmation);
  }
  function closeDraftConfirm() {
    restoreDraftFocus.current = Boolean(draftConfirmGroup.current?.contains(document.activeElement));
    draftConfirmRef.current = null;
    setDraftConfirm(null);
  }
  async function reloadFile(confirmed?: { key: string; text: string }) {
    if (!selectedPath || !taskId) return;
    const result = await fileQuery.refetch();
    if (result.isSuccess && confirmed && draftConfirmRef.current === confirmed) {
      developerFileDraftStore.discard(confirmed.key, confirmed.text);
      closeDraftConfirm();
    }
  }

  async function createPatch() {
    if (!file || !currentDraft || !taskId || taskState !== 'running' || !changed || staleDraft || draftTooLarge || patchBusy) return;
    const submitted = developerFileDraftStore.begin(fileKey);
    if (!submitted) return;
    setPatchError(''); setPatchStatus('');
    try {
      await onCreatePatch({ projectId, taskId, path: file.path, originalSha256: submitted.originalSha256, content: submitted.text });
      developerFileDraftStore.finish(fileKey, submitted, true);
      if (mounted.current && currentFileKey.current === fileKey) setPatchStatus('Change submitted for review. The saved workspace file remains unchanged until approval and application.');
    } catch (error) {
      developerFileDraftStore.finish(fileKey, submitted, false);
      if (mounted.current && currentFileKey.current === fileKey) setPatchError(safeErrorMessage(error));
    }
  }

  async function submitNewFile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!taskId || taskState !== 'running' || !newFileDraft || newFileDraft.submitting) return;
    if (!newFileDraftValid(newFileDraft)) {
      developerNewFileDrafts.edit(newFileKey, { error: 'Enter a file name without separators and keep the content under 64 KiB.' }); return;
    }
    const submitted = developerNewFileDrafts.begin(newFileKey);
    if (!submitted) return;
    setPatchStatus('');
    try {
      const name = submitted.name.trim();
      await onCreatePatch({ projectId, taskId, path: submitted.directory ? `${submitted.directory}/${name}` : name, create: true, content: submitted.content });
      developerNewFileDrafts.finish(newFileKey, submitted);
      setPatchStatus('New file submitted for review. The file will be created after approval and application.');
    } catch (error) { developerNewFileDrafts.finish(newFileKey, submitted, safeErrorMessage(error)); }
  }

  return <section className="developer-files-panel" aria-labelledby="developer-files-title">
    <header className="developer-files-heading">
      <div><p className="developer-eyebrow">TASK-BOUND WORKSPACE</p><h2 id="developer-files-title">Files and editor</h2>
        <p className="developer-files-subtitle">Browse only the folder bound to this task. Changes stay in this draft until you submit an exact patch for review.</p></div>
      {taskId && <span className="developer-files-task">{taskState ? taskState.replace('-', ' ') : 'task'}</span>}
    </header>

    {workspaceCanBeRead && <section className="developer-workspace-context" aria-label="Workspace details">
      <div><strong>Workspace details</strong><p>Local workspace{context.data ? ' · ' + context.data.workspace : ''}</p></div>
      <button type="button" disabled={context.isFetching} onClick={() => void context.refetch()}>Refresh details</button>
      {context.isLoading && <p role="status">Checking repository…</p>}
      {context.isError && <p role="alert">{safeErrorMessage(context.error)}</p>}
      {context.data && <div role="status">{context.data.git.available
        ? <>Branch · {context.data.git.branch ?? 'No branch'}{context.data.git.commit && <> · Commit <code>{context.data.git.commit.slice(0, 12)}</code></>}</>
        : 'No Git repository at the workspace root.'}</div>}
      {context.data?.execution && <dl className="developer-execution-details">
        <dt>Execution host</dt><dd>{context.data.execution.host} · {context.data.execution.os} {context.data.execution.release} · {context.data.execution.architecture}</dd>
        <dt>Working directory</dt><dd><code>{context.data.execution.workingDirectory}</code></dd>
        <dt>Resources</dt><dd>{context.data.execution.logicalParallelism} logical processors · {Math.round(context.data.execution.memoryFreeBytes / 1024 ** 3)} GiB free of {Math.round(context.data.execution.memoryTotalBytes / 1024 ** 3)} GiB</dd>
        <dt>Permissions</dt><dd>Read workspace · Review file changes · Approve terminal commands</dd>
      </dl>}
    </section>}
    {workspaceCanBeRead && <section className="developer-workspace-context" aria-label="Execution environments">
      <strong>Execution environments</strong>
      <p>Each operation uses a fixed boundary. Only compatible, available environments can run it.</p>
      {environments.isLoading && <p role="status">Checking environments…</p>}
      {environments.isError && <p role="alert">{safeErrorMessage(environments.error)}</p>}
      <button type="button" disabled={environments.isFetching} onClick={() => void environments.refetch()}>Refresh environments</button>
      <ul>{environments.data?.environments.map(item => <li key={item.id}>
        <strong>{item.id.replaceAll('-', ' ')}</strong> · {item.available ? 'Available' : 'Unavailable'} · {item.reason}
        {item.operations.length > 0 && <span> · Operations: {item.operations.map(operation => operation.replaceAll('-', ' ')).join(', ')}</span>}
      </li>)}</ul>
    </section>}
    {workspaceCanBeRead && <section className="developer-checkpoints" aria-label="File checkpoints">
      <div><strong>File checkpoints</strong><p>Applied changes can be restored through a new reviewed patch. The saved file must still match the checkpoint.</p></div>
      <button type="button" disabled={checkpoints.isFetching} onClick={() => void checkpoints.refetch()}>Refresh checkpoints</button>
      {checkpoints.isLoading && <p role="status">Loading checkpoints…</p>}
      {checkpoints.isError && <p role="alert">{safeErrorMessage(checkpoints.error)}</p>}
      {checkpoints.data?.checkpoints.length === 0 && <p>No applied file changes for this task.</p>}
      {checkpoints.data && <ol>{checkpoints.data.checkpoints.map(item => <li key={item.id}>
        <strong>{item.path}</strong> · <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time>
        {taskState === 'running' && (item.operation === 'create' ? <>
          {removeCheckpoint === item.id ? <span role="group" aria-label={'Confirm removal of ' + item.path}>
            <span>Remove this created file if its identity and contents still match?</span>
            <button type="button" disabled={removeCreated.isPending} onClick={() => removeCreated.mutate(item.id)}>Confirm removal</button>
            <button type="button" disabled={removeCreated.isPending} onClick={() => setRemoveCheckpoint(null)}>Cancel</button>
          </span> : <button type="button" onClick={() => { removeCreated.reset(); setRemoveCheckpoint(item.id); }}>Review removal</button>}
        </> : <button type="button" disabled={restore.isPending} onClick={() => restore.mutate(item.id)}>Review restoration</button>)}
      </li>)}</ol>}
      {restore.isError && <p role="alert">{safeErrorMessage(restore.error)}</p>}
      {removeCreated.isError && <p role="alert">{safeErrorMessage(removeCreated.error)}</p>}
      {removeCreated.isSuccess && <p role="status">Created file removed after checking its identity and contents.</p>}
    </section>}

    {workspaceCanBeRead && <section className="developer-validation" aria-label="Workspace source validation">
      <div><strong>TypeScript validation</strong><p>Checks saved source files with fixed strict settings. Project scripts and configuration are not executed.</p></div>
      <button type="button" disabled={validation.isPending} onClick={() => validation.mutate('check')}>
        {validation.isPending ? 'Checking sources…' : 'Check saved sources'}</button>
      <button type="button" disabled={validation.isPending} onClick={() => validation.mutate('build')}>
        Build to memory</button>
      {validation.isPending && <button type="button" onClick={() => validationController.current?.abort()}>Cancel check</button>}
      {validation.isError && <p role="alert">{validationController.current?.signal.aborted ? 'Validation cancelled.' : safeErrorMessage(validation.error)}</p>}
      {validation.isSuccess && <div role="status">
        <p>{validation.data.filesChecked} files checked · {validation.data.diagnostics.length} diagnostics · {validation.data.durationMs} ms
          {validation.data.truncated ? ' · coverage is incomplete' : ''}</p>
        {validation.data.build && <div className="developer-build-results">
          <p>{validation.data.build.success ? 'In-memory build succeeded' : 'In-memory build did not complete'}
            {validation.data.build.truncated ? ' · output limit reached' : ''}{validation.data.truncated ? ' · source coverage incomplete' : ''}</p>
          {validation.data.build.outputs.length > 0 && <ul aria-label="In-memory build outputs">
            {validation.data.build.outputs.map(output => <li key={output.path}><strong>{output.path}</strong> · {formatBytes(output.bytes)} · SHA-256 <code>{output.sha256}</code></li>)}
          </ul>}
          <p>Outputs are hashed in memory and are not written to the workspace.</p>
        </div>}
        {validation.data.diagnostics.length > 0 && <ul>{validation.data.diagnostics.map((item, index) => <li key={index}>
          {item.path ? <button type="button" onClick={() => { setSelectedPath(item.path); setEditorMode('edit'); if (item.line) setRevealLocation(previous => nextEditorLocation(previous, item.path!, item.line!, item.column ?? 1)); }}>
            {item.path}{item.line ? ':' + item.line + ':' + (item.column ?? 1) : ''}</button> : 'Project'} · TS{item.code} · {item.message}
        </li>)}</ul>}
      </div>}
    </section>}
    {workspaceCanBeRead && <WorkspaceLintPanel key={JSON.stringify([projectId, taskId, projectScopeGeneration])}
      client={client} projectId={projectId} taskId={taskId!} describeError={safeErrorMessage}
      onRefreshEvidence={() => { void evidence.refetch(); }} onOpenLocation={(path, line, column) => {
        setSelectedPath(path); setEditorMode('edit');
        if (line) setRevealLocation(previous => nextEditorLocation(previous, path, line, column ?? 1));
      }} />}
    {workspaceCanBeRead && <section ref={testResultsSection} tabIndex={-1} className="developer-validation" aria-label="Isolated Node tests">
      <div><strong>Isolated Node tests</strong><p>Runs saved JavaScript and TypeScript tests in a local container without network access or host mounts. Self-contained TSX modules can use an explicit classic JSX factory and relative imports. Project scripts and dependencies are not installed. Requires the pinned runner image and Docker.</p></div>
      <form onSubmit={event => {
        event.preventDefault();
        if (testScope === 'selected' && parsedTestPaths.error) return;
        isolatedTests.mutate({ paths: testScope === 'selected' ? parsedTestPaths.paths : [], scopeKey: testScopeKey });
      }}>
        <fieldset disabled={isolatedTests.isPending}>
          <legend>Test scope</legend>
          <label><input type="radio" name="isolated-test-scope" checked={testScope === 'all'} onChange={() => setTestScope('all')} /> All captured tests</label>
          <label><input type="radio" name="isolated-test-scope" checked={testScope === 'selected'} onChange={() => setTestScope('selected')} /> Selected test files</label>
          {testScope === 'selected' && <div>
            <label htmlFor="isolated-test-paths">Workspace-relative test paths</label>
            <textarea id="isolated-test-paths" value={testPaths} onChange={event => setTestPaths(event.target.value)}
              rows={4} maxLength={4096} aria-describedby="isolated-test-path-help" aria-invalid={Boolean(testPaths && parsedTestPaths.error)} />
            <p id="isolated-test-path-help">Enter up to 16 exact .test or .spec file paths, one per line, including TSX. Selected runs cannot establish full-suite coverage.</p>
            {testPaths && parsedTestPaths.error && <p role="alert">{parsedTestPaths.error}</p>}
          </div>}
        </fieldset>
        <button type="submit" disabled={isolatedTests.isPending || (testScope === 'selected' && Boolean(parsedTestPaths.error)) ||
          !environments.data?.environments.some(item => item.id === 'container' && item.available)}>
          {isolatedTests.isPending ? 'Running tests…' : 'Run isolated tests'}</button>
      </form>
      {isolatedTests.isPending && <button type="button" onClick={() => testController.current?.abort()}>Cancel tests</button>}
      {isolatedTests.isError && testRequestIsCurrent && <p role="alert">{testController.current?.signal.aborted ? 'Test run cancelled.' : safeErrorMessage(isolatedTests.error)}</p>}
      {testResult && <div role="status">
        <p>{testResult.timedOut ? 'Tests timed out' : testResult.exitCode === 0 ? 'Tests passed' : 'Tests failed'}
          {' · '}{testResult.scope === 'selected' ? 'Selected files' : 'All captured tests'}
          {' · '}{testResult.tests} test files · {testResult.durationMs} ms
          {testResult.truncated || !testResult.complete ? ' · incomplete evidence' : ''}</p>
        {testResult.scope === 'selected' && <p>Selected runs do not establish full-suite coverage.</p>}
        {testResult.selectedPaths.length > 0 && <ul aria-label="Executed test paths">{testResult.selectedPaths.map(path => <li key={path}>{path}</li>)}</ul>}
        <p>Snapshot fingerprint <code>{testResult.snapshotFingerprint}</code></p>
        <p>TypeScript {testResult.compilerVersion} · Preparation <code>{testResult.preparationFingerprint}</code></p>
        <pre className="developer-test-output">{testResult.output || 'No output returned.'}</pre>
      </div>}
    </section>}
    {workspaceCanBeRead && <section className="developer-validation" aria-label="Independent workspace review">
      <div><strong>Independent workspace review</strong><p>Check saved sources and test files for security indicators and local module contract errors, then compare recorded verification results with current files.</p></div>
      <button type="button" disabled={independentReview.isPending} onClick={() => independentReview.mutate()}>
        {independentReview.isPending ? 'Reviewing sources…' : 'Review saved evidence'}</button>
      {independentReview.isPending && <button type="button" onClick={() => reviewController.current?.abort()}>Cancel review</button>}
      {independentReview.isError && <p role="alert">{reviewController.current?.signal.aborted ? 'Review cancelled.' : safeErrorMessage(independentReview.error)}</p>}
      {independentReview.data && <div role="status">
        <p>{independentReview.data.filesReviewed} of {independentReview.data.filesAvailable} captured files reviewed
          {independentReview.data.truncated ? ' · coverage incomplete' : ''} · {independentReview.data.findings.length} indicators</p>
        <p>{independentReview.data.limitation}</p>
        {independentReview.data.findings.length > 0 && <ul aria-label="Workspace review findings">{independentReview.data.findings.map(finding =>
          <li key={`${finding.path}:${finding.line}:${finding.rule}`}><button type="button" onClick={() => {
            setSelectedPath(finding.path); setEditorMode('edit');
            setRevealLocation(previous => nextEditorLocation(previous, finding.path, finding.line));
          }}>{finding.path}:{finding.line}</button> · {finding.rule.replaceAll('-', ' ')} · {finding.severity}
          {finding.severity === 'review' && <label> Review rationale
            <textarea maxLength={1000} minLength={20} value={reviewReasons[findingKey(finding)] ?? ''}
              onChange={event => setReviewReasons(previous => ({ ...previous, [findingKey(finding)]: event.target.value }))} />
          </label>}</li>)}</ul>}
        {independentReview.data.evidence.length > 0 && <ul aria-label="Independently checked evidence">{independentReview.data.evidence.map(entry =>
          <li key={entry.id}>{entry.kind} · {entry.success ? 'Passed' : 'Failed'} · {entry.complete ? 'Complete' : 'Incomplete'} · {entry.current ? 'Current' : 'Source changed'}</li>)}</ul>}
      </div>}
    </section>}
    {workspaceCanBeRead && <section className="developer-validation" aria-label="Verification history">
      <div><strong>Verification history</strong><p>Results are compared with the saved source snapshot when refreshed.</p></div>
      <button type="button" disabled={evidence.isFetching} onClick={() => void evidence.refetch()}>Refresh evidence</button>
      {evidence.isLoading && <p role="status">Loading verification history…</p>}
      {evidence.isError && <p role="alert">{safeErrorMessage(evidence.error)}</p>}
      {evidence.data?.entries.length === 0 && <p>No verification results have been recorded for this task.</p>}
      {evidence.data && evidence.data.entries.length > 0 && <ol aria-label="Recent verification results">
        {evidence.data.entries.map(entry => <li key={entry.id}>
          <strong>{entry.kind === 'check' ? 'TypeScript check' : entry.kind === 'lint' ? 'TypeScript lint' : entry.kind === 'build' ? 'In-memory build' : 'Isolated tests'}</strong>
          {' · '}{entry.success ? 'Passed' : 'Failed'}{' · '}{entry.complete ? 'Complete snapshot' : 'Incomplete coverage'}
          {' · '}{entry.current ? 'Source matches' : 'Source changed'}{' · '}<time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString()}</time>
          <details><summary>Evidence fingerprints</summary><p>Source <code>{entry.sourceFingerprint}</code></p>
            <p>Result <code>{entry.resultFingerprint}</code></p></details>
        </li>)}
      </ol>}
      {taskState === 'verifying' && <div>
        <p>Review the current sources, explain each review indicator, and select passing build and isolated test evidence. High-severity findings and incomplete reviews block completion.</p>
        <WorkspaceEvidenceSelection key={review?.reviewFingerprint ?? 'no-review'} entries={evidence.data?.entries ?? []}
          taskId={taskId!} review={review} disabled={verifyingEvidence || independentReview.isPending || independentReview.isError || evidence.isFetching || evidence.isError || !reviewReady}
          onVerify={async ids => {
          if (!reviewReady || !review) return;
          setVerifyingEvidence(true);
          const acknowledgment = { reviewFingerprint: review.reviewFingerprint, acknowledgments: reviewFindings.map(finding =>
            ({ path: finding.path, line: finding.line, rule: finding.rule, rationale: (reviewReasons[findingKey(finding)] ?? '').trim() })) };
          try { await onVerifyEvidence(ids, acknowledgment); }
          finally { setVerifyingEvidence(false); }
        }} />
      </div>}
    </section>}
    {workspaceCanBeRead && <WorkspaceGitPanel client={client} projectId={projectId} taskId={taskId}
      taskState={taskState} scopeGeneration={projectScopeGeneration} />}
    {taskId && Object.values(drafts).some(item => item.key === developerFileDraftKey(projectId, taskId, item.path)) && <section className="developer-workspace-context" aria-label="Unsaved file drafts">
      <strong>Unsaved file drafts</strong>
      <p>Drafts stay in this unlocked session. Submit each change for review or discard it when finished.</p>
      <ul>{Object.values(drafts).filter(item => item.key === developerFileDraftKey(projectId, taskId, item.path)).map(item => <li key={item.key}><button type="button" aria-label={`Open draft ${item.path}`}
        onClick={() => { setSelectedPath(item.path); setEditorMode('edit'); setPatchError(''); setRevealLocation(null); }}>
        {item.path}</button></li>)}</ul>
    </section>}
    {patchStatus && <p className="developer-diff-status" role="status">{patchStatus}</p>}
    {!taskId ? <div className="developer-files-empty"><h3>Select an engineering task</h3>
      <p>Choose a project task that has been run with a verified workspace folder to browse its files.</p></div>
      : <div className="developer-files-layout">
        <aside ref={browserElement} className="developer-file-browser" aria-label="Project file browser">
          <form className="developer-file-search" onSubmit={submitSearch} role="search">
            <label htmlFor="developer-file-search">Search project text files</label>
            <div><input id="developer-file-search" value={searchDraft} maxLength={200}
              onChange={event => setSearchDraft(event.target.value)} placeholder="Search files and contents" />
              <button type="submit" disabled={!searchDraft.trim()}>Search</button></div>
          </form>

          {submittedSearch && <section className="developer-file-search-results" aria-labelledby="developer-search-results-title">
            <div className="developer-file-list-heading"><h3 id="developer-search-results-title">Search results</h3>
              <button type="button" onClick={() => { setSubmittedSearch(''); setSearchDraft(''); }}>Clear</button></div>
            {searchQuery.isLoading && <p className="developer-file-state" role="status" aria-busy="true">Searching the task workspace…</p>}
            {searchQuery.isError && <div className="developer-file-state" role="alert"><p>{safeErrorMessage(searchQuery.error)}</p>
              <button type="button" onClick={() => void searchQuery.refetch()}>Retry search</button></div>}
            {searchQuery.data && <>
              {searchQuery.data.matches.length === 0 ? <p className="developer-file-state">No matching text in the scanned files.</p>
                : <ul className="developer-file-results">{searchQuery.data.matches.map((match, index) => <li key={match.path + ':' + match.line + ':' + index}>
                  <button type="button" aria-label={`Open ${match.path} at line ${match.line}`} onClick={() => openSearchMatch(match)}>
                    <strong>{match.path}</strong><span>Line {match.line}</span><code>{match.excerpt}</code>
                  </button></li>)}</ul>}
              <p className="developer-file-meta">Scanned {searchQuery.data.filesScanned} files · {formatBytes(searchQuery.data.bytesScanned)}
                {searchQuery.data.truncated ? ' · more results may exist' : ''}</p>
            </>}
          </section>}

          <div className="developer-file-list-heading"><h3>Files</h3>
            {taskState === 'running' && <button ref={newFileOpenButton} type="button" disabled={!!newFileDraft || newFileLimitReached} onClick={() => developerNewFileDrafts.open(newFileKey, directory)}>New file</button>}
            <button type="button" onClick={() => void directoryQuery.refetch()} disabled={directoryQuery.isFetching} aria-busy={directoryQuery.isFetching}>
              {directoryQuery.isFetching ? 'Refreshing…' : 'Refresh'}</button></div>
          {newFileLimitReached && !newFileDraft && <p role="status">The new-file draft limit is reached. Return to a task with a draft and submit or discard it.</p>}
          {newFileDraft && <form className="developer-workspace-context" onSubmit={event => void submitNewFile(event)} aria-label="Propose a new file">
            <strong>Propose a new file</strong><p>Target directory · {newFileDraft.directory || 'Workspace'}. The directory must already exist. This draft stays in its original directory.</p>
            <label htmlFor="new-workspace-file">File name</label><input ref={newFileInput} id="new-workspace-file" value={newFileDraft.name} maxLength={255} disabled={newFileDraft.submitting}
              onChange={event => developerNewFileDrafts.edit(newFileKey, { name: event.target.value })} placeholder="example.ts" required />
            <label htmlFor="new-workspace-content">File contents</label><textarea id="new-workspace-content" value={newFileDraft.content} disabled={newFileDraft.submitting}
              onChange={event => developerNewFileDrafts.edit(newFileKey, { content: event.target.value })} rows={8} />
            {newFileDraft.error && <p role="alert">{newFileDraft.error}</p>}
            <button type="submit" disabled={newFileDraft.submitting || !newFileDraft.name.trim() || taskState !== 'running'}>{newFileDraft.submitting ? 'Submitting…' : 'Submit for review'}</button>
            <button ref={newFileDiscardButton} type="button" disabled={newFileDraft.submitting} onClick={() => {
              setNewFileDiscardError(''); setNewFileDiscard({ key: newFileKey, draft: newFileDraft });
            }}>Discard new file draft</button>
            {newFileDiscard?.key === newFileKey && <div role="group" aria-label="Confirm new file draft discard"
              className="developer-file-confirm" onKeyDown={event => {
                if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); newFileRestoreFocus.current = true; setNewFileDiscard(null); }
              }}>
              <p>Discard this new file draft? This cannot be undone.</p>
              {newFileDiscard.draft !== newFileDraft && <p role="alert">The draft changed. Review it again before discarding.</p>}
              <button type="button" disabled={newFileDraft.submitting || newFileDiscard.draft !== newFileDraft} onClick={() => {
                if (developerNewFileDrafts.discardConfirmed(newFileDiscard.key, newFileDiscard.draft)) {
                  newFileRestoreFocus.current = true;
                  setNewFileDiscard(null); setNewFileDiscardError('');
                } else setNewFileDiscardError('The draft changed. Review it again before discarding.');
              }}>Confirm discard</button>{' '}
              <button ref={newFileCancelButton} type="button" onClick={() => {
                newFileRestoreFocus.current = true; setNewFileDiscard(null); setNewFileDiscardError('');
              }}>Keep draft</button>
              {newFileDiscardError && <p role="alert">{newFileDiscardError}</p>}
            </div>}
          </form>}
          <nav className="developer-file-breadcrumbs" aria-label="Current directory">
            <button type="button" aria-current={directory === '' ? 'location' : undefined} onClick={event => navigateDirectory('', event.currentTarget, directory.split('/')[0])}>Workspace</button>
            {segments.map((segment, index) => {
              const path = segments.slice(0, index + 1).join('/');
              return <span key={path}><span aria-hidden="true">/</span><button type="button" aria-current={directory === path ? 'location' : undefined}
                onClick={event => navigateDirectory(path, event.currentTarget, directory.slice(0, path.length + 1) + (directory.slice(path.length + 1).split('/')[0] ?? ''))}>{segment}</button></span>;
            })}
          </nav>
          {directoryQuery.isLoading && <p className="developer-file-state" role="status" aria-busy="true">Loading workspace files…</p>}
          {directoryQuery.isError && <div ref={directoryErrorElement} tabIndex={-1} className="developer-file-state" role="alert"><p>{safeErrorMessage(directoryQuery.error)}</p>
            <button type="button" onClick={() => void directoryQuery.refetch()}>Retry file list</button></div>}
          {directoryQuery.data && <>
            {directoryQuery.data.path && <button type="button" className="developer-file-up" onClick={event => {
              navigateDirectory(segments.slice(0, -1).join('/'), event.currentTarget, directory);
            }}>← Parent folder</button>}
            {directoryQuery.data.entries.length === 0 ? <p className="developer-file-state">This folder is empty.</p>
              : <ul className="developer-file-list">{directoryQuery.data.entries.map(entry => <li key={entry.path}>
                <button type="button" data-workspace-path={entry.path} className={selectedPath === entry.path ? 'selected' : ''}
                  aria-current={selectedPath === entry.path ? 'page' : undefined}
                  aria-label={entry.kind === 'directory' ? 'Open folder ' + entry.name : 'Open file ' + entry.name}
                  onClick={event => {
                    if (entry.kind === 'directory') navigateDirectory(entry.path, event.currentTarget);
                    else openBrowserFile(entry.path, event.currentTarget);
                  }}>
                  <span aria-hidden="true" className={'developer-file-icon ' + entry.kind}>{entry.kind === 'directory' ? '▸' : '·'}</span>
                  <span className="developer-file-name">{entry.name}</span>
                  {entry.kind === 'file' && <small>{formatBytes(entry.size)}</small>}
                </button></li>)}</ul>}
            {directoryQuery.data.truncated && <p className="developer-file-meta">Showing the first {directoryQuery.data.entries.length} safe entries.</p>}
          </>}
        </aside>

        <section className="developer-file-editor" aria-labelledby="developer-file-editor-title">
          <header className="developer-file-editor-heading">
            <div><h3 ref={editorHeading} tabIndex={-1} id="developer-file-editor-title">{file?.path ?? selectedPath ?? 'File preview'}</h3>
              {file && <p>{formatBytes(file.bytes)} · SHA-256 {file.sha256.slice(0, 12)}</p>}</div>
            {file && <div className="developer-file-editor-actions">
              {changed && <button type="button" className="developer-file-quiet-button" onClick={event => requestDraftConfirm('discard', event.currentTarget)}>Discard draft</button>}
              <button type="button" className="developer-file-quiet-button" disabled={fileQuery.isFetching}
                onClick={event => changed ? requestDraftConfirm('reload', event.currentTarget) : void reloadFile()}>
                {fileQuery.isFetching ? 'Reloading…' : 'Reload file'}</button>
            </div>}
          </header>
          {!selectedPath && <p className="developer-file-editor-empty">Select a text file to inspect or edit a local draft.</p>}
          {selectedPath && fileQuery.isLoading && <p className="developer-file-state" role="status" aria-busy="true">Opening a bounded text preview…</p>}
          {selectedPath && fileQuery.isError && <div ref={fileErrorElement} tabIndex={-1} className="developer-file-state" role="alert"><p>{safeErrorMessage(fileQuery.error)}</p>
            <button type="button" onClick={() => void fileQuery.refetch()}>Retry opening file</button></div>}
          {file && <>
            {parseSelectedTestPaths(file.path).paths[0] === file.path && <section className="developer-workspace-context" aria-label="Run saved test file">
              <button type="button" disabled={isolatedTests.isPending || !environments.data?.environments.some(item => item.id === 'container' && item.available)}
                onClick={() => {
                  setTestScope('selected'); setTestPaths(file.path);
                  isolatedTests.mutate({ paths: [file.path], scopeKey: testScopeKey });
                  testResultsSection.current?.focus();
                }}>Run this saved test</button>
              <p>Runs the saved workspace version in the isolated container. Results appear under Isolated Node tests.</p>
            </section>}
            {/\.html?$/iu.test(file.path) && <section className="developer-html-preview" aria-label="Local HTML preview">
              <h4>Local HTML preview</h4>
              <p>Runs the saved file in an isolated frame. Network requests and forms are blocked. The frame can navigate itself. Avoid entering sensitive information.</p>
              {preview?.path === file.path ? <>
                <button type="button" onClick={() => setPreview(null)}>Close preview</button>
                <iframe title={'Preview of ' + file.path} sandbox="allow-scripts" referrerPolicy="no-referrer" src={preview.url} />
              </> : <button type="button" disabled={previewMutation.isPending || file.bytes > 20_000} onClick={() => previewMutation.mutate(file.path)}>Run saved HTML preview</button>}
              {previewMutation.isError && <p role="alert">{safeErrorMessage(previewMutation.error)}</p>}
              {file.bytes > 20_000 && <p>Preview supports files up to 20 KB.</p>}
            </section>}
            <div className="developer-file-modes" role="group" aria-label="File view">
              <button type="button" aria-pressed={editorMode === 'edit'} onClick={() => setEditorMode('edit')}>Editor</button>
              <button type="button" aria-pressed={editorMode === 'diff'} onClick={() => setEditorMode('diff')}>Compare draft{changed ? ' · modified' : ''}</button>
              <button type="button" aria-pressed={editorMode === 'git'} onClick={() => setEditorMode('git')}>Git diff</button>
            </div>
            <div className="developer-monaco-shell">
              <Suspense fallback={<div className="developer-monaco-loading" role="status">Loading the local code editor…</div>}>
                {editorMode === 'git' ? gitDiffQuery.isLoading ? <p role="status">Loading the Git comparison…</p>
                  : gitDiffQuery.isError ? <div role="alert"><p>{safeErrorMessage(gitDiffQuery.error)}</p>
                    <button type="button" onClick={() => void gitDiffQuery.refetch()}>Retry Git diff</button></div>
                  : gitDiffQuery.data ? <div className="developer-git-diff">
                    <p className="developer-diff-status">{gitDiffQuery.data.tracked ? 'Committed HEAD compared with the saved workspace file' : 'Untracked file compared with an empty original'}</p>
                    <MonacoDiffView path={file.path} original={gitDiffQuery.data.original} modified={gitDiffQuery.data.modified} />
                  </div> : null
                  : editorMode === 'diff' && currentDraft
                  ? <MonacoDiffView path={file.path} original={currentDraft.originalText} modified={currentDraft.text} />
                  : <MonacoEditorView path={file.path} value={editorValue} revealLocation={revealLocation?.path === file.path ? revealLocation : null} readOnly={taskState !== 'running' || draftLimitReached} onChange={text => {
                    developerFileDraftStore.edit({ key: fileKey, path: file.path, text: file.text,
                      originalText: file.text, originalSha256: file.sha256 }, text); setPatchError('');
                  }} />}
              </Suspense>
            </div>
            {editorMode === 'edit' && revealLocation?.path === file.path && <p className="developer-diff-status" role="status">
              Requested editor location · {file.path}:{revealLocation.line}:{revealLocation.column}
            </p>}
            {staleDraft && <p className="developer-file-warning" role="alert">The workspace file changed after this draft was opened. Preview a rebase or review the latest version before submitting.</p>}
            {staleDraft && currentDraft && taskState === 'running' && <section aria-label="Rebase file draft">
              <button type="button" disabled={patchBusy || fileQuery.isFetching} onClick={() => {
                const merged = rebaseDeveloperFileDraft(currentDraft.originalText, currentDraft.text, file.text);
                setRebaseError(merged === null ? 'Changes overlap or cannot be merged safely. Your draft is preserved for manual review.' : '');
                setRebasePreview(merged === null ? null : { draft: currentDraft, saved: { text: file.text, sha256: file.sha256 }, merged });
              }}>Preview non-overlapping rebase</button>{' '}
              <button type="button" disabled={patchBusy || fileQuery.isFetching} onClick={() => {
                setRebaseError('');
                setRebasePreview({ draft: currentDraft, saved: { text: file.text, sha256: file.sha256 }, merged: currentDraft.text, manual: true });
              }}>Review draft against saved file</button>
              {rebaseError && <p role="alert">{rebaseError}</p>}
              {rebasePreview && rebasePreview.draft === currentDraft && rebasePreview.saved.sha256 === file.sha256 && <>
                <p role="status">{rebasePreview.manual ? 'Manual comparison. Review the saved changes and edit your draft if needed before accepting.' :
                  'Review the combined draft before accepting.'} The saved file remains unchanged.</p>
                <div className="developer-monaco-shell"><Suspense fallback={<p role="status">Loading comparison…</p>}>
                  <MonacoDiffView path={file.path} original={rebasePreview.saved.text} modified={rebasePreview.merged} />
                </Suspense></div>
                {rebasePreview.manual && <label>Combined draft
                  <textarea value={rebasePreview.merged} rows={8} onChange={event => setRebasePreview({ ...rebasePreview, merged: event.target.value })} />
                </label>}
                <button type="button" disabled={patchBusy || new TextEncoder().encode(rebasePreview.merged).byteLength > 65_536 || rebasePreview.merged.includes('\0')} onClick={() => {
                  if (!developerFileDraftStore.rebase(fileKey, rebasePreview.draft, rebasePreview.saved, rebasePreview.merged)) {
                    setRebaseError('The draft changed. Preview the rebase again.');
                  }
                  setRebasePreview(null);
                }}>Accept rebased draft</button>{' '}
                <button type="button" onClick={() => setRebasePreview(null)}>Cancel rebase</button>
              </>}
            </section>}
            {draftLimitReached && <p className="developer-file-warning" role="status">The draft limit is reached. Submit or discard an existing draft before editing another file.</p>}
            <div className="developer-file-footer">
              <p className={changed ? 'changed' : ''} role="status" aria-live="polite">
                {changed ? 'Unsaved local draft · ' + formatBytes(draftBytes) : 'Saved workspace version · ' + formatBytes(file.bytes)}
                {taskState !== 'running' ? ' · editor is read only until the task is running' : ''}
              </p>
              <button type="button" onClick={() => void createPatch()} disabled={!changed || staleDraft || taskState !== 'running' || draftTooLarge || patchBusy}
                aria-busy={patchBusy}>
                {patchBusy ? 'Submitting for review…' : 'Submit reviewed change'}</button>
            </div>
            {draftTooLarge && <p className="developer-file-warning" role="alert">The edited file exceeds the 64 KiB limit and cannot be submitted as a patch.</p>}
            {patchError && <p className="developer-file-warning" role="alert">{patchError}</p>}
            {draftConfirm && draftConfirm.key === fileKey && <div ref={draftConfirmGroup} className="developer-file-confirm" role="group"
              aria-label={draftConfirm.action === 'reload' ? 'Discard draft and reload file' : 'Discard file draft'}
              onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeDraftConfirm(); } }}>
              <p>{draftConfirm.action === 'reload' ? 'Reload the workspace version and discard this unsaved draft?' : 'Discard this unsaved draft? This cannot be undone.'}</p>
              {currentDraft?.text !== draftConfirm.text && <p role="alert">The draft changed after this confirmation opened. Keep the draft and review it again.</p>}
              <button type="button" disabled={fileQuery.isFetching || currentDraft?.text !== draftConfirm.text} onClick={() => {
                if (draftConfirm.action === 'reload') void reloadFile(draftConfirm);
                else { developerFileDraftStore.discard(draftConfirm.key, draftConfirm.text); setPatchError(''); closeDraftConfirm(); }
              }}>{draftConfirm.action === 'reload' ? 'Discard and reload' : 'Confirm discard'}</button>
              <button ref={cancelDraftConfirm} type="button" className="developer-file-quiet-button" onClick={closeDraftConfirm}>Keep draft</button>
            </div>}
          </>}
        </section>
      </div>}
  </section>;
}
