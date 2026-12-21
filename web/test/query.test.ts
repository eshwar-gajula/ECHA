import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query';
import { createApi, type Conversation, type PersonalAgentDaemonStatus, type PersonalAgentEventTrigger, type PersonalAgentSchedule, type Project, type ProjectArtifactList, type ProjectEvent, type Task } from '../src/api.js';
import { agentRunActivityQueryOptions, personalAgentActivityQueryOptions, personalAgentDaemonQueryOptions, personalAgentEventTriggersQueryOptions, personalAgentSchedulesQueryOptions, personalAgentTasksQueryOptions, personalAgentsQueryOptions, projectArtifactsQueryOptions, projectConversationsQueryOptions, projectEventHistoryQueryOptions, projectInstructionsQueryOptions, projectKnowledgeSourcesQueryOptions, projectTasksQueryOptions, projectsQueryOptions, queryKeys, taskRefetchInterval, updateQueryList } from '../src/query.js';
import { buttonVariants } from '../src/ui/button.js';
import { cn } from '../src/lib/utils.js';

function createClient(overrides: Partial<ReturnType<typeof createApi>> = {}): ReturnType<typeof createApi> {
  return {
    ...createApi('test-token'),
    ...overrides
  };
}

test('project query sorts workspace data and passes TanStack cancellation to fetch', async () => {
  let receivedSignal: AbortSignal | undefined;
  const projects: Project[] = [
    { id: 'older', name: 'Older', createdAt: '2026-01-01T00:00:00.000Z' },
    { id: 'newer', name: 'Newer', createdAt: '2026-02-01T00:00:00.000Z' }
  ];
  const client = createClient({ projects: async signal => { receivedSignal = signal; return { projects }; } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    const projectOptions = projectsQueryOptions(client);
    assert.equal(projectOptions.refetchOnWindowFocus, true);
    const result = await queryClient.fetchQuery(projectOptions);
    assert.deepEqual(result.map(project => project.id), ['newer', 'older']);
    assert.ok(receivedSignal instanceof AbortSignal);
    assert.deepEqual(queryKeys.projects, ['projects']);
  } finally { queryClient.clear(); }
});

test('project instructions query is isolated per project, disabled without selection, and forwards TanStack cancellation', async () => {
  const calls: Array<{ projectId: string; signal?: AbortSignal }> = [];
  const client = createClient({ projectInstructions: async (projectId, signal) => {
    calls.push({ projectId, signal });
    return { instructions: `Instructions for ${projectId}`, revision: projectId === 'project-a' ? 2 : 0, updatedAt: null };
  } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    assert.equal(projectInstructionsQueryOptions(client, null).enabled, false);
    await queryClient.fetchQuery(projectInstructionsQueryOptions(client, 'project-a'));
    await queryClient.fetchQuery(projectInstructionsQueryOptions(client, 'project-b'));
    assert.deepEqual(queryClient.getQueryData(queryKeys.projectInstructions('project-a')),
      { instructions: 'Instructions for project-a', revision: 2, updatedAt: null });
    assert.deepEqual(queryClient.getQueryData(queryKeys.projectInstructions('project-b')),
      { instructions: 'Instructions for project-b', revision: 0, updatedAt: null });
    assert.deepEqual(queryKeys.projectInstructions('project-a'), ['projects', 'project-a', 'instructions']);
    assert.deepEqual(calls.map(call => call.projectId), ['project-a', 'project-b']);
    assert.ok(calls.every(call => call.signal instanceof AbortSignal));
    assert.equal(projectInstructionsQueryOptions(client, 'project-a').refetchOnWindowFocus, true);
  } finally { queryClient.clear(); }
});

test('activity history infinite query validates pages, isolates projects, and follows exclusive cursors with cancellation', async () => {
  const calls: Array<{ projectId: string; limit: number; beforeSequence?: number; signal?: AbortSignal }> = [];
  const makeEvent = (scopeId: string, sequence: number): ProjectEvent => ({ version: 1, sequence, id: `${scopeId}-event-${sequence}`,
    scopeId, correlationId: `correlation-${sequence}`, type: 'task.created', payload: {}, createdAt: '2026-12-14T10:00:00.000Z' });
  const client = createClient({ eventHistory: async (projectId, limit, beforeSequence, signal) => {
    calls.push({ projectId, limit, beforeSequence, signal });
    if (projectId === 'project-a' && beforeSequence === undefined) {
      return { events: Array.from({ length: 50 }, (_, index) => makeEvent(projectId, 51 + index)), hasMore: true, nextCursor: 51 };
    }
    if (projectId === 'project-a' && beforeSequence === 51) {
      return { events: Array.from({ length: 50 }, (_, index) => makeEvent(projectId, 1 + index)), hasMore: false, nextCursor: null };
    }
    return { events: [makeEvent(projectId, 1)], hasMore: false, nextCursor: null };
  } });
  const wrongScope = createClient({ eventHistory: async () => ({
    events: [{ ...makeEvent('project-b', 1) }], hasMore: false, nextCursor: null
  }) });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const optionsA = projectEventHistoryQueryOptions(client, 'project-a');
  const observer = new InfiniteQueryObserver(queryClient, optionsA);
  try {
    assert.equal(projectEventHistoryQueryOptions(client, null).enabled, false);
    const firstResult = await observer.refetch();
    assert.equal(firstResult.data?.pages[0]?.events.length, 50);
    assert.equal(firstResult.data?.pages[0]?.hasMore, true);
    assert.deepEqual(firstResult.data?.pageParams, [undefined]);
    const secondResult = await observer.fetchNextPage();
    assert.equal(secondResult.data?.pages.length, 2);
    assert.equal(secondResult.data?.pages[1]?.events.length, 50);
    assert.deepEqual(secondResult.data?.pageParams, [undefined, 51]);
    assert.ok(secondResult.data?.pages[1]?.events.every(event => event.sequence < 51));
    await queryClient.fetchInfiniteQuery(projectEventHistoryQueryOptions(client, 'project-b'));
    assert.deepEqual(queryClient.getQueryData(queryKeys.eventHistory('project-b'))?.pages[0]?.events.map(event => event.scopeId), ['project-b']);
    assert.deepEqual(calls.map(({ projectId, limit, beforeSequence }) => ({ projectId, limit, beforeSequence })), [
      { projectId: 'project-a', limit: 50, beforeSequence: undefined },
      { projectId: 'project-a', limit: 50, beforeSequence: 51 },
      { projectId: 'project-b', limit: 50, beforeSequence: undefined }
    ]);
    assert.ok(calls.every(call => call.signal instanceof AbortSignal), 'TanStack cancellation reaches each history request.');
    await assert.rejects(queryClient.fetchInfiniteQuery(projectEventHistoryQueryOptions(wrongScope, 'project-c')),
      /ECHA_PROJECT_EVENT_HISTORY_INVALID/u);
    assert.equal(queryClient.getQueryData(queryKeys.eventHistory('project-c')), undefined,
      'a malformed scope response is not inserted into the requested project cache');
  } finally {
    observer.destroy();
    queryClient.clear();
  }
});

test('project conversation queries stay isolated by project and lifecycle view and reject cross-project rows', async () => {
  const calls: Array<{ projectId: string; view: string; signal?: AbortSignal }> = [];
  const conversation = (projectId: string, id: string): Conversation => ({ id, projectId, title: `Conversation ${projectId}`,
    parentId: null, createdAt: '2026-12-14T00:00:00.000Z', archivedAt: null, deletedAt: null,
    isTemporary: false, expiresAt: null, mode: 'chat' });
  const client = createClient({ conversations: async (projectId, view, signal) => {
    calls.push({ projectId, view, signal });
    return { conversations: [conversation(projectId, `${view}-${projectId}`)] };
  } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    assert.equal(projectConversationsQueryOptions(client, null).enabled, false);
    assert.equal(projectConversationsQueryOptions(client, 'project-a', 'active', false).enabled, false);
    await queryClient.fetchQuery(projectConversationsQueryOptions(client, 'project-a'));
    await queryClient.fetchQuery(projectConversationsQueryOptions(client, 'project-a', 'archived'));
    await queryClient.fetchQuery(projectConversationsQueryOptions(client, 'project-b'));
    assert.deepEqual(queryClient.getQueryData(queryKeys.conversations('project-a', 'active'))?.map(item => item.id), ['active-project-a']);
    assert.deepEqual(queryClient.getQueryData(queryKeys.conversations('project-a', 'archived'))?.map(item => item.id), ['archived-project-a']);
    assert.deepEqual(queryClient.getQueryData(queryKeys.conversations('project-b', 'active'))?.map(item => item.id), ['active-project-b']);
    assert.deepEqual(calls.map(call => [call.projectId, call.view]), [
      ['project-a', 'active'], ['project-a', 'archived'], ['project-b', 'active']
    ]);
    assert.ok(calls.every(call => call.signal instanceof AbortSignal));
    const wrongProject = createClient({ conversations: async () => ({ conversations: [conversation('project-b', 'leaked')] }) });
    await assert.rejects(queryClient.fetchQuery(projectConversationsQueryOptions(wrongProject, 'project-c')), /ECHA_PROJECT_CONVERSATION_SCOPE_INVALID/);
    assert.equal(queryClient.getQueryData(queryKeys.conversations('project-c', 'active')), undefined);
  } finally { queryClient.clear(); }
});

test('indexed source queries stay project scoped, bounded, cancellable and reject cross-project metadata', async () => {
  const calls: Array<{ projectId: string; signal?: AbortSignal }> = [];
  const source = (projectId: string, sourceId: string) => ({ sourceId, path: `docs/${sourceId}.md`, sha256: 'a'.repeat(64), bytes: 20,
    modifiedAt: '2026-12-05T00:00:00.000Z', indexedAt: '2026-12-05T00:00:01.000Z' });
  const client = createClient({ projectKnowledgeSources: async (projectId, signal) => {
    calls.push({ projectId, signal });
    return { projectId, sources: [source(projectId, projectId === 'project-a' ? '1' : '2')], truncated: false };
  } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    assert.equal(projectKnowledgeSourcesQueryOptions(client, null).enabled, false);
    assert.equal(projectKnowledgeSourcesQueryOptions(client, 'project-a', false).enabled, false);
    await queryClient.fetchQuery(projectKnowledgeSourcesQueryOptions(client, 'project-a'));
    await queryClient.fetchQuery(projectKnowledgeSourcesQueryOptions(client, 'project-b'));
    assert.deepEqual(queryClient.getQueryData(queryKeys.knowledgeSources('project-a'))?.sources.map(item => item.sourceId), ['1']);
    assert.deepEqual(queryClient.getQueryData(queryKeys.knowledgeSources('project-b'))?.sources.map(item => item.sourceId), ['2']);
    assert.deepEqual(calls.map(call => call.projectId), ['project-a', 'project-b']);
    assert.ok(calls.every(call => call.signal instanceof AbortSignal));
    const wrongProject = createClient({ projectKnowledgeSources: async () => ({ projectId: 'project-b', sources: [source('project-b', '3')], truncated: false }) });
    await assert.rejects(queryClient.fetchQuery(projectKnowledgeSourcesQueryOptions(wrongProject, 'project-c')), /ECHA_PROJECT_KNOWLEDGE_SCOPE_INVALID/);
    const invalidPath = createClient({ projectKnowledgeSources: async () => ({ projectId: 'project-c',
      sources: [{ ...source('project-c', '4'), path: '../private.md' }], truncated: false }) });
    await assert.rejects(queryClient.fetchQuery(projectKnowledgeSourcesQueryOptions(invalidPath, 'project-c')), /ECHA_PROJECT_KNOWLEDGE_SCOPE_INVALID/);
    assert.equal(queryClient.getQueryData(queryKeys.knowledgeSources('project-c')), undefined);
  } finally { queryClient.clear(); }
});

test('task cache is isolated by project and the query forwards cancellation', async () => {
  const received: Array<{ projectId: string; signal: AbortSignal | undefined }> = [];
  const client = createClient({
    tasks: async (projectId, signal) => {
      received.push({ projectId, signal });
      return { tasks: [{ id: `task-${projectId}` } as Task] };
    }
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    await queryClient.fetchQuery(projectTasksQueryOptions(client, 'project-a'));
    await queryClient.fetchQuery(projectTasksQueryOptions(client, 'project-b'));
    assert.deepEqual(queryClient.getQueryData(queryKeys.tasks('project-a')), [{ id: 'task-project-a' }]);
    assert.deepEqual(queryClient.getQueryData(queryKeys.tasks('project-b')), [{ id: 'task-project-b' }]);
    assert.deepEqual(received.map(item => item.projectId), ['project-a', 'project-b']);
    assert.ok(received.every(item => item.signal instanceof AbortSignal));
  } finally { queryClient.clear(); }
});

test('artifact query cache is isolated by project, bounded to an explicit project and forwards cancellation', async () => {
  const calls: Array<{ projectId: string; signal?: AbortSignal }> = [];
  const client = createClient({ projectArtifacts: async (projectId, signal) => {
    calls.push({ projectId, signal });
    return { artifacts: [{ id: `artifact-${projectId}` } as never], truncated: false } as ProjectArtifactList;
  } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    assert.equal(projectArtifactsQueryOptions(client, null).enabled, false);
    await queryClient.fetchQuery(projectArtifactsQueryOptions(client, 'project-a'));
    await queryClient.fetchQuery(projectArtifactsQueryOptions(client, 'project-b'));
    assert.deepEqual(queryClient.getQueryData(queryKeys.artifacts('project-a'))?.artifacts.map(item => item.id), ['artifact-project-a']);
    assert.deepEqual(queryClient.getQueryData(queryKeys.artifacts('project-b'))?.artifacts.map(item => item.id), ['artifact-project-b']);
    assert.deepEqual(calls.map(call => call.projectId), ['project-a', 'project-b']);
    assert.ok(calls.every(call => call.signal instanceof AbortSignal));
    assert.equal(projectArtifactsQueryOptions(client, 'project-a').refetchInterval, false);
  } finally { queryClient.clear(); }
});

test('personal-agent profiles and task histories are isolated by project and agent', async () => {
  const calls: Array<{ kind: string; projectId: string; agentId?: string; signal?: AbortSignal }> = [];
  const client = createClient({
    personalAgents: async (projectId, signal) => { calls.push({ kind: 'profiles', projectId, signal }); return { agents: [{ id: `agent-${projectId}`, projectId } as never] }; },
    personalAgentTasks: async (projectId, agentId, signal) => {
      calls.push({ kind: 'tasks', projectId, agentId, signal });
      return { tasks: [{ id: `task-${projectId}-${agentId}` } as Task] };
    }
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    await queryClient.fetchQuery(personalAgentsQueryOptions(client, 'project-a'));
    await queryClient.fetchQuery(personalAgentsQueryOptions(client, 'project-b'));
    await queryClient.fetchQuery(personalAgentTasksQueryOptions(client, 'project-a', 'agent-a'));
    await queryClient.fetchQuery(personalAgentTasksQueryOptions(client, 'project-a', 'agent-b'));
    assert.deepEqual(queryClient.getQueryData(queryKeys.personalAgents('project-a')), [{ id: 'agent-project-a', projectId: 'project-a' }]);
    assert.deepEqual(queryClient.getQueryData(queryKeys.personalAgents('project-b')), [{ id: 'agent-project-b', projectId: 'project-b' }]);
    assert.deepEqual(queryClient.getQueryData(queryKeys.personalAgentTasks('project-a', 'agent-a')), [{ id: 'task-project-a-agent-a' }]);
    assert.deepEqual(queryClient.getQueryData(queryKeys.personalAgentTasks('project-a', 'agent-b')), [{ id: 'task-project-a-agent-b' }]);
    assert.deepEqual(calls.map(call => [call.kind, call.projectId, call.agentId]), [
      ['profiles', 'project-a', undefined], ['profiles', 'project-b', undefined],
      ['tasks', 'project-a', 'agent-a'], ['tasks', 'project-a', 'agent-b']
    ]);
    assert.ok(calls.every(call => call.signal instanceof AbortSignal));
  } finally { queryClient.clear(); }
});

test('personal-agent schedule queries stay isolated by project and profile and forward cancellation', async () => {
  const schedule = (projectId: string, agentId: string): PersonalAgentSchedule => ({
    id: `schedule-${projectId}-${agentId}`, projectId, agentId, objective: 'Run one check', localDateTime: '2026-12-12T10:00',
    timeZone: 'Asia/Kolkata', disambiguation: null, dueAt: '2026-12-12T04:30:00.000Z', misfirePolicy: 'run_once',
    backgroundAllowed: false, state: 'scheduled', taskId: null, createdAt: '2026-12-11T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z', promotedAt: null,
    recurrence: null, occurrenceIndex: 0, occurrenceCount: 0, lastTaskId: null, terminalReason: null
  });
  const calls: Array<{ projectId: string; agentId: string; signal?: AbortSignal }> = [];
  const client = createClient({ personalAgentSchedules: async (projectId, agentId, signal) => {
    calls.push({ projectId, agentId, signal });
    return { schedules: [schedule(projectId, agentId)], truncated: false };
  } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    const disabled = personalAgentSchedulesQueryOptions(client, 'project-a', null);
    assert.equal(disabled.enabled, false);
    await queryClient.fetchQuery(personalAgentSchedulesQueryOptions(client, 'project-a', 'agent-a'));
    await queryClient.fetchQuery(personalAgentSchedulesQueryOptions(client, 'project-a', 'agent-b'));
    await queryClient.fetchQuery(personalAgentSchedulesQueryOptions(client, 'project-b', 'agent-a'));
    assert.deepEqual(queryClient.getQueryData(queryKeys.personalAgentSchedules('project-a', 'agent-a'))?.map(item => item.id), ['schedule-project-a-agent-a']);
    assert.deepEqual(queryClient.getQueryData(queryKeys.personalAgentSchedules('project-a', 'agent-b'))?.map(item => item.id), ['schedule-project-a-agent-b']);
    assert.deepEqual(queryClient.getQueryData(queryKeys.personalAgentSchedules('project-b', 'agent-a'))?.map(item => item.id), ['schedule-project-b-agent-a']);
    assert.deepEqual(calls.map(call => [call.projectId, call.agentId]), [['project-a', 'agent-a'], ['project-a', 'agent-b'], ['project-b', 'agent-a']]);
    assert.ok(calls.every(call => call.signal instanceof AbortSignal));
  } finally { queryClient.clear(); }
});

test('personal-agent event-trigger queries isolate project/profile data and forward cancellation', async () => {
  const trigger = (projectId: string, agentId: string): PersonalAgentEventTrigger => ({
    id: `trigger-${projectId}-${agentId}`, projectId, agentId, eventType: 'task.failed', objective: 'Review failed work',
    backgroundAllowed: false, notificationsEnabled: true, quietHours: null, state: 'enabled', lastSequence: 4,
    createdAt: '2026-12-11T00:00:00.000Z', updatedAt: '2026-12-11T00:00:00.000Z'
  });
  const calls: Array<{ projectId: string; agentId: string; signal?: AbortSignal }> = [];
  const client = createClient({ personalAgentEventTriggers: async (projectId, agentId, signal) => {
    calls.push({ projectId, agentId, signal });
    return { triggers: [trigger(projectId, agentId)], truncated: false };
  } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    assert.equal(personalAgentEventTriggersQueryOptions(client, 'project-a', null).enabled, false);
    await queryClient.fetchQuery(personalAgentEventTriggersQueryOptions(client, 'project-a', 'agent-a'));
    await queryClient.fetchQuery(personalAgentEventTriggersQueryOptions(client, 'project-a', 'agent-b'));
    await queryClient.fetchQuery(personalAgentEventTriggersQueryOptions(client, 'project-b', 'agent-a'));
    assert.deepEqual(queryClient.getQueryData(queryKeys.personalAgentEventTriggers('project-a', 'agent-a'))?.map(item => item.id), ['trigger-project-a-agent-a']);
    assert.deepEqual(queryClient.getQueryData(queryKeys.personalAgentEventTriggers('project-a', 'agent-b'))?.map(item => item.id), ['trigger-project-a-agent-b']);
    assert.deepEqual(queryClient.getQueryData(queryKeys.personalAgentEventTriggers('project-b', 'agent-a'))?.map(item => item.id), ['trigger-project-b-agent-a']);
    assert.deepEqual(calls.map(call => [call.projectId, call.agentId]), [['project-a', 'agent-a'], ['project-a', 'agent-b'], ['project-b', 'agent-a']]);
    assert.ok(calls.every(call => call.signal instanceof AbortSignal));
  } finally { queryClient.clear(); }
});

test('personal-agent activity uses one bounded project query and can pause outside Home', async () => {
  const calls: Array<{ projectId: string; signal?: AbortSignal }> = [];
  const client = createClient({ personalAgentActivity: async (projectId, signal) => {
    calls.push({ projectId, signal });
    return { items: [{ taskId: 'task-a', agentName: 'Research agent', state: 'running', updatedAt: '2026-12-11T00:00:00.000Z' }], truncated: false };
  } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    const disabled = personalAgentActivityQueryOptions(client, 'project-a', false);
    assert.equal(disabled.enabled, false);
    const options = personalAgentActivityQueryOptions(client, 'project-a');
    assert.equal(options.enabled, true);
    const result = await queryClient.fetchQuery(options);
    assert.equal(result.items[0]?.agentName, 'Research agent');
    assert.deepEqual(queryClient.getQueryData(queryKeys.personalAgentActivity('project-a')), result);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.projectId, 'project-a');
    assert.ok(calls[0]?.signal instanceof AbortSignal);
  } finally { queryClient.clear(); }
});

test('delegated-agent activity stays project scoped, forwards cancellation, and pauses outside Activity', async () => {
  const calls: Array<{ projectId: string; signal?: AbortSignal }> = [];
  const item = { assignmentId: 'assignment-1', parentTaskId: 'parent-1', childTaskId: 'child-1',
    parentTitle: 'Prepare release notes', objective: 'Check the release build', specialist: 'testing' as const,
    state: 'running' as const, createdAt: '2026-12-12T00:00:00.000Z', updatedAt: '2026-12-12T00:01:00.000Z',
    progress: { completed: 0, total: 1 }, currentStep: 'Run the build',
    latestEventType: 'task.plan-step-started', latestEventAt: '2026-12-12T00:01:00.000Z' };
  const client = createClient({ agentRunActivity: async (projectId, signal) => {
    calls.push({ projectId, signal });
    return { items: [item], truncated: false, nextCursor: null };
  } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    assert.equal(agentRunActivityQueryOptions(client, 'project-a', false).enabled, false);
    const options = agentRunActivityQueryOptions(client, 'project-a');
    assert.equal(options.enabled, true);
    const result = await queryClient.fetchInfiniteQuery(options);
    assert.deepEqual(result.pages[0]?.items, [item]);
    assert.deepEqual(queryClient.getQueryData(queryKeys.agentRuns('project-a')), result);
    assert.deepEqual(calls.map(call => call.projectId), ['project-a']);
    assert.ok(calls[0]?.signal instanceof AbortSignal);
    assert.equal(typeof options.refetchInterval, 'function', 'Activity refreshes from durable task state while it is open.');
  } finally { queryClient.clear(); }
});

test('specialist history follows project-scoped cursors and rejects invalid continuation pages', async () => {
  const calls: Array<{ projectId: string; cursor?: string; signal?: AbortSignal }> = [];
  const item = (index: number) => ({ assignmentId: `assignment-${index}`, parentTaskId: 'parent', childTaskId: `child-${index}`,
    parentTitle: 'Parent', objective: `Check ${index}`, specialist: 'testing' as const, state: 'completed' as const,
    createdAt: '2026-12-12T00:00:00.000Z', updatedAt: '2026-12-12T00:00:00.000Z', progress: null,
    currentStep: null, latestEventType: null, latestEventAt: null });
  const client = createClient({ agentRunActivity: async (projectId, signal, cursor) => {
    calls.push({ projectId, signal, cursor });
    return cursor ? { items: [item(50)], truncated: false, nextCursor: null }
      : { items: Array.from({ length: 50 }, (_, index) => item(index)), truncated: true, nextCursor: 'cursor-1' };
  } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    const options = agentRunActivityQueryOptions(client, 'project-a');
    const first = await queryClient.fetchInfiniteQuery(options);
    const cursor = options.getNextPageParam(first.pages[0]!, first.pages, first.pageParams[0], first.pageParams);
    assert.equal(cursor, 'cursor-1');
    const page = await options.queryFn({ pageParam: cursor, signal: new AbortController().signal } as never);
    assert.equal(page.items[0]?.assignmentId, 'assignment-50');
    assert.deepEqual(calls.map(({ projectId, cursor }) => [projectId, cursor]), [['project-a', undefined], ['project-a', 'cursor-1']]);
    assert.ok(calls.every(call => call.signal instanceof AbortSignal));
    const broken = createClient({ agentRunActivity: async () => ({ items: [item(1)], truncated: true, nextCursor: 'cursor-1' }) });
    await assert.rejects(queryClient.fetchInfiniteQuery(agentRunActivityQueryOptions(broken, 'project-b')), /ECHA_AGENT_ACTIVITY_INVALID/u);
    assert.equal(queryClient.getQueryData(queryKeys.agentRuns('project-b')), undefined);
  } finally { queryClient.clear(); }
});

test('background-daemon status is opt-in to active views, refreshes while visible, and slows when disabled', () => {
  const client = createClient();
  const options = personalAgentDaemonQueryOptions(client);
  const paused = personalAgentDaemonQueryOptions(client, false);
  assert.equal(options.enabled, true);
  assert.equal(paused.enabled, false);
  assert.equal(options.refetchIntervalInBackground, false);
  assert.equal(typeof options.refetchInterval, 'function');
  if (typeof options.refetchInterval !== 'function') throw new Error('Expected an adaptive worker status interval.');
  const queryWith = (data?: PersonalAgentDaemonStatus) => ({ state: { data } }) as unknown as Parameters<typeof options.refetchInterval>[0];
  assert.equal(options.refetchInterval(queryWith()), 15_000);
  assert.equal(options.refetchInterval(queryWith({ enabled: false, running: false, activeTaskId: null, activeProjectId: null,
    lastHeartbeatAt: null, errorCode: null, authorizedQueuedTasks: 1 })), 15_000);
  assert.equal(options.refetchInterval(queryWith({ enabled: true, running: false, activeTaskId: null, activeProjectId: null,
    lastHeartbeatAt: null, errorCode: null, authorizedQueuedTasks: 0 })), 2_000);
  assert.equal(options.refetchInterval(queryWith({ enabled: true, running: true, activeTaskId: 'task-1', activeProjectId: 'project-1',
    lastHeartbeatAt: '2026-12-11T00:00:00.000Z', errorCode: null, authorizedQueuedTasks: 0 })), 2_000);
});

test('task and agent activity refresh quickly while a task is recovering', () => {
  const client = createClient();
  const recovering = [{ id: 'task-a', taskId: 'task-a', state: 'recovering' }];
  assert.equal(taskRefetchInterval(recovering as unknown as Parameters<typeof taskRefetchInterval>[0]), 2_000);
  const options = personalAgentActivityQueryOptions(client, 'project-a');
  if (typeof options.refetchInterval !== 'function') throw new Error('Expected an adaptive interval.');
  const query = { state: { data: { items: recovering } } } as unknown as Parameters<typeof options.refetchInterval>[0];
  assert.equal(options.refetchInterval(query), 2_000);
});

test('task query failures remain errors instead of becoming cached empty results', async () => {
  const client = createClient({ tasks: async () => { throw new Error('offline'); } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const options = projectTasksQueryOptions(client, 'project-a');
  try {
    await assert.rejects(queryClient.fetchQuery(options), /offline/);
    assert.equal(queryClient.getQueryState(options.queryKey)?.status, 'error');
    assert.equal(queryClient.getQueryData(options.queryKey), undefined);
  } finally { queryClient.clear(); }
});

test('active tasks refresh quickly, idle projects refresh less often, and cancellation aborts fetch', async () => {
  assert.equal(taskRefetchInterval(undefined), 15_000);
  assert.equal(taskRefetchInterval([{ id: 'done', state: 'completed' } as Task]), 15_000);
  assert.equal(taskRefetchInterval([{ id: 'queued', state: 'queued' } as Task]), 2_000);

  let aborted = false;
  const client = createClient({
    tasks: async (_projectId, signal) => new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => { aborted = true; reject(new DOMException('Cancelled', 'AbortError')); }, { once: true });
    })
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const options = projectTasksQueryOptions(client, 'project-a');
  try {
    const pending = queryClient.fetchQuery(options);
    await Promise.resolve();
    await queryClient.cancelQueries({ queryKey: options.queryKey });
    await assert.rejects(pending);
    assert.equal(aborted, true);
  } finally { queryClient.clear(); }
});

test('UI primitives expose keyboard focus treatment and merge conflicting utilities', () => {
  assert.match(buttonVariants({ variant: 'default' }), /focus-visible:ring-2/);
  assert.match(buttonVariants({ variant: 'destructive' }), /bg-red-700/);
  assert.equal(cn('px-4 text-sm', 'px-2 text-base'), 'px-2 text-base');
  assert.deepEqual(updateQueryList([1], current => [...current, 2]), [1, 2]);
});
