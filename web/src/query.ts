import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { isOrderedProjectEventPage } from './project-event-validation';
import type { createApi, AgentRunActivity, Conversation, ConversationView, KnowledgeSourceList, PersonalAgentEventTrigger, PersonalAgentSchedule, PersonalAgentTaskActivity, ProjectArtifact, ProjectArtifactVersions, ProjectEventHistoryPage, ProjectInstructions, Task } from './api';

type ApiClient = ReturnType<typeof createApi>;

export const queryKeys = {
  projects: ['projects'] as const,
  projectInstructions: (projectId: string) => ['projects', projectId, 'instructions'] as const,
  conversations: (projectId: string, view: ConversationView) => ['projects', projectId, 'conversations', view] as const,
  tasks: (projectId: string) => ['projects', projectId, 'tasks'] as const,
  inbox: (projectId: string) => ['projects', projectId, 'inbox'] as const,
  knowledgeSources: (projectId: string) => ['projects', projectId, 'knowledge', 'sources'] as const,
  artifacts: (projectId: string) => ['projects', projectId, 'artifacts'] as const,
  artifact: (projectId: string, artifactId: string) => ['projects', projectId, 'artifacts', artifactId] as const,
  artifactVersions: (projectId: string, artifactId: string) => ['projects', projectId, 'artifacts', artifactId, 'versions'] as const,
  artifactVersion: (projectId: string, artifactId: string, version: number) => ['projects', projectId, 'artifacts', artifactId, 'versions', version] as const,
  recentEvents: (projectId: string) => ['projects', projectId, 'events', 'recent'] as const,
  eventHistory: (projectId: string) => ['projects', projectId, 'events', 'history'] as const,
  personalAgents: (projectId: string) => ['projects', projectId, 'personal-agents'] as const,
  personalAgentActivity: (projectId: string) => ['projects', projectId, 'personal-agent-activity'] as const,
  agentRuns: (projectId: string) => ['projects', projectId, 'agent-run-activity'] as const,
  personalAgentTasks: (projectId: string, agentId: string) => ['projects', projectId, 'personal-agents', agentId, 'tasks'] as const,
  personalAgentSchedules: (projectId: string, agentId: string) => ['projects', projectId, 'personal-agents', agentId, 'schedules'] as const,
  personalAgentEventTriggers: (projectId: string, agentId: string) => ['projects', projectId, 'personal-agents', agentId, 'event-triggers'] as const,
  personalAgentDaemon: ['system', 'personal-agent-daemon'] as const
};

export function projectConversationsQueryOptions(client: ApiClient | null, projectId: string | null,
  view: ConversationView = 'active', enabled = true) {
  return queryOptions<Conversation[]>({
    queryKey: projectId ? queryKeys.conversations(projectId, view) : ['projects', 'none', 'conversations', view] as const,
    queryFn: async ({ signal }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      const result = await client.conversations(projectId, view, signal);
      if (result.conversations.some(conversation => conversation.projectId !== projectId)) {
        throw new Error('ECHA_PROJECT_CONVERSATION_SCOPE_INVALID');
      }
      return result.conversations;
    },
    enabled: client !== null && projectId !== null && enabled,
    staleTime: 5_000,
    refetchOnWindowFocus: true
  });
}

export function projectArtifactsQueryOptions(client: ApiClient | null, projectId: string | null) {
  return queryOptions({
    queryKey: projectId ? queryKeys.artifacts(projectId) : ['projects', 'none', 'artifacts'] as const,
    queryFn: async ({ signal }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.projectArtifacts(projectId, signal);
    },
    enabled: client !== null && projectId !== null,
    staleTime: 5_000,
    refetchOnWindowFocus: true,
    refetchInterval: false
  });
}

export function projectKnowledgeSourcesQueryOptions(client: ApiClient | null, projectId: string | null, enabled = true) {
  return queryOptions<KnowledgeSourceList>({
    queryKey: projectId ? queryKeys.knowledgeSources(projectId) : ['projects', 'none', 'knowledge', 'sources'] as const,
    queryFn: async ({ signal }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      const listing = await client.projectKnowledgeSources(projectId, signal);
      const invalid = !listing || typeof listing !== 'object' || listing.projectId !== projectId || !Array.isArray(listing.sources) || listing.sources.length > 100 ||
        typeof listing.truncated !== 'boolean' || listing.sources.some(source => {
          if (!source || typeof source !== 'object' || typeof source.path !== 'string' || typeof source.sourceId !== 'string' ||
              typeof source.sha256 !== 'string' || typeof source.bytes !== 'number' || typeof source.modifiedAt !== 'string' || typeof source.indexedAt !== 'string') return true;
          const segments = source.path.split('/');
          return !/^[1-9][0-9]{0,15}$/.test(source.sourceId) || !source.path || source.path.length > 1000 ||
            source.path.startsWith('/') || /^[a-z]:/iu.test(source.path) || source.path.includes('\\') ||
            source.path.includes('\0') || segments.some(segment => !segment || segment === '.' || segment === '..') ||
            !/^[a-f0-9]{64}$/.test(source.sha256) || !Number.isSafeInteger(source.bytes) || source.bytes < 0 || source.bytes > 256_000 ||
            !Number.isFinite(Date.parse(source.modifiedAt)) || !Number.isFinite(Date.parse(source.indexedAt));
        });
      if (invalid) throw new Error('ECHA_PROJECT_KNOWLEDGE_SCOPE_INVALID');
      return listing;
    },
    enabled: client !== null && projectId !== null && enabled,
    staleTime: 5_000,
    refetchOnWindowFocus: true,
    refetchInterval: false
  });
}

export function projectArtifactQueryOptions(client: ApiClient | null, projectId: string | null, artifactId: string | null) {
  return queryOptions({
    queryKey: projectId && artifactId ? queryKeys.artifact(projectId, artifactId) : ['projects', 'none', 'artifacts', 'none'] as const,
    queryFn: async ({ signal }) => {
      if (!client || !projectId || !artifactId) throw new Error('ECHA_PROJECT_ARTIFACT_NOT_READY');
      return client.getProjectArtifact(projectId, artifactId, signal);
    },
    enabled: client !== null && projectId !== null && artifactId !== null,
    staleTime: 5_000,
    refetchOnWindowFocus: true
  });
}

export function projectArtifactVersionsQueryOptions(client: ApiClient | null, projectId: string | null, artifactId: string | null) {
  return queryOptions<ProjectArtifactVersions>({
    queryKey: projectId && artifactId ? queryKeys.artifactVersions(projectId, artifactId) : ['projects', 'none', 'artifacts', 'none', 'versions'] as const,
    queryFn: async ({ signal }) => {
      if (!client || !projectId || !artifactId) throw new Error('ECHA_PROJECT_ARTIFACT_NOT_READY');
      return client.projectArtifactVersions(projectId, artifactId, signal);
    },
    enabled: client !== null && projectId !== null && artifactId !== null,
    staleTime: 5_000,
    refetchOnWindowFocus: true
  });
}

export function projectArtifactVersionQueryOptions(client: ApiClient | null, projectId: string | null,
  artifactId: string | null, version: number | null) {
  return queryOptions<{ artifact: ProjectArtifact }>({
    queryKey: projectId && artifactId && version !== null
      ? queryKeys.artifactVersion(projectId, artifactId, version)
      : ['projects', 'none', 'artifacts', 'none', 'versions', 'none'] as const,
    queryFn: async ({ signal }) => {
      if (!client || !projectId || !artifactId || version === null) throw new Error('ECHA_PROJECT_ARTIFACT_NOT_READY');
      return client.getProjectArtifactVersion(projectId, artifactId, version, signal);
    },
    enabled: client !== null && projectId !== null && artifactId !== null && version !== null,
    staleTime: 30_000,
    refetchOnWindowFocus: false
  });
}

export function projectsQueryOptions(client: ApiClient | null) {
  return queryOptions({
    queryKey: queryKeys.projects,
    queryFn: async ({ signal }) => {
      if (!client) throw new Error('ECHA_CLIENT_NOT_READY');
      const result = await client.projects(signal);
      return [...result.projects].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    },
    enabled: client !== null,
    staleTime: 20_000,
    refetchOnWindowFocus: true
  });
}

export function projectInstructionsQueryOptions(client: ApiClient | null, projectId: string | null) {
  return queryOptions<ProjectInstructions>({
    queryKey: projectId ? queryKeys.projectInstructions(projectId) : ['projects', 'none', 'instructions'] as const,
    queryFn: async ({ signal }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.projectInstructions(projectId, signal);
    },
    enabled: client !== null && projectId !== null,
    staleTime: 5_000,
    refetchOnWindowFocus: true
  });
}

const activeTaskStates = new Set<Task['state']>(['queued', 'running', 'waiting', 'verifying', 'recovering']);

export function taskRefetchInterval(tasks: readonly Task[] | undefined): number {
  return tasks?.some(task => activeTaskStates.has(task.state)) ? 2_000 : 15_000;
}

export function projectTasksQueryOptions(client: ApiClient | null, projectId: string | null) {
  return queryOptions({
    queryKey: projectId ? queryKeys.tasks(projectId) : ['projects', 'none', 'tasks'] as const,
    queryFn: async ({ signal }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      return (await client.tasks(projectId, signal)).tasks;
    },
    enabled: client !== null && projectId !== null,
    staleTime: 1_000,
    refetchOnWindowFocus: true,
    refetchInterval: query => taskRefetchInterval(query.state.data),
    refetchIntervalInBackground: false
  });
}

export function projectInboxQueryOptions(client: ApiClient | null, projectId: string | null) {
  return queryOptions({
    queryKey: projectId ? queryKeys.inbox(projectId) : ['projects', 'none', 'inbox'] as const,
    queryFn: async ({ signal }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.projectInbox(projectId, signal);
    },
    enabled: client !== null && projectId !== null,
    staleTime: 3_000,
    refetchOnWindowFocus: true,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false
  });
}

export function recentProjectEventsQueryOptions(client: ApiClient | null, projectId: string | null) {
  return queryOptions({
    queryKey: projectId ? queryKeys.recentEvents(projectId) : ['projects', 'none', 'events', 'recent'] as const,
    queryFn: async ({ signal }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      const page = await client.recentEvents(projectId, 100, signal);
      if (!isOrderedProjectEventPage(page?.events, projectId, 100)) throw new Error('ECHA_PROJECT_EVENT_PAGE_INVALID');
      return page.events;
    },
    enabled: client !== null && projectId !== null,
    staleTime: 10_000,
    refetchOnWindowFocus: true,
    refetchInterval: false
  });
}

const ACTIVITY_HISTORY_PAGE_SIZE = 50;

export function projectEventHistoryQueryOptions(client: ApiClient | null, projectId: string | null, enabled = true) {
  return infiniteQueryOptions({
    queryKey: projectId ? queryKeys.eventHistory(projectId) : ['projects', 'none', 'events', 'history'] as const,
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam, signal }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      const page = await client.eventHistory(projectId, ACTIVITY_HISTORY_PAGE_SIZE, pageParam, signal);
      const invalid = !page || !Array.isArray(page.events) || page.events.length > ACTIVITY_HISTORY_PAGE_SIZE ||
        typeof page.hasMore !== 'boolean' || !isOrderedProjectEventPage(page.events, projectId, ACTIVITY_HISTORY_PAGE_SIZE, pageParam) ||
        (page.hasMore ? !Number.isSafeInteger(page.nextCursor) || page.nextCursor !== page.events[0]?.sequence : page.nextCursor !== null) ||
        (page.hasMore && page.events.length !== ACTIVITY_HISTORY_PAGE_SIZE);
      if (invalid) throw new Error('ECHA_PROJECT_EVENT_HISTORY_INVALID');
      return page as ProjectEventHistoryPage;
    },
    getNextPageParam: (lastPage: ProjectEventHistoryPage) => lastPage.hasMore ? lastPage.nextCursor ?? undefined : undefined,
    enabled: client !== null && projectId !== null && enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}

export function personalAgentsQueryOptions(client: ApiClient | null, projectId: string | null) {
  return queryOptions({
    queryKey: projectId ? queryKeys.personalAgents(projectId) : ['projects', 'none', 'personal-agents'] as const,
    queryFn: async ({ signal }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      return (await client.personalAgents(projectId, signal)).agents;
    },
    enabled: client !== null && projectId !== null,
    staleTime: 5_000,
    refetchOnWindowFocus: true
  });
}

export function personalAgentActivityQueryOptions(client: ApiClient | null, projectId: string | null, enabled = true) {
  return queryOptions({
    queryKey: projectId ? queryKeys.personalAgentActivity(projectId) : ['projects', 'none', 'personal-agent-activity'] as const,
    queryFn: async ({ signal }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.personalAgentActivity(projectId, signal);
    },
    enabled: client !== null && projectId !== null && enabled,
    staleTime: 1_000,
    refetchOnWindowFocus: true,
    refetchInterval: query => {
      const items = query.state.data?.items as readonly PersonalAgentTaskActivity[] | undefined;
      return items?.some(item => activeTaskStates.has(item.state)) ? 2_000 : 15_000;
    },
    refetchIntervalInBackground: false
  });
}

export function agentRunActivityQueryOptions(client: ApiClient | null, projectId: string | null, enabled = true) {
  return infiniteQueryOptions({
    queryKey: projectId ? queryKeys.agentRuns(projectId) : ['projects', 'none', 'agent-run-activity'] as const,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ signal, pageParam }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      const page = await client.agentRunActivity(projectId, signal, pageParam);
      if (!page || !Array.isArray(page.items) || page.items.length > 50 || typeof page.truncated !== 'boolean' ||
          (page.truncated ? typeof page.nextCursor !== 'string' || !/^[A-Za-z0-9_-]{1,512}$/u.test(page.nextCursor) || page.nextCursor === pageParam || page.items.length !== 50 : page.nextCursor !== null) ||
          new Set(page.items.map(item => item.assignmentId)).size !== page.items.length) throw new Error('ECHA_AGENT_ACTIVITY_INVALID');
      return page;
    },
    getNextPageParam: lastPage => lastPage.nextCursor ?? undefined,
    enabled: client !== null && projectId !== null && enabled,
    staleTime: 1_000,
    refetchOnWindowFocus: true,
    refetchInterval: query => {
      const items = query.state.data?.pages.flatMap(page => page.items) as readonly AgentRunActivity[] | undefined;
      return items?.some(item => activeTaskStates.has(item.state)) ? 2_000 : 15_000;
    },
    refetchIntervalInBackground: false
  });
}

export function personalAgentTasksQueryOptions(client: ApiClient | null, projectId: string | null, agentId: string | null) {
  return queryOptions({
    queryKey: projectId && agentId ? queryKeys.personalAgentTasks(projectId, agentId) : ['projects', 'none', 'personal-agent-tasks'] as const,
    queryFn: async ({ signal }) => {
      if (!client || !projectId || !agentId) throw new Error('ECHA_AGENT_NOT_READY');
      return (await client.personalAgentTasks(projectId, agentId, signal)).tasks;
    },
    enabled: client !== null && projectId !== null && agentId !== null,
    staleTime: 1_000,
    refetchOnWindowFocus: true,
    refetchInterval: query => taskRefetchInterval(query.state.data),
    refetchIntervalInBackground: false
  });
}

export function personalAgentSchedulesQueryOptions(client: ApiClient | null, projectId: string | null, agentId: string | null) {
  return queryOptions({
    queryKey: projectId && agentId ? queryKeys.personalAgentSchedules(projectId, agentId) : ['projects', 'none', 'personal-agent-schedules'] as const,
    queryFn: async ({ signal }) => {
      if (!client || !projectId || !agentId) throw new Error('ECHA_AGENT_NOT_READY');
      return (await client.personalAgentSchedules(projectId, agentId, signal)).schedules;
    },
    enabled: client !== null && projectId !== null && agentId !== null,
    staleTime: 2_000,
    refetchOnWindowFocus: true,
    refetchInterval: query => {
      const schedules = query.state.data as readonly PersonalAgentSchedule[] | undefined;
      return schedules?.some(schedule => schedule.state === 'scheduled') ? 3_000 : false;
    },
    refetchIntervalInBackground: false
  });
}

export function personalAgentEventTriggersQueryOptions(client: ApiClient | null, projectId: string | null, agentId: string | null) {
  return queryOptions({
    queryKey: projectId && agentId ? queryKeys.personalAgentEventTriggers(projectId, agentId) : ['projects', 'none', 'personal-agent-event-triggers'] as const,
    queryFn: async ({ signal }) => {
      if (!client || !projectId || !agentId) throw new Error('ECHA_AGENT_NOT_READY');
      return (await client.personalAgentEventTriggers(projectId, agentId, signal)).triggers;
    },
    enabled: client !== null && projectId !== null && agentId !== null,
    staleTime: 2_000,
    refetchOnWindowFocus: true,
    refetchInterval: query => {
      const triggers = query.state.data as readonly PersonalAgentEventTrigger[] | undefined;
      return triggers?.some(trigger => trigger.state === 'enabled') ? 5_000 : false;
    },
    refetchIntervalInBackground: false
  });
}

export function personalAgentDaemonQueryOptions(client: ApiClient | null, enabled = true) {
  return queryOptions({
    queryKey: queryKeys.personalAgentDaemon,
    queryFn: async ({ signal }) => {
      if (!client) throw new Error('ECHA_CLIENT_NOT_READY');
      return client.backgroundDaemonStatus(signal);
    },
    enabled: client !== null && enabled,
    staleTime: 1_000,
    refetchInterval: query => {
      const status = query.state.data;
      return status?.enabled || status?.running ? 2_000 : 15_000;
    },
    refetchOnWindowFocus: true,
    refetchIntervalInBackground: false
  });
}

export function updateQueryList<T>(current: T[] | undefined, update: T[] | ((current: T[]) => T[])): T[] {
  return typeof update === 'function' ? update(current ?? []) : update;
}
