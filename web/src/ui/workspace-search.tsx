import { useEffect, useState } from 'react';
import { queryOptions, useQuery } from '@tanstack/react-query';
import type { createApi, KnowledgeSearchResult, MemoryItem, SemanticKnowledgeStatus, Task } from '../api';
import { semanticKnowledgeKey, type KnowledgeSearchMode } from './knowledge-search-controls';

type MessageMatch = Awaited<ReturnType<ReturnType<typeof createApi>['searchConversationMessages']>>['matches'][number];

export function normalizeWorkspaceQuery(value: string) {
  return value.trim().slice(0, 120);
}

/** Report partial failures explicitly so an unavailable source is never counted
 * as an authoritative empty result. */
export function workspaceSearchSummary(ready: boolean, loading: boolean, count: number, failed: number): string {
  if (!ready || loading) return 'Searching project…';
  const matches = `${count} project ${count === 1 ? 'match' : 'matches'}`;
  if (failed === 3 && count === 0) return 'Project search is unavailable. Retry the individual searches below.';
  if (failed) return `${matches} from available sources. ${failed} ${failed === 1 ? 'source is' : 'sources are'} unavailable.`;
  return matches;
}

export type WorkspaceSearchProps = {
  client: ReturnType<typeof createApi>; projectId: string;
  onOpenMessage: (conversationId: string, messageId: string) => void;
  tasks: readonly Task[];
  onOpenTask: (taskId: string) => void;
  onOpenMemory: (memoryId: string) => void;
};
export type OpenWorkspaceFile = (sourceId: string, sha256: string, startLine: number, endLine: number) => void;

export function isWorkspaceSemanticReady(status: SemanticKnowledgeStatus | undefined): boolean {
  return status?.configured === true && !status.configurationError && status.state === 'ready';
}

/** Keep method and project in the cache key and propagate query cancellation to the API. */
export function workspaceFileSearchOptions(client: ReturnType<typeof createApi>, projectId: string, query: string, mode: KnowledgeSearchMode) {
  return queryOptions({ queryKey: ['workspace-search', projectId, 'files', mode, query] as const,
    queryFn: ({ signal }) => client.searchKnowledge(projectId, query, mode, signal), staleTime: 0, gcTime: 0 });
}

export function WorkspaceFileSearchMethod({ mode, onChange, status, statusError, onRetry }: {
  mode: KnowledgeSearchMode; onChange: (mode: KnowledgeSearchMode) => void;
  status: SemanticKnowledgeStatus | undefined; statusError: boolean; onRetry: () => void;
}) {
  const semanticReady = !statusError && isWorkspaceSemanticReady(status);
  return <div className="workspace-file-search-mode">
    <label htmlFor="workspace-file-search-mode">File search method</label>{' '}
    <select id="workspace-file-search-mode" value={mode} onChange={event => onChange(event.target.value as KnowledgeSearchMode)}>
      <option value="lexical">Keyword</option>
      <option value="semantic" disabled={!semanticReady}>Meaning{semanticReady ? '' : ' (local index required)'}</option>
      <option value="hybrid" disabled={!semanticReady}>Hybrid · keyword and meaning{semanticReady ? '' : ' (local index required)'}</option>
    </select>
    {statusError && <p className="help-text">Could not check the local semantic index. <button type="button" onClick={onRetry}>Retry index status</button></p>}
    {mode !== 'lexical' && !semanticReady && <p role="alert">Meaning and hybrid search require a ready local index. Select Keyword or refresh the local index status.</p>}
  </div>;
}

export function useDebouncedWorkspaceQuery(value: string): string {
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(normalizeWorkspaceQuery(value)), 250);
    return () => window.clearTimeout(timer);
  }, [value]);
  return query;
}

/** Search only the selected project. The caller keys this component by project and mounts it while open. */
export function matchingWorkspaceTasks(tasks: readonly Task[], projectId: string, query: string): Task[] {
  const needle = normalizeWorkspaceQuery(query).toLocaleLowerCase();
  if (needle.length < 2) return [];
  return tasks.filter(task => task.projectId === projectId && task.objective.toLocaleLowerCase().includes(needle))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)).slice(0, 11);
}

export function WorkspaceSearch({ client, projectId, tasks, value, onOpenMessage, onOpenFile, onOpenTask, onOpenMemory }: WorkspaceSearchProps & { value: string; onOpenFile: OpenWorkspaceFile }) {
  const [fileMode, setFileMode] = useState<KnowledgeSearchMode>('lexical');
  const query = useDebouncedWorkspaceQuery(value);
  const ready = query.length >= 2 && query === normalizeWorkspaceQuery(value);
  const activeQuery = ready ? query : '';
  const messages = useQuery({ queryKey: ['workspace-search', projectId, 'messages', activeQuery], enabled: ready,
    queryFn: ({ signal }) => client.searchConversationMessages(projectId, query, 'active', signal), staleTime: 0, gcTime: 0 });
  const semanticStatus = useQuery({ queryKey: semanticKnowledgeKey(projectId), enabled: ready,
    queryFn: ({ signal }) => client.knowledgeSemanticStatus(projectId, signal), staleTime: 0 });
  const semanticReady = !semanticStatus.isError && isWorkspaceSemanticReady(semanticStatus.data?.status);
  const fileSearchBlocked = fileMode !== 'lexical' && !semanticReady;
  const files = useQuery({ ...workspaceFileSearchOptions(client, projectId, activeQuery, fileMode), enabled: ready && !fileSearchBlocked });
  const memories = useQuery({ queryKey: ['workspace-search', projectId, 'memories', activeQuery], enabled: ready,
    queryFn: ({ signal }) => client.searchWorkspaceMemories(projectId, query, signal), staleTime: 0, gcTime: 0 });
  const taskMatches = ready ? matchingWorkspaceTasks(tasks, projectId, query) : [];
  const loading = ready && (messages.isFetching || (!fileSearchBlocked && files.isFetching) || memories.isFetching ||
    (fileSearchBlocked && semanticStatus.isPending));
  const count = (ready && !messages.isError ? Math.min(messages.data?.matches.length ?? 0, 10) : 0) +
    (ready && !fileSearchBlocked && !files.isError ? Math.min(files.data?.results.length ?? 0, 10) : 0) +
    (ready && !memories.isError ? Math.min(memories.data?.memories.length ?? 0, 10) : 0) + Math.min(taskMatches.length, 10);
  const failed = ready ? [messages.isError, fileSearchBlocked || files.isError, memories.isError].filter(Boolean).length : 0;
  if (normalizeWorkspaceQuery(value).length < 2) return <p className="help-text">Enter at least two characters to search this project’s active chats, indexed files, tasks and saved memories.</p>;
  return <section className="workspace-search-results" aria-label="Project search results">
    <WorkspaceFileSearchMethod mode={fileMode} onChange={setFileMode} status={semanticStatus.data?.status}
      statusError={semanticStatus.isError} onRetry={() => void semanticStatus.refetch()} />
    <p role="status" aria-live="polite">{workspaceSearchSummary(ready, loading, count, failed)}</p>
    {ready && messages.isError && <p role="alert">Chat search failed. <button type="button" onClick={() => void messages.refetch()}>Retry chats</button></p>}
    {ready && !fileSearchBlocked && files.isError && <p role="alert">File search failed. <button type="button" onClick={() => void files.refetch()}>Retry files</button></p>}
    {ready && memories.isError && <p role="alert">Memory search failed. <button type="button" onClick={() => void memories.refetch()}>Retry memories</button></p>}
    <WorkspaceTaskMemoryMatches tasks={taskMatches} memories={ready && !memories.isError ? memories.data?.memories ?? [] : []}
      projectId={projectId} onOpenTask={onOpenTask} onOpenMemory={onOpenMemory} />
    <WorkspaceSearchMatches messages={ready && !messages.isError ? messages.data?.matches ?? [] : []}
      files={ready && !fileSearchBlocked && !files.isError ? files.data?.results ?? [] : []} truncated={ready && !!messages.data?.truncated}
      onOpenMessage={onOpenMessage} onOpenFile={onOpenFile} />
    {ready && !fileSearchBlocked && files.data?.needsSync && <p role="status">Some changed files were withheld. Refresh the project index to include them.</p>}
  </section>;
}

export function WorkspaceTaskMemoryMatches({ tasks, memories, projectId, onOpenTask, onOpenMemory }: {
  tasks: readonly Task[]; memories: readonly MemoryItem[]; projectId: string;
  onOpenTask: (taskId: string) => void; onOpenMemory: (memoryId: string) => void;
}) {
  const scopedTasks = tasks.filter(task => task.projectId === projectId);
  const scopedMemories = memories.filter(memory => memory.projectId === projectId);
  return <>
    {!!scopedTasks.length && <><h3>Tasks</h3><ul aria-label="Matching tasks">{scopedTasks.slice(0, 10).map(task => <li key={task.id}>
      <button type="button" data-palette-result onClick={() => onOpenTask(task.id)}><strong>{task.objective}</strong><span>{task.state}</span></button>
    </li>)}</ul>{scopedTasks.length > 10 && <p className="help-text">Showing up to 10 task matches.</p>}</>}
    {!!scopedMemories.length && <><h3>Saved memories</h3><ul aria-label="Matching memories">{scopedMemories.slice(0, 10).map(memory => <li key={memory.id}>
      <button type="button" data-palette-result onClick={() => onOpenMemory(memory.id)}><strong>{memory.content.slice(0, 120)}</strong><span>{memory.memoryType}</span></button>
    </li>)}</ul>{scopedMemories.length > 10 && <p className="help-text">Showing up to 10 memory matches.</p>}</>}
  </>;
}

export function WorkspaceSearchMatches({ messages, files, truncated, onOpenMessage, onOpenFile }: {
  messages: MessageMatch[]; files: KnowledgeSearchResult[]; truncated: boolean;
} & Pick<WorkspaceSearchProps, 'onOpenMessage'> & { onOpenFile: OpenWorkspaceFile }) {
  return <>
    {!!messages.length && <><h3>Chat messages</h3><ul aria-label="Matching messages">
      {messages.slice(0, 10).map(match => <li key={match.messageId}><button type="button" data-palette-result onClick={() => onOpenMessage(match.conversationId, match.messageId)}>
        <strong>{match.title || 'Untitled conversation'}</strong><span>{match.excerpt}</span></button></li>)}
    </ul>{(truncated || messages.length > 10) && <p className="help-text">Showing up to 10 recent messages.</p>}</>}
    {!!files.length && <><h3>Indexed files</h3><ul aria-label="Matching files">
      {files.slice(0, 10).map(file => <li key={`${file.sourceId}:${file.sha256}`}><button type="button" data-palette-result
        onClick={() => onOpenFile(file.sourceId, file.sha256, file.startLine, file.endLine)}><strong>{file.path}</strong><span>{file.excerpt}</span></button></li>)}
    </ul>{files.length > 10 && <p className="help-text">Showing up to 10 file matches.</p>}</>}
  </>;
}
