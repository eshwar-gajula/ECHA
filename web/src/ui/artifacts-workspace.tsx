import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownToLine, Eye, FileDown, FileText, History, Pencil, Redo2, RefreshCw, RotateCcw, Save, Trash2, Undo2 } from 'lucide-react';
import { ApiError, createApi, MAX_PROJECT_ARTIFACT_BYTES, type ProjectArtifact } from '../api';
import { projectArtifactQueryOptions, projectArtifactVersionQueryOptions, projectArtifactVersionsQueryOptions, projectArtifactsQueryOptions, queryKeys } from '../query';
import { Button } from './button';
import { diffArtifactLines } from './artifact-diff';
import { mergeArtifactDraft } from './artifact-merge';
import { artifactSwitchAction } from './artifact-switch';
import { ArtifactLibrarySearch } from './artifact-library-search';
import { ArtifactVerification } from './artifact-verification';
import { ArtifactSecretScanPanel } from './artifact-secret-scan';
import { LocalImageTransformPanel } from './local-image-transform';
import { LocalImageComparePanel } from './local-image-compare';
import { LocalImageGeneration } from './local-image-generation';
import { LocalImageEdit } from './local-image-edit';
import { ProjectImageLibrary } from './project-image-library';
import { ArtifactChart } from './artifact-chart';
import { ArtifactDiagram } from './artifact-diagram';
import { LocalDatasetProfiler } from './local-dataset-profile';
import { ArtifactDocumentCreate } from './artifact-document-create';

type ApiClient = ReturnType<typeof createApi>;
type ArtifactDraftBase = Pick<ProjectArtifact, 'projectId' | 'id' | 'version' | 'sha256' | 'content'>;
type ArtifactScope = { projectId: string | null; artifactId: string | null };
const MarkdownRenderer = lazy(() => import('./markdown-view').then(module => ({ default: module.MarkdownRenderer })));

function artifactDraftBase(artifact: ProjectArtifact): ArtifactDraftBase {
  return { projectId: artifact.projectId, id: artifact.id, version: artifact.version, sha256: artifact.sha256, content: artifact.content };
}

type Props = {
  client: ApiClient | null;
  projectId: string | null;
  initialArtifactId?: string | null;
};

function artifactMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'PROJECT_ARTIFACT_VERSION_CONFLICT') return 'A newer revision was saved elsewhere. Your draft is still here; reload the latest version or compare it before saving again.';
    if (error.code === 'PROJECT_ARTIFACT_NOT_FOUND' || error.code === 'PROJECT_ARTIFACT_VERSION_NOT_FOUND') return 'This artifact is no longer available in the current project. Refresh the list to continue.';
    if (error.code === 'PROJECT_ARTIFACT_DOCX_LIMIT_EXCEEDED') return 'This revision exceeds the safe size or complexity limit for Word export.';
    if (error.code === 'PROJECT_ARTIFACT_XLSX_LIMIT_EXCEEDED') return 'This revision exceeds the safe size or complexity limit for spreadsheet export.';
    if (error.code === 'PROJECT_ARTIFACT_PPTX_LIMIT_EXCEEDED') return 'This revision exceeds the safe size or complexity limit for PowerPoint export.';
    if (error.code === 'PROJECT_ARTIFACT_PDF_LIMIT_EXCEEDED') return 'This revision exceeds the safe size or page limit for PDF export.';
    if (error.code === 'PROJECT_ARTIFACT_CONTENT_INVALID') return 'This document is larger than the 256 KB editing limit.';
    if (error.status === 413) return 'This document is larger than the 256 KB editing limit.';
    if (error.status === 409) return 'This save could not be applied because the artifact changed. Your draft is still available.';
  }
  return 'The artifact action could not be completed. Check the connection and try again.';
}

function formatArtifactDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? 'Date unavailable' : new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium', timeStyle: 'short'
  }).format(date);
}

function artifactQueryKeys(projectId: string, artifactId: string) {
  return {
    detail: queryKeys.artifact(projectId, artifactId),
    versions: queryKeys.artifactVersions(projectId, artifactId)
  };
}

export function ArtifactsWorkspace({ client, projectId, initialArtifactId = null }: Props) {
  const queryClient = useQueryClient();
  const authoredKeys = useRef(new Map<string, string>());
  async function saveAuthored(project: string, kind: 'chart' | 'diagram', data: unknown, signal: AbortSignal) {
    if (!client || project !== projectId) throw new Error('ECHA_PROJECT_CHANGED');
    const fingerprint = JSON.stringify([project, kind, data]);
    let key = authoredKeys.current.get(fingerprint);
    if (!key) {
      key = crypto.randomUUID();
      // Keep recent retry keys bounded to the current authoring sessions.
      if (authoredKeys.current.size >= 20) authoredKeys.current.delete(authoredKeys.current.keys().next().value!);
      authoredKeys.current.set(fingerprint, key);
    }
    const result = await client.createAuthoredArtifact(project, kind, data, key, signal);
    if (result.artifact.projectId !== project || result.artifact.conversationId !== null || result.artifact.sourceMessageId !== null)
      throw new Error('ECHA_ARTIFACT_SCOPE_INVALID');
    await queryClient.invalidateQueries({ queryKey: queryKeys.artifacts(project) });
  }
  async function createDocument(title: string, content: string, key: string, signal: AbortSignal): Promise<ProjectArtifact> {
    if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
    const { artifact } = await client.createAuthoredArtifact(projectId, 'document', { title, content }, key, signal);
    if (artifact.projectId !== projectId || artifact.conversationId !== null || artifact.sourceMessageId !== null) {
      throw new Error('ECHA_ARTIFACT_SCOPE_INVALID');
    }
    void queryClient.invalidateQueries({ queryKey: queryKeys.artifacts(projectId) });
    return artifact;
  }
  const imageGenerationStatus = useQuery({
    queryKey: ['projects', projectId, 'local-image-generation-status'],
    queryFn: ({ signal }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.localImageGenerationStatus(projectId, signal);
    },
    enabled: Boolean(client && projectId),
    staleTime: 30_000
  });
  const imageEditStatus = useQuery({
    queryKey: ['projects', projectId, 'local-image-edit-status'],
    queryFn: ({ signal }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.localImageEditStatus(projectId, signal);
    },
    enabled: Boolean(client && projectId),
    staleTime: 30_000
  });
  const previousProjectIdRef = useRef(projectId);
  const initialHeading = useRef<HTMLHeadingElement>(null);
  const initialFocusHandled = useRef(false);
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | null>(initialArtifactId);
  const [searchedArtifact, setSearchedArtifact] = useState<import('../api').ProjectArtifactMetadata | null>(null);
  const pendingSearchArtifact = useRef<import('../api').ProjectArtifactMetadata | null>(null);
  const [selectedHistoryVersion, setSelectedHistoryVersion] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const [draftBase, setDraftBase] = useState<ArtifactDraftBase | null>(null);
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [redoStack, setRedoStack] = useState<string[]>([]);
  const [showPreview, setShowPreview] = useState(true);
  const [busy, setBusy] = useState<'save' | 'download' | 'pdf-export' | 'docx-export' | 'xlsx-export' | 'pptx-export' | 'remove' | 'refresh' | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [switchTarget, setSwitchTarget] = useState<string | null>(null);
  const [hasConflict, setHasConflict] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const draftBaseRef = useRef<ArtifactDraftBase | null>(null);
  const scopeRef = useRef<ArtifactScope>({ projectId, artifactId: null });
  const operationRef = useRef<symbol | null>(null);
  const markdownExportControllerRef = useRef<AbortController | null>(null);
  const pdfExportControllerRef = useRef<AbortController | null>(null);
  const docxExportControllerRef = useRef<AbortController | null>(null);
  const xlsxExportControllerRef = useRef<AbortController | null>(null);
  const pptxExportControllerRef = useRef<AbortController | null>(null);
  const removeButtonRef = useRef<HTMLButtonElement>(null);
  const confirmRemoveRef = useRef<HTMLButtonElement>(null);
  const wasConfirmingRemovalRef = useRef(false);
  const switchHeading = useRef<HTMLHeadingElement>(null);
  const switchTrigger = useRef<HTMLButtonElement | null>(null);
  const switchFocusTarget = useRef<string | null>(null);

  const artifactsQuery = useQuery(projectArtifactsQueryOptions(client, projectId));
  const recentArtifacts = artifactsQuery.data?.artifacts ?? [];
  const artifacts = searchedArtifact?.projectId === projectId && !recentArtifacts.some(item => item.id === searchedArtifact.id)
    ? [searchedArtifact, ...recentArtifacts] : recentArtifacts;
  const activeArtifactId = artifacts.some(item => item.id === selectedArtifactId)
    ? selectedArtifactId : artifacts[0]?.id ?? null;
  const activeArtifact = artifacts.find(item => item.id === activeArtifactId) ?? null;
  const artifactQuery = useQuery(projectArtifactQueryOptions(client, projectId, activeArtifactId));
  const queriedArtifact = artifactQuery.data?.artifact ?? null;
  const artifact = queriedArtifact?.projectId === projectId && queriedArtifact.id === activeArtifactId ? queriedArtifact : null;
  useEffect(() => {
    if (!initialFocusHandled.current && initialArtifactId && artifact?.id === initialArtifactId && initialHeading.current) {
      initialFocusHandled.current = true;
      initialHeading.current.focus();
    }
  });
  const scope: ArtifactScope = { projectId, artifactId: activeArtifactId };
  scopeRef.current = scope;
  const versionsQuery = useQuery(projectArtifactVersionsQueryOptions(client, projectId, activeArtifactId));
  const versions = versionsQuery.data?.versions ?? [];
  const historyVersion = selectedHistoryVersion !== null && selectedHistoryVersion !== artifact?.version
    ? selectedHistoryVersion : null;
  const historyQuery = useQuery(projectArtifactVersionQueryOptions(client, projectId, activeArtifactId, historyVersion));
  const historicalArtifact = historyQuery.data?.artifact ?? null;
  const draftBaseMatchesArtifact = artifact !== null && draftBase?.projectId === projectId && draftBase.id === artifact.id;
  const isDirty = draftBaseMatchesArtifact && draft !== draftBase.content;
  const draftBytes = useMemo(() => new TextEncoder().encode(draft).byteLength, [draft]);
  const diff = useMemo(() => historicalArtifact && artifact
    ? diffArtifactLines(historicalArtifact.content, artifact.content) : null,
  [historicalArtifact?.content, artifact?.content]);
  const draftConflictDiff = useMemo(() => hasConflict && artifact
    ? diffArtifactLines(artifact.content, draft) : null,
  [hasConflict, artifact?.content, draft]);
  const mergedDraft = useMemo(() => hasConflict && artifact && draftBase
    ? mergeArtifactDraft(draftBase.content, draft, artifact.content) : null,
  [hasConflict, artifact?.content, draftBase, draft]);

  const setDraftBaseFor = (next: ProjectArtifact | null) => {
    const base = next ? artifactDraftBase(next) : null;
    draftBaseRef.current = base;
    setDraftBase(base);
  };

  const writeDraft = (next: string) => {
    draftRef.current = next;
    setDraft(next);
  };

  const isScopeCurrent = (target: ArtifactScope) =>
    scopeRef.current.projectId === target.projectId && scopeRef.current.artifactId === target.artifactId;

  const finishOperation = (token: symbol) => {
    if (operationRef.current !== token) return;
    operationRef.current = null;
    setBusy(null);
  };

  useEffect(() => {
    if (previousProjectIdRef.current === projectId) return;
    previousProjectIdRef.current = projectId;
    pdfExportControllerRef.current?.abort();
    docxExportControllerRef.current?.abort();
    xlsxExportControllerRef.current?.abort();
    pptxExportControllerRef.current?.abort();
    operationRef.current = null;
    setBusy(null);
    setSelectedArtifactId(null);
    setSearchedArtifact(null);
    pendingSearchArtifact.current = null;
    setSelectedHistoryVersion(null);
    writeDraft('');
    setDraftBaseFor(null);
    setUndoStack([]);
    setRedoStack([]);
    setStatus('');
    setError('');
    setHasConflict(false);
    setSwitchTarget(null);
    switchTrigger.current = null;
    switchFocusTarget.current = null;
  }, [projectId]);

  useEffect(() => () => {
    markdownExportControllerRef.current?.abort();
    pdfExportControllerRef.current?.abort();
    docxExportControllerRef.current?.abort();
    xlsxExportControllerRef.current?.abort();
    pptxExportControllerRef.current?.abort();
  }, [projectId, activeArtifactId]);

  useEffect(() => {
    if (!artifact || !projectId) return;
    const currentBase = draftBaseRef.current;
    const sameArtifact = currentBase?.projectId === projectId && currentBase.id === artifact.id;
    if (!currentBase || !sameArtifact) {
      setDraftBaseFor(artifact);
      writeDraft(artifact.content);
      setUndoStack([]);
      setRedoStack([]);
      setSelectedHistoryVersion(null);
      setConfirmRemove(false);
      setStatus('');
      setError('');
      setHasConflict(false);
      return;
    }
    if (currentBase.version === artifact.version && currentBase.sha256 === artifact.sha256) return;
    if (draftRef.current === currentBase.content) {
      setDraftBaseFor(artifact);
      writeDraft(artifact.content);
      setUndoStack([]);
      setRedoStack([]);
      setHasConflict(false);
      setStatus(`Loaded revision ${artifact.version}.`);
    } else {
      setHasConflict(true);
      setStatus(`Revision ${artifact.version} was saved elsewhere. Your draft is preserved for comparison.`);
      setError('');
    }
  }, [projectId, artifact?.id, artifact?.version, artifact?.sha256]);

  useEffect(() => {
    if (confirmRemove) confirmRemoveRef.current?.focus();
    else if (wasConfirmingRemovalRef.current) removeButtonRef.current?.focus();
    wasConfirmingRemovalRef.current = confirmRemove;
  }, [confirmRemove]);

  useEffect(() => {
    if (switchTarget) { switchHeading.current?.focus(); return; }
    if (switchFocusTarget.current) {
      const target = document.getElementById(`artifact-select-${switchFocusTarget.current}`);
      switchFocusTarget.current = null;
      target?.focus();
    } else if (switchTrigger.current) {
      switchTrigger.current.focus(); switchTrigger.current = null;
    }
  }, [switchTarget]);

  function requestArtifactSwitch(id: string, trigger: HTMLButtonElement, searched: import('../api').ProjectArtifactMetadata | null = null) {
    const action = artifactSwitchAction(activeArtifactId, id, busy !== null, isDirty, hasConflict);
    if (action === 'ignore') return;
    pendingSearchArtifact.current = searched;
    if (action === 'confirm') { switchTrigger.current = trigger; setSwitchTarget(id); return; }
    setSearchedArtifact(searched);
    setSelectedArtifactId(id); setConfirmRemove(false);
  }

  function confirmArtifactSwitch() {
    if (!switchTarget || busy || (!artifacts.some(item => item.id === switchTarget) && pendingSearchArtifact.current?.id !== switchTarget)) return;
    setSearchedArtifact(pendingSearchArtifact.current);
    switchFocusTarget.current = switchTarget;
    switchTrigger.current = null;
    setSelectedArtifactId(switchTarget); setConfirmRemove(false); setSwitchTarget(null);
  }

  const changeDraft = (next: string) => {
    setUndoStack(current => [...current.slice(-39), draftRef.current]);
    setRedoStack([]);
    writeDraft(next);
    setStatus('');
    setError('');
  };

  const saveDraft = async () => {
    if (!client || !projectId || !artifact || !draftBaseMatchesArtifact || !draftBase || !isDirty || busy) return;
    if (!draft.trim()) { setError('An artifact must contain at least one visible character.'); return; }
    if (draftBytes > MAX_PROJECT_ARTIFACT_BYTES) { setError('This document is larger than the 256 KB editing limit.'); return; }
    const actionScope: ArtifactScope = { projectId, artifactId: artifact.id };
    const actionBase = draftBase;
    const actionDraft = draft;
    const actionKeys = artifactQueryKeys(projectId, artifact.id);
    const token = Symbol('artifact-save');
    operationRef.current = token;
    setBusy('save');
    setStatus('Saving a new revision…');
    setError('');
    try {
      const result = await client.saveProjectArtifactVersion(actionScope.projectId!, actionScope.artifactId!, {
        content: actionDraft, expectedVersion: actionBase.version, expectedSha256: actionBase.sha256
      }, crypto.randomUUID());
      queryClient.setQueryData(actionKeys.detail, { artifact: result.artifact });
      if (!isScopeCurrent(actionScope)) return;
      setDraftBaseFor(result.artifact);
      writeDraft(result.artifact.content);
      setUndoStack([]);
      setRedoStack([]);
      setSelectedHistoryVersion(null);
      setHasConflict(false);
      setStatus(`Revision ${result.artifact.version} is saved.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.artifacts(actionScope.projectId!) }),
        queryClient.invalidateQueries({ queryKey: ['artifact-library-search', actionScope.projectId!] }),
        queryClient.invalidateQueries({ queryKey: actionKeys.versions })
      ]);
    } catch (problem) {
      if (!isScopeCurrent(actionScope)) return;
      if (problem instanceof ApiError && problem.code === 'PROJECT_ARTIFACT_VERSION_CONFLICT') {
        setError('');
        setStatus('A newer revision was saved. Loading it while keeping your draft…');
        try {
          const latest = await client.getProjectArtifact(actionScope.projectId!, actionScope.artifactId!);
          queryClient.setQueryData(actionKeys.detail, latest);
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: queryKeys.artifacts(actionScope.projectId!) }),
            queryClient.invalidateQueries({ queryKey: actionKeys.versions })
          ]);
          if (!isScopeCurrent(actionScope)) return;
          setHasConflict(true);
          setStatus(`Revision ${latest.artifact.version} is now the latest. Your draft is preserved below for comparison.`);
        } catch (latestProblem) {
          if (!isScopeCurrent(actionScope)) return;
          setStatus('');
          setError(artifactMessage(latestProblem));
        }
      } else {
        setStatus('');
        setError(artifactMessage(problem));
      }
    } finally { finishOperation(token); }
  };

  const checkForUpdates = async () => {
    if (!client || !projectId || !activeArtifactId || busy) return;
    const actionScope: ArtifactScope = { projectId, artifactId: activeArtifactId };
    const actionKeys = artifactQueryKeys(projectId, activeArtifactId);
    const token = Symbol('artifact-refresh');
    operationRef.current = token;
    setBusy('refresh');
    setError('');
    setStatus('Checking for newer revisions…');
    try {
      const latest = await client.getProjectArtifact(actionScope.projectId!, actionScope.artifactId!);
      queryClient.setQueryData(actionKeys.detail, latest);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.artifacts(actionScope.projectId!) }),
        queryClient.invalidateQueries({ queryKey: actionKeys.versions })
      ]);
      if (!isScopeCurrent(actionScope)) return;
      if (latest.artifact.version === draftBaseRef.current?.version && latest.artifact.sha256 === draftBaseRef.current.sha256) {
        setStatus('This is the latest saved revision.');
      }
    } catch (problem) {
      if (!isScopeCurrent(actionScope)) return;
      setStatus('');
      setError(artifactMessage(problem));
    } finally { finishOperation(token); }
  };

  const downloadArtifact = async () => {
    if (!client || !projectId || !artifact || busy) return;
    const version = historyVersion ?? artifact.version;
    const actionScope: ArtifactScope = { projectId, artifactId: artifact.id };
    const token = Symbol('artifact-download');
    const controller = new AbortController();
    markdownExportControllerRef.current = controller;
    operationRef.current = token;
    setBusy('download');
    setError('');
    setStatus(`Preparing Markdown for revision ${version}…`);
    try {
      const { blob, fileName } = await client.downloadProjectArtifactMarkdown(projectId, artifact.id, version, controller.signal);
      if (!isScopeCurrent(actionScope) || controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      setStatus(`Revision ${version} Markdown download started.`);
    } catch (problem) {
      if (!isScopeCurrent(actionScope)) return;
      if (controller.signal.aborted) { setStatus('Markdown export cancelled.'); return; }
      setStatus('');
      setError(artifactMessage(problem));
    } finally { finishOperation(token); }
  };

  const exportArtifactPdf = async () => {
    if (!client || !projectId || !artifact || busy) return;
    const actionScope: ArtifactScope = { projectId, artifactId: artifact.id };
    const version = historyVersion ?? artifact.version;
    const token = Symbol('artifact-pdf-export');
    const controller = new AbortController();
    operationRef.current = token;
    pdfExportControllerRef.current = controller;
    setBusy('pdf-export');
    setError('');
    setStatus(`Preparing PDF for revision ${version}…`);
    try {
      const { blob, fileName } = await client.downloadProjectArtifactPdf(projectId, artifact.id, version, controller.signal);
      if (!isScopeCurrent(actionScope) || controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      setStatus(`Revision ${version} PDF download started.`);
    } catch (problem) {
      if (!isScopeCurrent(actionScope)) return;
      if (controller.signal.aborted) {
        setError('');
        setStatus('PDF export cancelled.');
      } else {
        setStatus('');
        setError(artifactMessage(problem));
      }
    } finally {
      if (pdfExportControllerRef.current === controller) pdfExportControllerRef.current = null;
      finishOperation(token);
    }
  };

  const exportArtifactDocx = async () => {
    if (!client || !projectId || !artifact || busy) return;
    const actionScope: ArtifactScope = { projectId, artifactId: artifact.id };
    const version = historyVersion ?? artifact.version;
    const token = Symbol('artifact-docx-export');
    const controller = new AbortController();
    operationRef.current = token;
    docxExportControllerRef.current = controller;
    setBusy('docx-export');
    setError('');
    setStatus(`Preparing DOCX for revision ${version}…`);
    try {
      const { blob, fileName } = await client.downloadProjectArtifactDocx(projectId, artifact.id, version, controller.signal);
      if (!isScopeCurrent(actionScope) || controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      setStatus(`Revision ${version} DOCX download started.`);
    } catch (problem) {
      if (!isScopeCurrent(actionScope)) return;
      if (controller.signal.aborted) {
        setError('');
        setStatus('DOCX export cancelled.');
      } else {
        setStatus('');
        setError(artifactMessage(problem));
      }
    } finally {
      if (docxExportControllerRef.current === controller) docxExportControllerRef.current = null;
      finishOperation(token);
    }
  };

  const exportArtifactXlsx = async () => {
    if (!client || !projectId || !artifact || busy) return;
    const actionScope: ArtifactScope = { projectId, artifactId: artifact.id };
    const version = historyVersion ?? artifact.version;
    const token = Symbol('artifact-xlsx-export');
    const controller = new AbortController();
    operationRef.current = token;
    xlsxExportControllerRef.current = controller;
    setBusy('xlsx-export');
    setError('');
    setStatus(`Preparing spreadsheet for revision ${version}…`);
    try {
      const { blob, fileName } = await client.downloadProjectArtifactXlsx(projectId, artifact.id, version, controller.signal);
      if (!isScopeCurrent(actionScope) || controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      setStatus(`Revision ${version} spreadsheet download started.`);
    } catch (problem) {
      if (!isScopeCurrent(actionScope)) return;
      if (controller.signal.aborted) {
        setError('');
        setStatus('Spreadsheet export cancelled.');
      } else {
        setStatus('');
        setError(artifactMessage(problem));
      }
    } finally {
      if (xlsxExportControllerRef.current === controller) xlsxExportControllerRef.current = null;
      finishOperation(token);
    }
  };

  const exportArtifactPptx = async () => {
    if (!client || !projectId || !artifact || busy) return;
    const actionScope: ArtifactScope = { projectId, artifactId: artifact.id };
    const version = historyVersion ?? artifact.version;
    const token = Symbol('artifact-pptx-export');
    const controller = new AbortController();
    operationRef.current = token;
    pptxExportControllerRef.current = controller;
    setBusy('pptx-export');
    setError('');
    setStatus(`Preparing PowerPoint for revision ${version}…`);
    try {
      const { blob, fileName } = await client.downloadProjectArtifactPptx(projectId, artifact.id, version, controller.signal);
      if (!isScopeCurrent(actionScope) || controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      setStatus(`Revision ${version} PowerPoint download started.`);
    } catch (problem) {
      if (!isScopeCurrent(actionScope)) return;
      if (controller.signal.aborted) {
        setError('');
        setStatus('PowerPoint export cancelled.');
      } else {
        setStatus('');
        setError(artifactMessage(problem));
      }
    } finally {
      if (pptxExportControllerRef.current === controller) pptxExportControllerRef.current = null;
      finishOperation(token);
    }
  };

  const removeArtifact = async () => {
    if (!client || !projectId || !artifact || busy) return;
    const actionScope: ArtifactScope = { projectId, artifactId: artifact.id };
    const token = Symbol('artifact-remove');
    operationRef.current = token;
    setBusy('remove');
    setError('');
    try {
      await client.deleteProjectArtifact(projectId, artifact.id);
      if (!isScopeCurrent(actionScope)) return;
      await queryClient.invalidateQueries({ queryKey: queryKeys.artifacts(projectId) });
      await queryClient.invalidateQueries({ queryKey: ['artifact-library-search', projectId] });
      setSearchedArtifact(null);
      pendingSearchArtifact.current = null;
      queryClient.removeQueries({ queryKey: queryKeys.artifact(projectId, artifact.id), exact: true });
      queryClient.removeQueries({ queryKey: queryKeys.artifactVersions(projectId, artifact.id) });
      setSelectedArtifactId(null);
      setSelectedHistoryVersion(null);
      setHasConflict(false);
      writeDraft('');
      setDraftBaseFor(null);
      setUndoStack([]);
      setRedoStack([]);
      setConfirmRemove(false);
      setStatus('Artifact removed from this project.');
    } catch (problem) { if (isScopeCurrent(actionScope)) setError(artifactMessage(problem)); }
    finally { finishOperation(token); }
  };

  const restoreVersionToDraft = () => {
    if (!historicalArtifact) return;
    if (isDirty) {
      setError('Save or discard the current draft before using an older revision.');
      return;
    }
    setSelectedHistoryVersion(historicalArtifact.version);
    changeDraft(historicalArtifact.content);
    setStatus(`Revision ${historicalArtifact.version} is now in the editor. Save it to create a new revision.`);
  };

  return <section className="artifacts-workspace" aria-labelledby="artifacts-heading">
    <header className="artifacts-header">
      <div>
        <p className="artifacts-eyebrow">PROJECT LIBRARY</p>
        <h1 id="artifacts-heading">Artifacts</h1>
        <p className="artifacts-intro">Write, review and revise Markdown created in this project. Every saved change keeps its history.</p>
      </div>
      <div className="artifacts-header-badge"><FileText aria-hidden="true" /><span>{artifacts.length} {artifacts.length === 1 ? 'document' : 'documents'}</span></div>
    </header>

    {projectId && client && <details className="artifact-image-tools">
      <summary>Create a document</summary>
      <ArtifactDocumentCreate key={projectId} projectId={projectId} create={createDocument}
        onOpen={(item, trigger) => requestArtifactSwitch(item.id, trigger, item)} />
    </details>}
    <details className="artifact-image-tools">
      <summary>Chart authoring</summary>
      <ArtifactChart projectId={projectId} onExport={client?.exportArtifactChart ?? null} onExportPng={client?.exportArtifactChartPng ?? null}
        onSave={client ? (project, data, signal) => saveAuthored(project, 'chart', data, signal) : null} />
    </details>
    <details className="artifact-image-tools">
      <summary>Diagram authoring</summary>
      <ArtifactDiagram projectId={projectId} onExport={client?.exportArtifactDiagram ?? null} onExportPng={client?.exportArtifactDiagramPng ?? null}
        onSave={client ? (project, data, signal) => saveAuthored(project, 'diagram', data, signal) : null} />
    </details>
    <details className="artifact-image-tools">
      <summary>Dataset profiling</summary>
      <LocalDatasetProfiler scopeId={projectId} profile={client && projectId
        ? (file, format, signal) => client.profileLocalDataset(projectId, file, format, signal) : null} />
    </details>
    <details className="artifact-image-tools">
      <summary>Local image tools</summary>
      {imageGenerationStatus.isError && <p role="alert">Could not check local image generation availability. <Button variant="outline" onClick={() => void imageGenerationStatus.refetch()}>Retry</Button></p>}
      {client && projectId && imageGenerationStatus.isLoading ? <p role="status">Checking local image generation…</p> :
        !imageGenerationStatus.isError && <LocalImageGeneration projectId={projectId} configured={imageGenerationStatus.data?.configured === true}
          generate={client?.generateLocalImage ?? null} assetClient={client} />}
      {imageEditStatus.isError && <p role="alert">Could not check local image editing availability. <Button variant="outline" onClick={() => void imageEditStatus.refetch()}>Retry</Button></p>}
      {client && projectId && imageEditStatus.isLoading ? <p role="status">Checking local image editing…</p> :
        !imageEditStatus.isError && <LocalImageEdit projectId={projectId} configured={imageEditStatus.data?.configured === true}
          edit={client?.editLocalImage ?? null} assetClient={client} />}
      <LocalImageTransformPanel key={projectId ?? 'no-project'} projectId={projectId} transform={client?.transformLocalImage ?? null} assetClient={client} />
      <LocalImageComparePanel key={`compare:${projectId ?? 'no-project'}`} projectId={projectId} compare={client?.compareLocalImages ?? null} />
    </details>
    {projectId && client && <details className="artifact-image-tools"><summary>Saved project images</summary>
      <ProjectImageLibrary projectId={projectId} client={client} /></details>}
    {!projectId ? <div className="artifacts-notice" role="status">Choose a project to view its saved artifacts.</div> : !client
      ? <div className="artifacts-notice" role="status">Connect to ECHA to open this project library.</div>
      : <div className="artifacts-layout">
        <aside className="artifacts-library" aria-label="Project artifact list">
          <div className="artifacts-panel-heading"><div><p className="artifacts-eyebrow">YOUR PROJECT</p><h2>Saved documents</h2></div><span>{artifacts.length}</span></div>
          {client && projectId && <ArtifactLibrarySearch key={projectId} client={client} projectId={projectId} activeId={activeArtifactId}
            disabled={busy !== null || switchTarget !== null} onSelect={(item, trigger) => {
              if (item.projectId !== projectId) return;
              requestArtifactSwitch(item.id, trigger, item);
            }} />}
          {switchTarget && <section className="artifacts-remove-confirm" aria-labelledby="artifact-switch-title"
            onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); setSwitchTarget(null); } }}>
            <h3 id="artifact-switch-title" ref={switchHeading} tabIndex={-1}>Discard unsaved changes?</h3>
            <p>Switching documents will replace the current editor draft.</p>
            <Button type="button" variant="outline" onClick={() => setSwitchTarget(null)}>Keep editing</Button>{' '}
            <Button type="button" variant="destructive" onClick={confirmArtifactSwitch}>Discard draft and switch</Button>
          </section>}
          {artifactsQuery.isLoading ? <p className="artifacts-empty" role="status">Loading saved documents…</p>
            : artifactsQuery.isError ? <div className="artifacts-error"><p role="alert">Could not load this project’s artifacts.</p><Button variant="outline" onClick={() => void artifactsQuery.refetch()}>Try again</Button></div>
              : artifacts.length === 0 ? <p className="artifacts-empty">No artifacts yet. Save an ECHA response from chat to start this project library.</p>
                : <ul className="artifacts-document-list">{artifacts.map(item => <li key={item.id}>
                  <button id={`artifact-select-${item.id}`} type="button" className={`artifacts-document${activeArtifactId === item.id ? ' selected' : ''}`}
                    disabled={busy !== null || switchTarget !== null && switchTarget !== item.id}
                    aria-current={activeArtifactId === item.id ? 'page' : undefined} onClick={event => requestArtifactSwitch(item.id, event.currentTarget)}>
                    <FileText aria-hidden="true" /><span><strong>{item.name}</strong><small>Revision {item.version} · {formatArtifactDate(item.updatedAt)}</small></span>
                  </button>
                </li>)}</ul>}
          {activeArtifactId && <section className="artifacts-history" aria-labelledby="artifact-history-heading">
            <div className="artifacts-panel-heading"><div><p className="artifacts-eyebrow">SAVED CHANGES</p><h2 id="artifact-history-heading">Version history</h2></div><History aria-hidden="true" /></div>
            {versionsQuery.isLoading ? <p className="artifacts-empty" role="status">Loading versions…</p>
              : versionsQuery.isError ? <div className="artifacts-error"><p role="alert">Could not load version history.</p><Button variant="outline" onClick={() => void versionsQuery.refetch()}>Try again</Button></div>
                : <ol className="artifacts-version-list">{versions.map(version => <li key={version.version}>
                  <button type="button" className={`artifacts-version${selectedHistoryVersion === version.version ? ' selected' : ''}`}
                    data-artifact-version={version.version}
                    aria-pressed={selectedHistoryVersion === version.version}
                    onClick={() => setSelectedHistoryVersion(version.version === artifact?.version ? null : version.version)}>
                    <span><strong>Revision {version.version}</strong>{version.version === artifact?.version && <small className="artifacts-current-badge">Current</small>}</span>
                    <small>{formatArtifactDate(version.createdAt)}</small>
                  </button>
                </li>)}</ol>}
            {versionsQuery.data?.truncated && <p className="artifacts-history-note">Showing the newest 100 revisions.</p>}
          </section>}
        </aside>

        <div className="artifacts-editor-panel">
          {!activeArtifactId ? <div className="artifacts-empty-state"><span><FileText aria-hidden="true" /></span><h2>Your project library starts here</h2><p>Save an answer from chat and it will appear here, ready to edit and review.</p></div>
            : artifactQuery.isLoading ? <p className="artifacts-empty" role="status">Opening the selected artifact…</p>
              : artifactQuery.isError ? <div className="artifacts-error"><p role="alert">Could not open this artifact.</p><Button variant="outline" onClick={() => void artifactQuery.refetch()}>Reload artifact</Button></div>
                : artifact && draftBaseMatchesArtifact ? <>
                  <header className="artifacts-editor-header">
                    <div className="artifacts-file-heading"><p className="artifacts-eyebrow">MARKDOWN DOCUMENT</p><h2 ref={initialHeading} tabIndex={-1}>{activeArtifact?.name ?? artifact.name}</h2>
                      <p>Revision {artifact.version} · Updated {formatArtifactDate(artifact.updatedAt)} · {artifact.byteLength.toLocaleString()} bytes</p></div>
                    <div className="artifacts-toolbar" aria-label="Artifact actions">
                      <Button variant="outline" size="sm" type="button" onClick={() => setShowPreview(value => !value)} aria-pressed={showPreview}>
                        {showPreview ? <Pencil aria-hidden="true" /> : <Eye aria-hidden="true" />}{showPreview ? 'Editor + preview' : 'Show preview'}
                      </Button>
                      <Button variant="outline" size="sm" type="button" data-artifact-action="refresh"
                        onClick={() => void checkForUpdates()} disabled={busy !== null} aria-busy={busy === 'refresh'}>
                        <RefreshCw aria-hidden="true" />Check for updates
                      </Button>
                      <Button variant="outline" size="sm" type="button" data-artifact-action="export" onClick={() => void downloadArtifact()} disabled={busy !== null} aria-busy={busy === 'download'}
                        aria-label={`Export revision ${historyVersion ?? artifact.version} as Markdown`}>
                        <ArrowDownToLine aria-hidden="true" />Export Markdown · v{historyVersion ?? artifact.version}
                      </Button>
                      {busy === 'download' && <Button variant="ghost" size="sm" type="button" data-artifact-action="cancel-markdown-export"
                        onClick={() => markdownExportControllerRef.current?.abort()}>Cancel Markdown export</Button>}
                      <Button variant="outline" size="sm" type="button" data-artifact-action="export-pdf"
                        data-artifact-version={historyVersion ?? artifact.version}
                        onClick={() => void exportArtifactPdf()} disabled={busy !== null} aria-busy={busy === 'pdf-export'}
                        aria-label={`Export revision ${historyVersion ?? artifact.version} as PDF`}>
                        <FileDown aria-hidden="true" />{busy === 'pdf-export' ? 'Creating PDF…' : `Export PDF · v${historyVersion ?? artifact.version}`}
                      </Button>
                      {busy === 'pdf-export' && <Button variant="ghost" size="sm" type="button" data-artifact-action="cancel-pdf-export"
                        onClick={() => pdfExportControllerRef.current?.abort()}>Cancel PDF export</Button>}
                      <Button variant="outline" size="sm" type="button" data-artifact-action="export-docx"
                        data-artifact-version={historyVersion ?? artifact.version}
                        onClick={() => void exportArtifactDocx()} disabled={busy !== null} aria-busy={busy === 'docx-export'}
                        aria-label={`Export revision ${historyVersion ?? artifact.version} as Word document`}>
                        <FileDown aria-hidden="true" />{busy === 'docx-export' ? 'Creating Word file…' : `Export Word · v${historyVersion ?? artifact.version}`}
                      </Button>
                      {busy === 'docx-export' && <Button variant="ghost" size="sm" type="button" data-artifact-action="cancel-docx-export"
                        onClick={() => docxExportControllerRef.current?.abort()}>Cancel Word export</Button>}
                      <Button variant="outline" size="sm" type="button" data-artifact-action="export-xlsx"
                        data-artifact-version={historyVersion ?? artifact.version}
                        onClick={() => void exportArtifactXlsx()} disabled={busy !== null} aria-busy={busy === 'xlsx-export'}
                        aria-label={`Export revision ${historyVersion ?? artifact.version} as spreadsheet`}>
                        <FileDown aria-hidden="true" />{busy === 'xlsx-export' ? 'Creating spreadsheet…' : `Export Excel · v${historyVersion ?? artifact.version}`}
                      </Button>
                      {busy === 'xlsx-export' && <Button variant="ghost" size="sm" type="button" data-artifact-action="cancel-xlsx-export"
                        onClick={() => xlsxExportControllerRef.current?.abort()}>Cancel spreadsheet export</Button>}
                      <Button variant="outline" size="sm" type="button" data-artifact-action="export-pptx"
                        data-artifact-version={historyVersion ?? artifact.version}
                        onClick={() => void exportArtifactPptx()} disabled={busy !== null} aria-busy={busy === 'pptx-export'}
                        aria-label={`Export revision ${historyVersion ?? artifact.version} as PowerPoint presentation`}>
                        <FileDown aria-hidden="true" />{busy === 'pptx-export' ? 'Creating slides…' : `Export PowerPoint · v${historyVersion ?? artifact.version}`}
                      </Button>
                      {busy === 'pptx-export' && <Button variant="ghost" size="sm" type="button" data-artifact-action="cancel-pptx-export"
                        onClick={() => pptxExportControllerRef.current?.abort()}>Cancel PowerPoint export</Button>}
                    </div>
                  </header>

                  {selectedHistoryVersion !== null && selectedHistoryVersion !== artifact.version && <section className="artifacts-diff-panel" aria-labelledby="artifact-diff-heading">
                    <div className="artifacts-diff-heading"><div><p className="artifacts-eyebrow">REVISION COMPARISON</p><h3 id="artifact-diff-heading">Revision {selectedHistoryVersion} compared with current</h3></div>
                      {historicalArtifact && <Button variant="outline" size="sm" type="button" data-artifact-action="restore-revision" onClick={restoreVersionToDraft} disabled={busy !== null}>
                        <RotateCcw aria-hidden="true" />Use this revision
                      </Button>}
                    </div>
                    {historyQuery.isLoading ? <p role="status">Loading the selected revision…</p>
                      : historyQuery.isError ? <p role="alert">Could not load this saved revision.</p>
                        : diff && <>
                          <p className="artifacts-diff-legend"><span className="removed-label">− Removed</span><span className="added-label">+ Added</span><span>Unchanged lines are also shown.</span></p>
                          {diff.truncated && <p className="artifacts-history-note" role="status">This document is large, so unchanged sections are summarized.</p>}
                          <ol className="artifacts-diff-list" aria-label="Revision differences">{diff.lines.map((line, index) => <li className={`diff-${line.kind}`} key={`${line.kind}-${index}-${line.beforeLine ?? 'x'}-${line.afterLine ?? 'x'}`}>
                            <span className="diff-kind">{line.kind === 'added' ? '+ Added' : line.kind === 'removed' ? '− Removed' : 'Unchanged'}</span>
                            <code>{line.text || ' '}</code>
                          </li>)}</ol>
                        </>}
                  </section>}

                  {hasConflict && draftConflictDiff && <section className="artifacts-diff-panel artifacts-conflict-panel" aria-labelledby="artifact-conflict-heading">
                    <div className="artifacts-diff-heading"><div><p className="artifacts-eyebrow">CONCURRENT EDIT</p><h3 id="artifact-conflict-heading">Your draft compared with revision {artifact.version}</h3>
                      <p className="artifacts-conflict-copy">Your text is still in the editor. Review the latest revision, keep your draft, or merge separate changes when possible.</p></div>
                      <div className="artifacts-save-actions"><Button variant="outline" size="sm" type="button" data-artifact-action="use-latest" disabled={busy !== null} onClick={() => {
                        setDraftBaseFor(artifact);
                        writeDraft(artifact.content);
                        setUndoStack([]);
                        setRedoStack([]);
                        setHasConflict(false);
                        setStatus(`Loaded revision ${artifact.version}.`);
                        setError('');
                      }}>Use latest revision</Button>
                        {mergedDraft !== null && <Button variant="outline" size="sm" type="button" data-artifact-action="merge-draft" disabled={busy !== null} onClick={() => {
                          changeDraft(mergedDraft); setDraftBaseFor(artifact); setHasConflict(false);
                          setStatus('Separate changes merged into the editor. Review and save to create a new revision.'); setError('');
                        }}>Merge separate changes</Button>}
                        <Button variant="secondary" size="sm" type="button" data-artifact-action="keep-draft" disabled={busy !== null} onClick={() => {
                          setDraftBaseFor(artifact); setHasConflict(false); setStatus(`Your draft is preserved. Saving now will create revision ${artifact.version + 1}.`); setError('');
                        }}>Keep my draft</Button></div>
                    </div>
                    {mergedDraft === null && <p className="artifacts-history-note">Changes overlap or cannot be safely separated. Review the comparison and edit the draft manually.</p>}
                    <p className="artifacts-diff-legend"><span className="removed-label">− Saved version</span><span className="added-label">+ Your draft</span></p>
                    <ol className="artifacts-diff-list" aria-label="Your draft compared with the latest saved revision">{draftConflictDiff.lines.map((line, index) => <li className={`diff-${line.kind}`} key={`draft-${line.kind}-${index}-${line.beforeLine ?? 'x'}-${line.afterLine ?? 'x'}`}>
                      <span className="diff-kind">{line.kind === 'added' ? '+ Your draft' : line.kind === 'removed' ? '− Saved' : 'Unchanged'}</span>
                      <code>{line.text || ' '}</code>
                    </li>)}</ol>
                  </section>}

                  <div className={`artifacts-edit-grid${showPreview ? ' with-preview' : ''}`}>
                    <section className="artifacts-editor" aria-labelledby="artifact-editor-heading">
                      <div className="artifacts-section-heading"><div><p className="artifacts-eyebrow">EDIT</p><h3 id="artifact-editor-heading">Document text</h3></div>
                        <div className="artifacts-history-actions">
                          <Button variant="ghost" size="icon" type="button" aria-label="Undo draft edit" title="Undo" disabled={undoStack.length === 0 || busy !== null}
                            onClick={() => { const previous = undoStack.at(-1); if (previous === undefined) return; setUndoStack(stack => stack.slice(0, -1)); setRedoStack(stack => [...stack, draft]); writeDraft(previous); setError(''); }}><Undo2 aria-hidden="true" /></Button>
                          <Button variant="ghost" size="icon" type="button" aria-label="Redo draft edit" title="Redo" disabled={redoStack.length === 0 || busy !== null}
                            onClick={() => { const next = redoStack.at(-1); if (next === undefined) return; setRedoStack(stack => stack.slice(0, -1)); setUndoStack(stack => [...stack, draft].slice(-40)); writeDraft(next); setError(''); }}><Redo2 aria-hidden="true" /></Button>
                        </div>
                      </div>
                      <details className="artifacts-spreadsheet-help">
                        <summary>Spreadsheet formulas</summary>
                        <p>In a Markdown table, wrap numbers and formulas in backticks to export calculated Excel cells. For example, <code>`12`</code> and <code>`=SUM(B2:B3)`</code>. References must point to earlier cells in the same sheet.</p>
                        <p>Supported functions are SUM, AVERAGE, MIN, MAX and COUNT. Other cell text is exported as text. Excel recalculates formulas when the file opens.</p>
                      </details>
                      <label className="sr-only" htmlFor="artifact-document-content">Markdown document content</label>
                      <textarea id="artifact-document-content" className="artifacts-textarea" value={draft} spellCheck={false} disabled={busy !== null}
                        onChange={event => changeDraft(event.currentTarget.value)} aria-describedby="artifact-size-hint" />
                      <div className="artifacts-editor-footer"><p id="artifact-size-hint">{draftBytes.toLocaleString()} / {MAX_PROJECT_ARTIFACT_BYTES.toLocaleString()} bytes</p>
                        <span>{isDirty ? 'Unsaved changes' : 'All changes saved'}</span></div>
                    </section>
                    {showPreview && <section className="artifacts-preview" aria-labelledby="artifact-preview-heading">
                      <div className="artifacts-section-heading"><div><p className="artifacts-eyebrow">LIVE PREVIEW</p><h3 id="artifact-preview-heading">How it will read</h3></div><Eye aria-hidden="true" /></div>
                      <div className="artifacts-preview-content"><Suspense fallback={<p role="status">Loading safe Markdown preview…</p>}>
                        <MarkdownRenderer content={draft} idPrefix={`artifact-preview-${artifact.id}`} />
                      </Suspense></div>
                    </section>}
                  </div>

                  <footer className="artifacts-save-bar">
                    <div className="artifacts-save-status">
                      {status && <p role="status" aria-live="polite">{status}</p>}
                      {error && <p role="alert">{error}</p>}
                      {error.includes('newer revision') && <div className="artifacts-save-actions"><Button variant="outline" size="sm" onClick={() => void checkForUpdates()} disabled={busy !== null}>Check again</Button>
                        <span>Or keep your draft and select a history revision to compare.</span></div>}
                    </div>
                    <div className="artifacts-save-actions">
                      <Button ref={removeButtonRef} variant="ghost" size="sm" onClick={() => setConfirmRemove(true)}
                        disabled={busy !== null} aria-label="Remove artifact" aria-expanded={confirmRemove} aria-controls="artifact-remove-confirmation">
                        <Trash2 aria-hidden="true" />Remove
                      </Button>
                      {confirmRemove && <div id="artifact-remove-confirmation" className="artifacts-remove-confirm"
                        role="group" aria-label="Confirm artifact removal" aria-describedby="artifact-remove-confirmation-text">
                        <span id="artifact-remove-confirmation-text" aria-live="polite">Remove this artifact and its saved revisions?</span>
                        <Button ref={confirmRemoveRef} variant="destructive" size="sm" type="button" data-artifact-action="confirm-remove"
                          onClick={() => void removeArtifact()} disabled={busy !== null}>Confirm remove</Button>
                        <Button variant="outline" size="sm" type="button" data-artifact-action="cancel-remove"
                          onClick={() => setConfirmRemove(false)} disabled={busy !== null}>Keep it</Button>
                      </div>}
                      <Button type="button" data-artifact-action="save-revision" onClick={() => void saveDraft()} disabled={!isDirty || !draft.trim() || draftBytes > MAX_PROJECT_ARTIFACT_BYTES || busy !== null}
                        aria-busy={busy === 'save'}><Save aria-hidden="true" />{busy === 'save' ? 'Saving…' : 'Save revision'}</Button>
                    </div>
                  </footer>
                  {projectId && client && <ArtifactVerification key={`${projectId}:${artifact.id}:${historyVersion ?? artifact.version}`}
                    client={client} projectId={projectId} artifactId={artifact.id} version={historyVersion ?? artifact.version} />}
                  {projectId && client && (historyVersion ? historyQuery.data?.artifact.sha256 : artifact.sha256) &&
                    <ArtifactSecretScanPanel key={`${projectId}:${artifact.id}:${historyVersion ?? artifact.version}:${historyVersion ? historyQuery.data?.artifact.sha256 : artifact.sha256}`}
                      client={client} projectId={projectId} artifactId={artifact.id} version={historyVersion ?? artifact.version}
                      sha256={(historyVersion ? historyQuery.data?.artifact.sha256 : artifact.sha256)!} />}
                </> : null}
        </div>
      </div>}
  </section>;
}
