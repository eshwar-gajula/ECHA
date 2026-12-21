import { useState, type FormEvent } from 'react';
import { ChevronRight, FileText, MessageSquare } from 'lucide-react';
import type { Conversation, KnowledgeSourceList, Project, ProjectArtifactMetadata, ProjectInstructions } from '../api';
import { Button } from './button';
import { ProjectInstructionsEditor } from './project-instructions-editor';
import { ProjectPrivacyControl } from './project-privacy-control';
import { ProjectPermissionsControl } from './project-permissions-control';
import { ProjectExecutionSettingsControl } from './project-execution-settings-control';
import { ProjectRepositoryControl } from './project-repository-control';
import { ProjectAttachmentsPanel } from './project-attachments-panel';
import type { ProjectAttachment } from '../project-attachments';
import { ProjectDataExport } from './project-data-export';
import { ProjectSkillCatalog } from './project-skill-catalog';
import { ProjectPersonalAgents } from './project-personal-agents';
import { ProjectRecentTasks } from './project-recent-tasks';
import { ProjectHistoryPanel } from './project-history-panel';
import { ProjectPendingDecisions } from './project-pending-decisions';
import { RemoteResearchSources } from './remote-research-sources';
import { filterProjectWorkspaces, ProjectWorkspaceSearch } from './project-workspace-search';
import type { createApi } from '../api';

export type ProjectsWorkspaceProps = {
  focusResearch?: boolean;
  onResearchFocused?: () => void;
  client?: ReturnType<typeof createApi> | null;
  projects: readonly Project[];
  activeProjectId: string | null;
  summary: ProjectWorkspaceSummary | null;
  summaryLoading?: boolean;
  summaryError?: string | null;
  instructions?: ProjectInstructions | null;
  instructionsLoading?: boolean;
  instructionsError?: string | null;
  instructionsSaving?: boolean;
  onInstructionsDirtyChange: (projectId: string, dirty: boolean) => void;
  onSaveInstructions: (projectId: string, input: { instructions: string; revision: number }) => Promise<ProjectInstructions>;
  onReloadInstructions: (projectId: string) => Promise<ProjectInstructions>;
  isLoading?: boolean;
  error?: string | null;
  onSelect: (projectId: string) => void;
  onCreate: (name: string) => Promise<boolean>;
  onOpenTasks: () => void;
  onOpenConversation: () => void;
  conversations?: readonly Conversation[];
  conversationsLoading?: boolean;
  conversationsError?: string | null;
  onRetryConversations?: () => void;
  onSelectConversation?: (conversationId: string) => void;
  onOpenAttachmentMessage?: (attachment: ProjectAttachment) => void;
  onBrowseConversations?: () => void;
  artifacts?: readonly ProjectArtifactMetadata[];
  artifactsLoading?: boolean;
  artifactsError?: string | null;
  onRetryArtifacts?: () => void;
  onSelectArtifact?: (artifactId: string) => void;
  onOpenArtifacts?: () => void;
  knowledgeSources?: KnowledgeSourceList | null;
  knowledgeSourcesLoading?: boolean;
  knowledgeSourcesError?: string | null;
  onRetryKnowledgeSources?: () => void;
  onSelectKnowledgeSource?: (sourceId: string, sha256: string, trigger: HTMLButtonElement) => void;
  onOpenMemory: () => void;
  onOpenKnowledge: () => void;
  onOpenAgents: () => void;
  onSelectAgent?: (agentId: string) => void;
  onSelectTask?: (taskId: string) => void;
  onReviewInboxItem?: (itemId: string) => void;
  onOpenInbox?: () => void;
  onOpenInboxQuestion?: (itemId: string) => void;
  onRetry?: () => void;
};

export type ProjectWorkspaceSummary = {
  taskCount: number | null;
  activeConversationCount: number | null;
  activeConversationTitle: string | null;
  memoryCount: number | null;
  knowledgeFileCount: number | null;
  personalAgentCount: number | null;
};

function formatProjectContentDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? 'Date unavailable' : new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium'
  }).format(date);
}

function formatProjectContentSize(value: number): string {
  return value < 1_000 ? `${value} bytes` : `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value / 1_000)} KB`;
}

export function ProjectsWorkspace({ client = null, projects, activeProjectId, summary, summaryLoading = false, summaryError = null,
  focusResearch = false, onResearchFocused,
  isLoading = false, error = null, onSelect, onCreate, onOpenTasks, onOpenConversation, onOpenMemory,
  onOpenKnowledge, onOpenAgents, onSelectAgent, onSelectTask, onReviewInboxItem, onOpenInbox, onOpenInboxQuestion, onRetry, instructions = null, instructionsLoading = false, instructionsError = null, instructionsSaving = false,
  conversations = [], conversationsLoading = false, conversationsError = null, onRetryConversations, onSelectConversation, onOpenAttachmentMessage,
  onBrowseConversations, artifacts = [], artifactsLoading = false, artifactsError = null, onRetryArtifacts, onSelectArtifact,
  onOpenArtifacts, knowledgeSources = null, knowledgeSourcesLoading = false, knowledgeSourcesError = null,
  onRetryKnowledgeSources, onSelectKnowledgeSource, onInstructionsDirtyChange, onSaveInstructions, onReloadInstructions }: ProjectsWorkspaceProps) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [createError, setCreateError] = useState('');
  const [projectSearch, setProjectSearch] = useState('');
  const visibleProjects = filterProjectWorkspaces(projects, projectSearch);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true); setCreateError('');
    try {
      if (await onCreate(trimmed)) setName('');
      else setCreateError('Could not create the project. Check ECHA’s connection and try again.');
    } catch { setCreateError('Could not create the project. Check ECHA’s connection and try again.'); }
    finally { setSaving(false); }
  }

  return <section className="projects-workspace" aria-labelledby="projects-workspace-title">
    <header className="projects-workspace-header"><div><p className="projects-eyebrow">YOUR WORKSPACES</p><h1 id="projects-workspace-title">Projects</h1>
      <p>Keep tasks, conversations, knowledge, and memory together in project spaces.</p></div><span className="projects-total">{projects.length} {projects.length === 1 ? 'project' : 'projects'}</span></header>
    <form className="projects-create" onSubmit={event => void submit(event)}>
      <div><label htmlFor="new-project-name">Create a project</label><input id="new-project-name" value={name} maxLength={200} onChange={event => setName(event.target.value)}
        placeholder="For example, Product launch" disabled={saving || instructionsSaving} /></div>
      <Button type="submit" disabled={saving || instructionsSaving || !name.trim()}>{saving ? 'Creating…' : 'Create project'}</Button>
    </form>
    {createError && <p className="projects-error" role="alert">{createError}</p>}
    {error && <div className="projects-error" role="alert"><span>{error}</span>{onRetry && <Button variant="outline" size="sm" onClick={onRetry}>Try again</Button>}</div>}
    {isLoading && <p className="projects-empty" role="status">Loading projects…</p>}
    {!isLoading && !error && projects.length > 0 && <ProjectWorkspaceSearch search={projectSearch} count={visibleProjects.length}
      total={projects.length} onSearch={setProjectSearch} />}
    {!isLoading && !error && projects.length > 0 && visibleProjects.length === 0 && <p className="projects-summary-empty">No project workspaces match your search. The current workspace remains selected.</p>}
    {!isLoading && !error && visibleProjects.length > 0 && <ul className="projects-grid" aria-label="Project workspaces">{visibleProjects.map(project => <li key={project.id}>
      <article className={`project-card${project.id === activeProjectId ? ' selected' : ''}`} data-project-id={project.id}>
        <div className="project-card-mark" aria-hidden="true">◈</div>
        <div className="project-card-copy"><span className="projects-eyebrow">PROJECT WORKSPACE</span><h2>{project.name}</h2>
          <time dateTime={project.createdAt}>Created {new Date(project.createdAt).toLocaleDateString()}</time></div>
        {project.id === activeProjectId && <span className="project-active-badge">Current</span>}
        <Button variant={project.id === activeProjectId ? 'secondary' : 'outline'} onClick={() => onSelect(project.id)}
          aria-label={`${project.id === activeProjectId ? 'Selected project' : 'Open project'}: ${project.name}`}
          aria-pressed={project.id === activeProjectId} disabled={instructionsSaving}>
          {project.id === activeProjectId ? 'Selected' : 'Open project'}
        </Button>
      </article>
    </li>)}</ul>}
    {!isLoading && !error && projects.length === 0 && <section className="projects-empty"><h2>Start with a project</h2><p>Project workspaces keep ECHA’s tasks and saved knowledge scoped together.</p></section>}
    {activeProjectId && <section className="projects-current" aria-labelledby="projects-current-title">
      <div className="projects-current-heading">
        <div><p className="projects-eyebrow">SELECTED PROJECT</p><h2 id="projects-current-title">{projects.find(project => project.id === activeProjectId)?.name ?? 'Current project'}</h2>
          <p>Live counts and direct links for this project.</p></div>
        <span className="projects-current-badge">Current workspace</span>
      </div>
      {summaryError && <p className="projects-summary-error" role="status">Some project details could not be loaded. The affected counts are marked unavailable.</p>}
      <ul className="project-summary-grid" aria-label="Selected project details">
        <li><button type="button" onClick={onOpenTasks} aria-label="Open tasks for the selected project" disabled={instructionsSaving}>
          <span className="project-summary-label">Tasks</span><strong>{summary?.taskCount ?? (summaryLoading ? 'Loading…' : 'Unavailable')}</strong>
          <span className="project-summary-action">Open tasks</span></button></li>
        <li><button type="button" onClick={onOpenConversation} aria-label="Open the selected project conversation" disabled={instructionsSaving}>
          <span className="project-summary-label">Active conversations</span><strong>{summary?.activeConversationCount ?? (summaryLoading ? 'Loading…' : 'Unavailable')}</strong>
          <span className="project-summary-detail">{summary?.activeConversationTitle ? `Current: ${summary.activeConversationTitle}` : 'No conversation selected'}</span>
          <span className="project-summary-action">Open conversation</span></button></li>
        <li><button type="button" onClick={onOpenMemory} aria-label="Open memory for the selected project" disabled={instructionsSaving}>
          <span className="project-summary-label">Memories</span><strong>{summary?.memoryCount ?? (summaryLoading ? 'Loading…' : 'Unavailable')}</strong>
          <span className="project-summary-action">Open memory</span></button></li>
        <li><button type="button" onClick={onOpenKnowledge} aria-label="Open indexed knowledge files for the selected project" disabled={instructionsSaving}>
          <span className="project-summary-label">Knowledge files</span><strong>{summary?.knowledgeFileCount ?? (summaryLoading ? 'Loading…' : 'Unavailable')}</strong>
          <span className="project-summary-action">Open files</span></button></li>
        <li><button type="button" onClick={onOpenAgents} aria-label="Open personal agents for the selected project" disabled={instructionsSaving}>
          <span className="project-summary-label">Personal agents</span><strong>{summary?.personalAgentCount ?? (summaryLoading ? 'Loading…' : 'Unavailable')}</strong>
          <span className="project-summary-action">Open agents</span></button></li>
      </ul>
      <section className="project-contents" aria-labelledby="project-contents-title" data-project-id={activeProjectId}>
        <header className="project-contents-heading"><div><p className="projects-eyebrow">SAVED WORK</p><h3 id="project-contents-title">Project content</h3>
          <p>Open this project’s conversations, documents, sources and personal agents.</p></div></header>
        <div className="project-contents-grid">
          <section className="project-content-panel" aria-labelledby="project-conversations-title">
            <header className="project-content-heading"><MessageSquare aria-hidden="true" /><h4 id="project-conversations-title">Conversations</h4>
              <span>{conversationsLoading ? '…' : conversationsError ? 'Unavailable' : conversations.length}</span></header>
            {conversationsLoading ? <p className="project-content-state" role="status">Loading project conversations…</p>
              : conversationsError ? <div className="project-content-error"><p role="alert">Could not load this project’s conversations.</p>
                {onRetryConversations && <Button variant="outline" size="sm" onClick={onRetryConversations}>Try again</Button>}</div>
                : conversations.length === 0 ? <p className="project-content-state" role="status">No saved conversations in this project yet.</p>
                  : <ul className="project-content-list">{conversations.slice(0, 6).map(conversation => <li key={conversation.id}>
                    <button type="button" className="project-content-row" aria-label={`Open conversation: ${conversation.title || 'Untitled conversation'}`}
                      onClick={() => onSelectConversation?.(conversation.id)} disabled={instructionsSaving || !onSelectConversation}>
                      <span><strong>{conversation.title || 'Untitled conversation'}</strong><small>{formatProjectContentDate(conversation.createdAt)} · {conversation.mode}</small></span>
                      <ChevronRight aria-hidden="true" />
                    </button>
                  </li>)}</ul>}
            {!conversationsLoading && !conversationsError && conversations.length > 0 && onBrowseConversations &&
              <Button variant="outline" size="sm" className="project-contents-action" onClick={onBrowseConversations} disabled={instructionsSaving}>Browse in Chat</Button>}
          </section>
          <section className="project-content-panel" aria-labelledby="project-artifacts-title">
            <header className="project-content-heading"><FileText aria-hidden="true" /><h4 id="project-artifacts-title">Saved documents</h4>
              <span>{artifactsLoading ? '…' : artifactsError ? 'Unavailable' : artifacts.length}</span></header>
            {artifactsLoading ? <p className="project-content-state" role="status">Loading project documents…</p>
              : artifactsError ? <div className="project-content-error"><p role="alert">Could not load this project’s saved documents.</p>
                {onRetryArtifacts && <Button variant="outline" size="sm" onClick={onRetryArtifacts}>Try again</Button>}</div>
                : artifacts.length === 0 ? <p className="project-content-state" role="status">No saved documents in this project yet.</p>
                  : <ul className="project-content-list">{artifacts.slice(0, 6).map(artifact => <li key={artifact.id}>
                    <button type="button" className="project-content-row" aria-label={`Open document: ${artifact.name}`}
                      onClick={() => onSelectArtifact?.(artifact.id)} disabled={instructionsSaving || !onSelectArtifact}>
                      <span><strong>{artifact.name}</strong><small>Revision {artifact.version} · Updated {formatProjectContentDate(artifact.updatedAt)}</small></span>
                      <ChevronRight aria-hidden="true" />
                    </button>
                  </li>)}</ul>}
            {!artifactsLoading && !artifactsError && artifacts.length > 0 && onOpenArtifacts &&
              <Button variant="outline" size="sm" className="project-contents-action" onClick={onOpenArtifacts} disabled={instructionsSaving}>Browse all documents</Button>}
          </section>
          <section className="project-content-panel" aria-labelledby="project-sources-title">
            <header className="project-content-heading"><FileText aria-hidden="true" /><h4 id="project-sources-title">Indexed sources</h4>
              <span>{knowledgeSourcesLoading ? '…' : knowledgeSourcesError ? 'Unavailable' : knowledgeSources?.truncated ? '100+' : knowledgeSources?.sources.length ?? 0}</span></header>
            <p className="project-content-note">These are index records and may be out of date. ECHA rechecks the current file hash before opening a preview.</p>
            {knowledgeSourcesLoading ? <p className="project-content-state" role="status">Loading indexed sources…</p>
              : knowledgeSourcesError ? <div className="project-content-error"><p role="alert">Could not load this project’s indexed sources.</p>
                {onRetryKnowledgeSources && <Button variant="outline" size="sm" onClick={onRetryKnowledgeSources}>Try again</Button>}</div>
                : !knowledgeSources || knowledgeSources.sources.length === 0 ? <p className="project-content-state" role="status">No indexed sources. Index a project folder in Developer to add sources here.</p>
                  : <div className="project-source-scroll" role="region" tabIndex={0} aria-label="Scrollable indexed source list">
                    <ul className="project-content-list">{knowledgeSources.sources.map(source => <li key={source.sourceId}>
                      <button type="button" className="project-content-row" aria-label={`Open indexed source: ${source.path}`}
                        onClick={event => onSelectKnowledgeSource?.(source.sourceId, source.sha256, event.currentTarget)} disabled={instructionsSaving || !onSelectKnowledgeSource}>
                        <span><strong title={source.path}>{source.path}</strong><small>{formatProjectContentSize(source.bytes)} · Indexed {formatProjectContentDate(source.indexedAt)}</small></span>
                        <ChevronRight aria-hidden="true" />
                      </button>
                    </li>)}</ul>
                  </div>}
            {knowledgeSources?.truncated && <div className="project-content-truncated"><p role="status">Showing the first 100 entries.</p>
              <Button variant="outline" size="sm" onClick={onOpenKnowledge} disabled={instructionsSaving}>Search the full index</Button></div>}
          </section>
          {onOpenAttachmentMessage && <ProjectAttachmentsPanel key={activeProjectId} client={client} projectId={activeProjectId}
            onOpenMessage={onOpenAttachmentMessage} />}
          {onSelectAgent && <ProjectPersonalAgents client={client} projectId={activeProjectId} disabled={instructionsSaving}
            onSelectAgent={onSelectAgent} onBrowseAgents={onOpenAgents} />}
          {onSelectTask && <ProjectRecentTasks client={client} projectId={activeProjectId} disabled={instructionsSaving}
            onSelectTask={onSelectTask} onBrowseTasks={onOpenTasks} />}
          <ProjectHistoryPanel key={`history-${activeProjectId}`} client={client} projectId={activeProjectId}
            onTask={instructionsSaving ? undefined : onSelectTask} onArtifact={instructionsSaving ? undefined : onSelectArtifact} />
          {onReviewInboxItem && onOpenInbox && onOpenInboxQuestion && <ProjectPendingDecisions key={activeProjectId} client={client} projectId={activeProjectId}
            disabled={instructionsSaving} onReview={onReviewInboxItem} onOpenQuestion={onOpenInboxQuestion} onOpenInbox={onOpenInbox} />}
        </div>
      </section>
      <ProjectPrivacyControl key={`privacy-${activeProjectId}`} client={client} projectId={activeProjectId} />
      <ProjectPermissionsControl key={`permissions-${activeProjectId}`} client={client} projectId={activeProjectId} />
      <ProjectRepositoryControl key={`repository-${activeProjectId}`} client={client} projectId={activeProjectId} />
      <ProjectExecutionSettingsControl key={`execution-${activeProjectId}`} client={client} projectId={activeProjectId} />
      <RemoteResearchSources key={`research-${activeProjectId}`} client={client} projectId={activeProjectId}
        focusRequested={focusResearch} onFocused={onResearchFocused} />
      <ProjectSkillCatalog key={`skills-${activeProjectId}`} client={client} projectId={activeProjectId} />
      <ProjectDataExport key={`export-${activeProjectId}`} client={client} projectId={activeProjectId} />
      <ProjectInstructionsEditor key={activeProjectId} projectId={activeProjectId} value={instructions}
        loading={instructionsLoading} loadError={instructionsError} onDirtyChange={onInstructionsDirtyChange}
        onSave={onSaveInstructions} onReload={onReloadInstructions} />
    </section>}
    {!activeProjectId && !isLoading && projects.length > 0 && <p className="projects-summary-empty" role="status">Choose a project to see its live tasks, conversation, memories, indexed files, and agents.</p>}
  </section>;
}
