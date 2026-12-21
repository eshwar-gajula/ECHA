import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileText, ListTodo, PanelRightClose } from 'lucide-react';
import { type createApi, type ProjectArtifactMetadata, type Task } from '../api';
import { projectArtifactQueryOptions } from '../query';
import { Button } from './button';
import { clampPanelPercent, MAX_PANEL_PERCENT, MIN_PANEL_PERCENT } from './chat-panel-preferences';

const MarkdownRenderer = lazy(() => import('./markdown-view').then(module => ({ default: module.MarkdownRenderer })));
type ApiClient = ReturnType<typeof createApi>;
type PanelTab = 'artifacts' | 'tasks';

type Props = {
  client: ApiClient | null;
  projectId: string | null;
  artifacts: ProjectArtifactMetadata[];
  artifactsLoading: boolean;
  artifactsError: boolean;
  tasks: Task[];
  initialArtifactId: string | null;
  onClose: () => void;
  onRetryArtifacts: () => void;
  onOpenArtifact: (id: string) => void;
  onOpenTask: (id: string) => void;
};

/** A read-only view of saved workspace results alongside the current conversation. */
export function ChatSidePanel({ client, projectId, artifacts, artifactsLoading, artifactsError, tasks,
  initialArtifactId, onClose, onRetryArtifacts, onOpenArtifact, onOpenTask }: Props) {
  const [tab, setTab] = useState<PanelTab>('artifacts');
  const [artifactId, setArtifactId] = useState(initialArtifactId);
  const [taskId, setTaskId] = useState<string | null>(null);
  const scopedArtifacts = artifacts.filter(item => item.projectId === projectId);
  const scopedTasks = tasks.filter(item => item.projectId === projectId);
  const selectedArtifact = scopedArtifacts.find(item => item.id === artifactId) ?? scopedArtifacts[0];
  const selectedTask = scopedTasks.find(item => item.id === taskId) ?? scopedTasks[0];
  const artifactQuery = useQuery(projectArtifactQueryOptions(client, projectId, selectedArtifact?.id ?? null));
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => { headingRef.current?.focus(); }, []);

  return <aside className="chat-side-panel" aria-label="Conversation workspace panel" onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
  }}>
    <header className="chat-side-panel-header">
      <h2 ref={headingRef} tabIndex={-1}>Workspace</h2>
      <Button variant="ghost" size="icon" aria-label="Close workspace panel" onClick={onClose}><PanelRightClose aria-hidden="true" /></Button>
    </header>
    <div className="chat-side-panel-tabs" role="group" aria-label="Workspace content">
      <Button variant={tab === 'artifacts' ? 'secondary' : 'ghost'} size="sm" aria-pressed={tab === 'artifacts'} onClick={() => setTab('artifacts')}><FileText aria-hidden="true" />Artifacts</Button>
      <Button variant={tab === 'tasks' ? 'secondary' : 'ghost'} size="sm" aria-pressed={tab === 'tasks'} onClick={() => setTab('tasks')}><ListTodo aria-hidden="true" />Tasks</Button>
    </div>
    <div className="chat-side-panel-content">
      {!projectId ? <p role="status">Select a project to view its workspace.</p> : tab === 'artifacts' ? <>
        {artifactsLoading ? <p role="status">Loading artifacts…</p> : artifactsError ? <div role="alert"><p>Could not load artifacts.</p><Button variant="outline" size="sm" onClick={onRetryArtifacts}>Retry</Button></div>
          : !selectedArtifact ? <p role="status">No saved artifacts in this project yet. Save an answer as an artifact to view it here.</p> : <>
            <label htmlFor="chat-side-artifact">Saved artifact</label>
            <select id="chat-side-artifact" value={selectedArtifact.id} onChange={event => setArtifactId(event.target.value)}>
              {scopedArtifacts.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <div className="chat-side-panel-detail-heading"><h3>{selectedArtifact.name}</h3><Button variant="outline" size="sm" onClick={() => onOpenArtifact(selectedArtifact.id)}>Open editor</Button></div>
            <p className="chat-side-panel-meta">Revision {selectedArtifact.version} · SHA-256 {selectedArtifact.sha256.slice(0, 12)}…</p>
            {artifactQuery.isPending ? <p role="status">Loading saved revision…</p> : artifactQuery.isError ? <div role="alert"><p>Could not load this revision.</p><Button variant="outline" size="sm" onClick={() => void artifactQuery.refetch()}>Retry</Button></div>
              : artifactQuery.data?.artifact.projectId === projectId && artifactQuery.data.artifact.id === selectedArtifact.id && artifactQuery.data.artifact.sha256 === selectedArtifact.sha256 ? <div className="chat-side-panel-markdown"><Suspense fallback={<p role="status">Loading preview…</p>}>
                <MarkdownRenderer content={artifactQuery.data.artifact.content} idPrefix={`side-artifact-${selectedArtifact.id}`} />
              </Suspense></div> : <div role="status"><p>This revision is unavailable or has changed.</p>
                <Button variant="outline" size="sm" onClick={() => void artifactQuery.refetch()}>Refresh preview</Button></div>}
          </>}
      </> : <>
        {!selectedTask ? <p role="status">No tasks in this project yet.</p> : <>
          <label htmlFor="chat-side-task">Project task</label>
          <select id="chat-side-task" value={selectedTask.id} onChange={event => setTaskId(event.target.value)}>
            {scopedTasks.map(item => <option key={item.id} value={item.id}>{item.objective.slice(0, 100)}</option>)}
          </select>
          <h3>{selectedTask.objective}</h3><p className="chat-side-panel-meta">Status · {selectedTask.state}</p>
          {selectedTask.evidence && <pre className="chat-side-panel-evidence">{selectedTask.evidence}</pre>}
          <Button variant="outline" size="sm" onClick={() => onOpenTask(selectedTask.id)}>Review task</Button>
        </>}
      </>}
    </div>
  </aside>;
}

export function PanelDivider({ percent, onChange }: { percent: number; onChange: (value: number) => void }) {
  const drag = useRef<{ pointerId: number; bounds: DOMRect } | null>(null);
  return <div className="chat-panel-divider" role="separator" aria-label="Resize workspace panel" aria-orientation="vertical"
    aria-valuemin={MIN_PANEL_PERCENT} aria-valuemax={MAX_PANEL_PERCENT} aria-valuenow={percent} tabIndex={0}
    onKeyDown={event => {
      const next = event.key === 'ArrowLeft' ? percent + 5 : event.key === 'ArrowRight' ? percent - 5
        : event.key === 'Home' ? MIN_PANEL_PERCENT : event.key === 'End' ? MAX_PANEL_PERCENT : null;
      if (next !== null) { event.preventDefault(); onChange(clampPanelPercent(next)); }
    }}
    onPointerDown={event => {
      if (event.button !== 0 || !event.currentTarget.parentElement) return;
      drag.current = { pointerId: event.pointerId, bounds: event.currentTarget.parentElement.getBoundingClientRect() };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      const current = drag.current;
      if (!current || current.pointerId !== event.pointerId || !current.bounds.width) return;
      onChange(clampPanelPercent((current.bounds.right - event.clientX) / current.bounds.width * 100));
    }}
    onLostPointerCapture={() => { drag.current = null; }} />;
}
