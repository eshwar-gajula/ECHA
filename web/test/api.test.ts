import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { afterEach, test } from 'node:test';

const fixtureCredential = randomBytes(32).toString('hex');
import { ApiError, createApi, effectiveTaskExecutionEngine, readOpenAiEvent, safeMessageCitations, MAX_ATTACHMENT_UPLOAD_BYTES, MAX_DOCUMENT_UPLOAD_BYTES, taskExecutionRequiresModel,
  MAX_PROJECT_ARTIFACT_BYTES, MAX_SANDBOX_HTML_APP_BYTES, type NewPersonalAgentEventTrigger, type PersonalAgentEventTrigger, type ProjectArtifact, type Task } from '../src/api';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('workspace metadata export requires explicit scope and validates the returned project and size', async () => {
  const client = createApi('workspace-export-client-fixture');
  const controller = new AbortController();
  let calls = 0;
  globalThis.fetch = (async (input, init) => {
    calls++;
    assert.equal(String(input), '/v1/projects/project%20%2F1/workspace/export');
    assert.equal(init?.method, 'POST');
    assert.equal(init?.cache, 'no-store');
    assert.equal(init?.signal, controller.signal);
    assert.equal(new Headers(init?.headers).get('authorization'), ("Bearer " + "workspace-export-client-fixture"));
    assert.deepEqual(JSON.parse(String(init?.body)), { sections: ['conversations'] });
    return Response.json({ schemaVersion: 1, kind: 'echa-project-workspace-metadata', project: { id: 'project /1' }, sections: ['conversations'] });
  }) as typeof fetch;
  await assert.rejects(client.exportProjectWorkspace('project /1', []), ApiError);
  await assert.rejects(client.exportProjectWorkspace('project /1', ['conversations', 'conversations']), ApiError);
  assert.equal(calls, 0);
  const result = await client.exportProjectWorkspace('project /1', ['conversations'], controller.signal);
  assert.equal(result.fileName, 'echa-workspace-export.json');
  assert.equal(result.blob.type, 'application/json');
  globalThis.fetch = (async () => Response.json({ schemaVersion: 1, kind: 'echa-project-workspace-metadata', project: { id: 'other' }, sections: ['conversations'] })) as typeof fetch;
  await assert.rejects(client.exportProjectWorkspace('project /1', ['conversations']), ApiError);
  globalThis.fetch = (async () => new Response('x'.repeat(1024 * 1024 + 1), { headers: { 'content-type': 'application/json' } })) as typeof fetch;
  await assert.rejects(client.exportProjectWorkspace('project /1', ['conversations']), ApiError);
});

test('project requests include bearer auth and no-store caching', async () => {
  let authorization = '';
  let cache: RequestCache | undefined;
  globalThis.fetch = (async (_input, init) => {
    authorization = new Headers(init?.headers).get('authorization') ?? '';
    cache = init?.cache;
    return Response.json({ projects: [] });
  }) as typeof fetch;
  assert.deepEqual((await createApi(fixtureCredential).projects()).projects, []);
  assert.equal(authorization, `Bearer ${fixtureCredential}`);
  assert.equal(cache, 'no-store');
});

test('local browser status uses an authenticated, cancellable runtime request', async () => {
  let request: { path: string; authorization: string | null; cache?: RequestCache; signal?: AbortSignal } | undefined;
  globalThis.fetch = (async (input, init) => {
    request = { path: new URL(String(input), 'http://localhost').pathname,
      authorization: new Headers(init?.headers).get('authorization'), cache: init?.cache, signal: init?.signal ?? undefined };
    return Response.json({ available: true, accessScope: 'one-task-at-a-time', networkScope: 'loopback-only', sessionLifetime: 'task' });
  }) as typeof fetch;
  const controller = new AbortController();
  const status = await createApi('browser-status-client-token').browserRuntimeStatus(controller.signal);
  assert.deepEqual(status, { available: true, accessScope: 'one-task-at-a-time', networkScope: 'loopback-only', sessionLifetime: 'task' });
  assert.deepEqual(request, { path: '/v1/system/browser/status', authorization: ("Bearer " + "browser-status-client-token"),
    cache: 'no-store', signal: controller.signal });
});

test('project instructions use an encoded project route, forward cancellation, and preserve expected revisions', async () => {
  const requests: Array<{ path: string; method: string; authorization: string | null; body: unknown; signal?: AbortSignal }> = [];
  const initial = { instructions: '', revision: 0, updatedAt: null };
  const controller = new AbortController();
  globalThis.fetch = (async (input, init) => {
    requests.push({ path: new URL(String(input), 'http://localhost').pathname, method: init?.method ?? 'GET',
      authorization: new Headers(init?.headers).get('authorization'), body: init?.body ? JSON.parse(String(init.body)) : null,
      signal: init?.signal ?? undefined });
    return Response.json(initial);
  }) as typeof fetch;
  const client = createApi('instructions-test-token');
  assert.deepEqual(await client.projectInstructions('project / one', controller.signal), initial);
  const updated = { instructions: 'Use project sources.', revision: 1, updatedAt: '2026-12-13T00:01:00.000Z' };
  globalThis.fetch = (async (input, init) => {
    requests.push({ path: new URL(String(input), 'http://localhost').pathname, method: init?.method ?? 'GET',
      authorization: new Headers(init?.headers).get('authorization'), body: init?.body ? JSON.parse(String(init.body)) : null,
      signal: init?.signal ?? undefined });
    return Response.json(updated);
  }) as typeof fetch;
  assert.deepEqual(await client.saveProjectInstructions('project / one', { instructions: updated.instructions, revision: 0 }, controller.signal), updated);
  assert.deepEqual(requests.map(({ path, method, authorization, body }) => ({ path, method, authorization, body })), [
    { path: '/v1/projects/project%20%2F%20one/instructions', method: 'GET', authorization: ("Bearer " + "instructions-test-token"), body: null },
    { path: '/v1/projects/project%20%2F%20one/instructions', method: 'PUT', authorization: ("Bearer " + "instructions-test-token"), body: { instructions: updated.instructions, revision: 0 } }
  ]);
  assert.ok(requests.every(request => request.signal === controller.signal));

  globalThis.fetch = (async () => Response.json({ error: 'REVISION_CONFLICT' }, { status: 409 })) as typeof fetch;
  await assert.rejects(client.saveProjectInstructions('project / one', { instructions: 'Stale draft', revision: 0 }),
    error => error instanceof ApiError && error.status === 409 && error.code === 'REVISION_CONFLICT');
});

test('activity history uses an encoded authenticated project route and forwards query cancellation', async () => {
  const requests: Array<{ path: string; search: string; authorization: string | null; cache?: RequestCache; signal?: AbortSignal }> = [];
  const page = { events: [], hasMore: true, nextCursor: 123 };
  globalThis.fetch = (async (input, init) => {
    const url = new URL(String(input), 'http://localhost');
    requests.push({ path: url.pathname, search: url.search, authorization: new Headers(init?.headers).get('authorization'),
      cache: init?.cache, signal: init?.signal ?? undefined });
    return Response.json(page);
  }) as typeof fetch;
  const controller = new AbortController();
  assert.deepEqual(await createApi('activity-history-test-token').eventHistory('project / one', 20, 123, controller.signal), page);
  assert.deepEqual(requests, [{ path: '/v1/projects/project%20%2F%20one/events/history', search: '?limit=20&beforeSequence=123',
    authorization: ("Bearer " + "activity-history-test-token"), cache: 'no-store', signal: controller.signal }]);
});

test('task pause and resume use revision-checked project routes', async () => {
  const requests: Array<{ path: string; method?: string; authorization: string | null; body: unknown }> = [];
  const original: Task = { id: 'task / one', projectId: 'project / one', objective: 'Review the release', state: 'queued',
    revision: 4, evidence: null, createdAt: '2026-12-13T00:00:00.000Z', updatedAt: '2026-12-13T00:00:00.000Z' };
  globalThis.fetch = (async (input, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) as { state: Task['state']; revision: number } : { state: 'queued', revision: 0 };
    requests.push({ path: new URL(String(input), 'http://localhost').pathname, method: init?.method,
      authorization: new Headers(init?.headers).get('authorization'), body });
    const updated: Task = { ...original, state: body.state, revision: body.revision + 1,
      updatedAt: '2026-12-13T00:01:00.000Z' };
    return Response.json(updated);
  }) as typeof fetch;
  const client = createApi('task-state-client-token');
  const paused = await client.transitionTask(original.projectId, original, 'paused');
  const resumed = await client.transitionTask(original.projectId, paused, 'queued');
  assert.equal(paused.state, 'paused');
  assert.equal(paused.revision, 5);
  assert.equal(resumed.state, 'queued');
  assert.equal(resumed.revision, 6);
  assert.deepEqual(requests, [
    { path: '/v1/projects/project%20%2F%20one/tasks/task%20%2F%20one/transition', method: 'POST',
      authorization: ("Bearer " + "task-state-client-token"), body: { state: 'paused', revision: 4 } },
    { path: '/v1/projects/project%20%2F%20one/tasks/task%20%2F%20one/transition', method: 'POST',
      authorization: ("Bearer " + "task-state-client-token"), body: { state: 'queued', revision: 5 } }
  ]);
});

test('generated HTML app creation is authenticated, bounded, cancellable, and accepts only an opaque local URL', async () => {
  let request: { path: string; method: string; authorization: string | null; body: unknown; signal?: AbortSignal } | undefined;
  const capability = { url: `/sandbox-apps/${'A'.repeat(43)}`, expiresAt: new Date(Date.now() + 120_000).toISOString() };
  globalThis.fetch = (async (input, init) => {
    request = { path: new URL(String(input), 'http://localhost').pathname, method: init?.method ?? 'GET',
      authorization: new Headers(init?.headers).get('authorization'), body: init?.body ? JSON.parse(String(init.body)) : null,
      signal: init?.signal ?? undefined };
    return Response.json(capability, { status: 201 });
  }) as typeof fetch;
  const controller = new AbortController();
  assert.equal(await createApi('echa-test').createSandboxHtmlApp('<main>App</main>', controller.signal), capability.url);
  assert.deepEqual({ path: request?.path, method: request?.method, authorization: request?.authorization, body: request?.body }, {
    path: '/v1/sandbox-apps', method: 'POST', authorization: ("Bearer " + "echa-test"), body: { html: '<main>App</main>' }
  });
  assert.equal(request?.signal, controller.signal);

  let calls = 0;
  globalThis.fetch = (async () => { calls += 1; return Response.json(capability, { status: 201 }); }) as typeof fetch;
  await assert.rejects(createApi('echa-test').createSandboxHtmlApp('x'.repeat(MAX_SANDBOX_HTML_APP_BYTES + 1)),
    error => error instanceof ApiError && error.status === 413);
  assert.equal(calls, 0, 'Oversized app source is rejected before making an authenticated request.');

  globalThis.fetch = (async () => Response.json({ ...capability, url: 'https://attacker.invalid/app' }, { status: 201 })) as typeof fetch;
  await assert.rejects(createApi('echa-test').createSandboxHtmlApp('<p>App</p>'),
    error => error instanceof ApiError && error.status === 502);
});

test('personal-agent API scopes profiles and tasks, preserves snapshots, and reports cancellation requests', async () => {
  const profile = { id: 'agent-1', projectId: 'project / one', name: 'Research partner', goal: 'Keep evidence organized',
    personality: 'Calm', instructions: 'Cite claims', privacy: 'local-only' as const, state: 'active' as const,
    createdAt: '2026-12-11T00:00:00.000Z', updatedAt: '2026-12-11T00:00:00.000Z' };
  const context = { name: profile.name, goal: profile.goal, personality: profile.personality, instructions: profile.instructions, privacy: profile.privacy };
  const task = { id: 'task-1', projectId: profile.projectId, objective: 'Compare two options', state: 'queued' as const,
    revision: 0, evidence: null, createdAt: profile.createdAt, updatedAt: profile.updatedAt, personalAgentContextSnapshot: context };
  const requests: Array<{ path: string; method: string; authorization: string | null; idempotencyKey: string | null; body: unknown }> = [];
  globalThis.fetch = (async (input, init) => {
    const method = init?.method ?? 'GET';
    requests.push({ path: new URL(String(input), 'http://localhost').pathname, method,
      authorization: new Headers(init?.headers).get('authorization'), idempotencyKey: new Headers(init?.headers).get('idempotency-key'),
      body: init?.body ? JSON.parse(String(init.body)) as unknown : null });
    if (method === 'PATCH') return Response.json({ agent: { ...profile, state: 'paused' }, cancellationRequested: true });
    if (method === 'POST' && String(input).includes('/tasks')) return Response.json({ task });
    if (method === 'POST') return Response.json({ agent: profile });
    if (String(input).includes('/tasks')) return Response.json({ tasks: [task] });
    return Response.json({ agents: [profile] });
  }) as typeof fetch;

  const api = createApi('personal-agent-client-token');
  assert.deepEqual(await api.personalAgents('project / one'), { agents: [profile] });
  assert.deepEqual(await api.createPersonalAgent('project / one', { name: profile.name, goal: profile.goal }), { agent: profile });
  assert.deepEqual(await api.updatePersonalAgent('project / one', profile.id, { state: 'paused' }),
    { agent: { ...profile, state: 'paused' }, cancellationRequested: true });
  assert.deepEqual(await api.personalAgentTasks('project / one', profile.id), { tasks: [task] });
  assert.deepEqual(await api.createPersonalAgentTask('project / one', profile.id, task.objective, 'agent-task-key-1'), { task });
  assert.deepEqual(requests, [
    { path: '/v1/projects/project%20%2F%20one/personal-agents', method: 'GET', authorization: ("Bearer " + "personal-agent-client-token"), idempotencyKey: null, body: null },
    { path: '/v1/projects/project%20%2F%20one/personal-agents', method: 'POST', authorization: ("Bearer " + "personal-agent-client-token"), idempotencyKey: null, body: { name: profile.name, goal: profile.goal } },
    { path: '/v1/projects/project%20%2F%20one/personal-agents/agent-1', method: 'PATCH', authorization: ("Bearer " + "personal-agent-client-token"), idempotencyKey: null, body: { state: 'paused' } },
    { path: '/v1/projects/project%20%2F%20one/personal-agents/agent-1/tasks', method: 'GET', authorization: ("Bearer " + "personal-agent-client-token"), idempotencyKey: null, body: null },
    { path: '/v1/projects/project%20%2F%20one/personal-agents/agent-1/tasks', method: 'POST', authorization: ("Bearer " + "personal-agent-client-token"), idempotencyKey: 'agent-task-key-1', body: { objective: task.objective } }
  ]);
});

test('personal-agent schedule client uses encoded project routes and idempotency for creation', async () => {
  const schedule = { id: 'schedule-1', projectId: 'project / one', agentId: 'agent-1', objective: 'Review one update',
    localDateTime: '2026-12-12T10:30', timeZone: 'Asia/Kolkata', disambiguation: null, dueAt: '2026-12-12T05:00:00.000Z',
    misfirePolicy: 'run_once' as const, backgroundAllowed: false, state: 'scheduled' as const, taskId: null,
    createdAt: '2026-12-11T00:00:00.000Z', updatedAt: '2026-12-11T00:00:00.000Z', promotedAt: null,
    recurrence: null, occurrenceIndex: 0, occurrenceCount: 0, lastTaskId: null, terminalReason: null };
  const requests: Array<{ path: string; method: string; key: string | null; body: unknown }> = [];
  globalThis.fetch = (async (input, init) => {
    const url = new URL(String(input), 'http://localhost');
    requests.push({ path: url.pathname, method: init?.method ?? 'GET', key: new Headers(init?.headers).get('idempotency-key'),
      body: init?.body ? JSON.parse(String(init.body)) as unknown : null });
    if (init?.method === 'DELETE') return Response.json({ schedule: { ...schedule, state: 'disabled' } });
    if (init?.method === 'POST') return Response.json({ schedule }, { status: 201 });
    return Response.json({ schedules: [schedule], truncated: false });
  }) as typeof fetch;
  const api = createApi('schedule-client-token');
  const input = { objective: schedule.objective, localDateTime: schedule.localDateTime, timeZone: schedule.timeZone,
    misfirePolicy: schedule.misfirePolicy, backgroundAllowed: false };
  assert.deepEqual(await api.personalAgentSchedules('project / one', 'agent-1'), { schedules: [schedule], truncated: false });
  assert.deepEqual(await api.createPersonalAgentSchedule('project / one', 'agent-1', input, 'schedule-key-1'), { schedule });
  assert.equal((await api.disablePersonalAgentSchedule('project / one', 'agent-1', 'schedule-1')).schedule.state, 'disabled');
  assert.deepEqual(requests, [
    { path: '/v1/projects/project%20%2F%20one/personal-agents/agent-1/schedules', method: 'GET', key: null, body: null },
    { path: '/v1/projects/project%20%2F%20one/personal-agents/agent-1/schedules', method: 'POST', key: 'schedule-key-1', body: input },
    { path: '/v1/projects/project%20%2F%20one/personal-agents/agent-1/schedules/schedule-1', method: 'DELETE', key: null, body: null }
  ]);
});

test('personal-agent schedule client serializes a weekly recurrence rule', async () => {
  let body: unknown;
  globalThis.fetch = (async (_input, init) => {
    body = JSON.parse(String(init?.body)) as unknown;
    return Response.json({ schedule: { id: 'weekly-1' } }, { status: 201 });
  }) as typeof fetch;
  const api = createApi('schedule-client-token');
  const input = { objective: 'Review weekly updates', localDateTime: '2026-12-14T09:00', timeZone: 'Asia/Kolkata',
    disambiguation: 'earlier' as const, recurrence: { frequency: 'weekly' as const, weekdays: [1, 3, 5] },
    misfirePolicy: 'run_once' as const, backgroundAllowed: false };
  await api.createPersonalAgentSchedule('project-a', 'agent-a', input, 'weekly-key');
  assert.deepEqual(body, input);
});

test('personal-agent event-trigger client scopes routes and sends authenticated idempotent requests', async () => {
  const trigger: PersonalAgentEventTrigger = {
    id: 'trigger / one', projectId: 'project / one', agentId: 'agent / one', eventType: 'task.failed',
    objective: 'Review failed work', backgroundAllowed: false, notificationsEnabled: true,
    quietHours: { start: '22:00', end: '07:00', timeZone: 'Asia/Kolkata' }, state: 'enabled', lastSequence: 12,
    createdAt: '2026-12-11T00:00:00.000Z', updatedAt: '2026-12-11T00:00:00.000Z'
  };
  const requests: Array<{ path: string; method: string; authorization: string | null; key: string | null; cache: RequestCache | undefined; body: unknown }> = [];
  globalThis.fetch = (async (input, init) => {
    requests.push({ path: new URL(String(input), 'http://localhost').pathname, method: init?.method ?? 'GET',
      authorization: new Headers(init?.headers).get('authorization'), key: new Headers(init?.headers).get('idempotency-key'),
      cache: init?.cache, body: init?.body ? JSON.parse(String(init.body)) as unknown : null });
    if (init?.method === 'DELETE') return Response.json({ trigger: { ...trigger, state: 'disabled' }, cancellationRequested: true });
    if (init?.method === 'POST') return Response.json({ trigger }, { status: 201 });
    return Response.json({ triggers: [trigger], truncated: false });
  }) as typeof fetch;
  const api = createApi('event-trigger-client-token');
  const signal = new AbortController().signal;
  const input: NewPersonalAgentEventTrigger = {
    eventType: 'task.failed', objective: trigger.objective, backgroundAllowed: false,
    notificationsEnabled: true, quietHours: trigger.quietHours
  };

  assert.deepEqual(await api.personalAgentEventTriggers('project / one', 'agent / one', signal), { triggers: [trigger], truncated: false });
  assert.deepEqual(await api.createPersonalAgentEventTrigger('project / one', 'agent / one', input, 'trigger-key-1'), { trigger });
  assert.equal((await api.revokePersonalAgentEventTrigger('project / one', 'agent / one', 'trigger / one')).cancellationRequested, true);
  assert.deepEqual(requests, [
    { path: '/v1/projects/project%20%2F%20one/personal-agents/agent%20%2F%20one/event-triggers', method: 'GET',
      authorization: ("Bearer " + "event-trigger-client-token"), key: null, cache: 'no-store', body: null },
    { path: '/v1/projects/project%20%2F%20one/personal-agents/agent%20%2F%20one/event-triggers', method: 'POST',
      authorization: ("Bearer " + "event-trigger-client-token"), key: 'trigger-key-1', cache: 'no-store', body: input },
    { path: '/v1/projects/project%20%2F%20one/personal-agents/agent%20%2F%20one/event-triggers/trigger%20%2F%20one', method: 'DELETE',
      authorization: ("Bearer " + "event-trigger-client-token"), key: null, cache: 'no-store', body: null }
  ]);
});

test('background-agent client reads status and sends authenticated opt-in and task-level permission changes', async () => {
  const status = { enabled: false, running: false, activeTaskId: null, activeProjectId: null,
    lastHeartbeatAt: null, errorCode: null, authorizedQueuedTasks: 0 };
  const requests: Array<{ path: string; method: string; authorization: string | null; body: unknown }> = [];
  globalThis.fetch = (async (input, init) => {
    requests.push({ path: new URL(String(input), 'http://localhost').pathname, method: init?.method ?? 'GET',
      authorization: new Headers(init?.headers).get('authorization'), body: init?.body ? JSON.parse(String(init.body)) as unknown : null });
    return new URL(String(input), 'http://localhost').pathname.endsWith('/background')
      ? Response.json({ task: { id: 'task-1', personalAgentBackgroundAllowed: true }, cancellationRequested: false })
      : Response.json(status);
  }) as typeof fetch;

  const api = createApi('background-client-token');
  assert.deepEqual(await api.backgroundDaemonStatus(), status);
  assert.deepEqual(await api.setBackgroundDaemonEnabled(true), status);
  assert.deepEqual(await api.setPersonalAgentTaskBackground('project / one', 'agent-1', 'task-1', true),
    { task: { id: 'task-1', personalAgentBackgroundAllowed: true }, cancellationRequested: false });
  assert.deepEqual(requests, [
    { path: '/v1/system/background-daemon', method: 'GET', authorization: ("Bearer " + "background-client-token"), body: null },
    { path: '/v1/system/background-daemon', method: 'PUT', authorization: ("Bearer " + "background-client-token"), body: { enabled: true } },
    { path: '/v1/projects/project%20%2F%20one/personal-agents/agent-1/tasks/task-1/background', method: 'PATCH',
      authorization: ("Bearer " + "background-client-token"), body: { allowed: true } }
  ]);
});

test('personal-agent activity requests are project scoped and use authenticated no-store reads', async () => {
  let requestPath = '';
  let authorization = '';
  let cache: RequestCache | undefined;
  globalThis.fetch = (async (input, init) => {
    requestPath = String(input);
    authorization = new Headers(init?.headers).get('authorization') ?? '';
    cache = init?.cache;
    return Response.json({ items: [{ taskId: 'task-1', agentName: 'Research agent', state: 'running', updatedAt: '2026-12-11T00:00:00.000Z' }], truncated: false });
  }) as typeof fetch;

  const result = await createApi('agent-activity-client-token').personalAgentActivity('project / one');
  assert.deepEqual(result.items.map(item => item.agentName), ['Research agent']);
  assert.equal(result.items[0]?.state, 'running');
  assert.equal(requestPath, '/v1/projects/project%20%2F%20one/personal-agent-activity');
  assert.equal(authorization, ("Bearer " + "agent-activity-client-token"));
  assert.equal(cache, 'no-store');
});

test('delegated-agent activity requests use an encoded project route and authenticated no-store reads', async () => {
  let requestPath = '';
  let authorization = '';
  let cache: RequestCache | undefined;
  const activity = { items: [{ assignmentId: 'assignment-1', parentTaskId: 'parent-1', childTaskId: 'child-1',
    parentTitle: 'Parent task', objective: 'Run the checks', specialist: 'testing', state: 'running',
    createdAt: '2026-12-12T00:00:00.000Z', updatedAt: '2026-12-12T00:01:00.000Z',
    progress: { completed: 0, total: 1 }, currentStep: 'Run the tests',
    latestEventType: 'task.plan-step-started', latestEventAt: '2026-12-12T00:01:00.000Z' }], truncated: false, nextCursor: null };
  globalThis.fetch = (async (input, init) => {
    requestPath = String(input);
    authorization = new Headers(init?.headers).get('authorization') ?? '';
    cache = init?.cache;
    return Response.json(activity);
  }) as typeof fetch;

  assert.deepEqual(await createApi('agent-runs-token').agentRunActivity('project / one'), activity);
  assert.equal(requestPath, '/v1/projects/project%20%2F%20one/agent-activity');
  assert.equal(authorization, ("Bearer " + "agent-runs-token"));
  assert.equal(cache, 'no-store');
  await createApi('agent-runs-token').agentRunActivity('project / one', undefined, 'a_b-1');
  assert.equal(requestPath, '/v1/projects/project%20%2F%20one/agent-activity?cursor=a_b-1&limit=50');
});

test('model discovery retains only server-advertised reasoning effort metadata', async () => {
  const providers = [{ providerId: 'ollama', status: 'available' as const, models: [
    { id: 'reasoning-model', providerId: 'ollama', kind: 'local' as const, capabilities: ['chat', 'reasoning-effort'], reasoningEfforts: ['low', 'high'] as const },
    { id: 'automatic-model', providerId: 'ollama', kind: 'local' as const, capabilities: ['chat', 'reasoning-effort'] },
    { id: 'legacy-model', providerId: 'ollama', kind: 'local' as const },
    { id: 'non-chat-model', providerId: 'ollama', kind: 'local' as const, capabilities: [] as string[] }
  ] }];
  let requestPath = '';
  globalThis.fetch = (async input => { requestPath = String(input); return Response.json({ providers }); }) as typeof fetch;
  const result = await createApi('model-discovery-token').models();
  assert.equal(requestPath, '/v1/models?privacy=local-only', 'model discovery defaults to the local-only boundary');
  assert.deepEqual(result.providers[0]?.models, providers[0]?.models,
    'The client preserves enumerated choices and does not invent choices from a capability marker when effort metadata is omitted.');
  await createApi('model-discovery-token').models('cloud-assisted');
  assert.equal(requestPath, '/v1/models?privacy=cloud-assisted', 'gateway discovery requires an explicit cloud-assisted mode');
});

test('Codex connection probe uses the authenticated local API without sending task data', async () => {
  let requestPath = '';
  let requestMethod = '';
  let authorization = '';
  globalThis.fetch = (async (input, init) => {
    requestPath = String(input);
    requestMethod = init?.method ?? 'GET';
    authorization = new Headers(init?.headers).get('authorization') ?? '';
    return Response.json({ available: true, version: '0.174.0-alpha.17', transport: 'stdio', inferenceStarted: false });
  }) as typeof fetch;
  const result = await createApi('codex-probe-token').probeCodexAppServer();
  assert.deepEqual(result, { available: true, version: '0.174.0-alpha.17', transport: 'stdio', inferenceStarted: false });
  assert.equal(requestPath, '/v1/system/codex-app-server/probe');
  assert.equal(requestMethod, 'POST');
  assert.equal(authorization, ("Bearer " + "codex-probe-token"));
});

test('Codex Engineering availability uses the authenticated status endpoint and forwards query cancellation', async () => {
  let requestPath = '';
  let requestMethod = '';
  let authorization = '';
  let cache: RequestCache | undefined;
  let signalSeen: AbortSignal | null | undefined;
  const signal = new AbortController().signal;
  globalThis.fetch = (async (input, init) => {
    requestPath = String(input);
    requestMethod = init?.method ?? 'GET';
    authorization = new Headers(init?.headers).get('authorization') ?? '';
    cache = init?.cache;
    signalSeen = init?.signal;
    return Response.json({ available: false, reason: 'CODEX_MCP_ISOLATION_UNVERIFIED' });
  }) as typeof fetch;

  const result = await createApi('codex-engine-status-token').codexEngineeringStatus(signal);
  assert.deepEqual(result, { available: false, reason: 'CODEX_MCP_ISOLATION_UNVERIFIED' });
  assert.equal(requestPath, '/v1/system/codex-engine/status');
  assert.equal(requestMethod, 'GET');
  assert.equal(authorization, ("Bearer " + "codex-engine-status-token"));
  assert.equal(cache, 'no-store');
  assert.equal(signalSeen, signal);
});

test('opening a knowledge source binds the request to its project, indexed version and checked line range', async () => {
  let path = '';
  let authorization: string | null = null;
  let signalSeen: AbortSignal | null | undefined;
  const source = { sourceId: '12', path: 'docs/guide.md', sha256: 'a'.repeat(64), bytes: 20,
    modifiedAt: '2026-12-05T00:00:00.000Z', indexedAt: '2026-12-05T00:00:01.000Z',
    lineCount: 8, startLine: 3, endLine: 4, content: 'third\nfourth' };
  globalThis.fetch = (async (input, init) => {
    path = String(input);
    authorization = new Headers(init?.headers).get('authorization');
    signalSeen = init?.signal;
    return Response.json({ source });
  }) as typeof fetch;
  const signal = new AbortController().signal;
  assert.deepEqual(await createApi('source-client-test-token').openKnowledgeSource('p/1', '12', source.sha256, 3, 4, signal), { source });
  assert.equal(path, `/v1/projects/p%2F1/knowledge/sources/12?sha256=${source.sha256}&startLine=3&endLine=4`);
  assert.equal(authorization, ("Bearer " + "source-client-test-token"));
  assert.equal(signalSeen, signal);
});

test('project knowledge source metadata list is authenticated, project encoded, cancellable and cache disabled', async () => {
  let request: { path: string; authorization: string | null; cache?: RequestCache; signal?: AbortSignal } | undefined;
  const listing = { projectId: 'p/1', sources: [{ sourceId: '12', path: 'docs/guide.md', sha256: 'a'.repeat(64), bytes: 20,
    modifiedAt: '2026-12-05T00:00:00.000Z', indexedAt: '2026-12-05T00:00:01.000Z' }], truncated: false };
  globalThis.fetch = (async (input, init) => {
    request = { path: new URL(String(input), 'http://localhost').pathname,
      authorization: new Headers(init?.headers).get('authorization'), cache: init?.cache, signal: init?.signal ?? undefined };
    return Response.json(listing);
  }) as typeof fetch;
  const controller = new AbortController();
  assert.deepEqual(await createApi('source-list-client-token').projectKnowledgeSources('p/1', controller.signal), listing);
  assert.deepEqual(request, { path: '/v1/projects/p%2F1/knowledge/sources', authorization: ("Bearer " + "source-list-client-token"),
    cache: 'no-store', signal: controller.signal });
});

test('assistant citations retain only bounded opaque source IDs, hashes and line ranges', () => {
  const safe = { sourceId: 'row:id/12', sha256: 'b'.repeat(64), startLine: 3, endLine: 8,
    path: 'C:\\private\\secret.txt', url: 'https://example.invalid/', label: 'model supplied label' };
  assert.deepEqual(safeMessageCitations([safe, { ...safe, startLine: 0 }, { ...safe, sha256: 'F'.repeat(64) },
    { ...safe, sourceId: `x${'x'.repeat(128)}` }, { ...safe, endLine: 204 }]), [
    { sourceId: 'row:id/12', sha256: 'b'.repeat(64), startLine: 3, endLine: 8 }
  ]);
});

test('assistant persistence sends only the server-issued citation receipt, never source records', async () => {
  let requestPath = '';
  let requestBody: unknown;
  let authorization: string | null = null;
  globalThis.fetch = (async (input, init) => {
    requestPath = String(input);
    requestBody = JSON.parse(String(init?.body));
    authorization = new Headers(init?.headers).get('authorization');
    return Response.json({ id: 'm1', conversationId: 'c1', role: 'assistant', content: 'Answer',
      createdAt: '2026-12-10T00:00:00.000Z', citations: [{ sourceId: '12', sha256: 'a'.repeat(64), startLine: 1, endLine: 2 }] });
  }) as typeof fetch;
  const citationReceipt = 'opaque-server-receipt';
  await createApi('citation-client-token').createMessage('p1', 'c1', 'assistant', 'Answer', 'key-1', citationReceipt);
  assert.equal(requestPath, '/v1/projects/p1/conversations/c1/messages');
  assert.equal(authorization, ("Bearer " + "citation-client-token"));
  assert.deepEqual(requestBody, { role: 'assistant', content: 'Answer', citationReceipt });
});

test('message feedback PUT and DELETE are scoped, idempotent, and keep vote data out of message content', async () => {
  const requests: Array<{ path: string; method: string; authorization: string | null; idempotencyKey: string | null; body: unknown; signal?: AbortSignal | null }> = [];
  const feedback = { rating: 'positive', updatedAt: '2026-12-10T00:00:00.000Z' };
  globalThis.fetch = (async (input, init) => {
    requests.push({ path: new URL(String(input), 'http://localhost').pathname, method: init?.method ?? 'GET',
      authorization: new Headers(init?.headers).get('authorization'), idempotencyKey: new Headers(init?.headers).get('idempotency-key'),
      body: init?.body ? JSON.parse(String(init.body)) as unknown : null,
      ...(init?.signal !== undefined ? { signal: init.signal } : {}) });
    return init?.method === 'DELETE' ? Response.json({ feedback: null }) : Response.json({ feedback });
  }) as typeof fetch;
  const api = createApi('feedback-client-token');
  assert.deepEqual(await api.saveMessageFeedback('project / one', 'chat:1', 'message/id', 'positive', 'vote-key-1'), { feedback });
  assert.deepEqual(await api.saveMessageFeedback('project / one', 'chat:1', 'message/id', 'positive', 'vote-key-1'), { feedback },
    'A retry of one vote reuses its original key.');
  assert.deepEqual(await api.clearMessageFeedback('project / one', 'chat:1', 'message/id', 'clear-key-1'), { feedback: null },
    'A DELETE returns the cleared state.');
  assert.deepEqual(requests, [
    { path: '/v1/projects/project%20%2F%20one/conversations/chat%3A1/messages/message%2Fid/feedback', method: 'PUT',
      authorization: ("Bearer " + "feedback-client-token"), idempotencyKey: 'vote-key-1', body: { rating: 'positive' } },
    { path: '/v1/projects/project%20%2F%20one/conversations/chat%3A1/messages/message%2Fid/feedback', method: 'PUT',
      authorization: ("Bearer " + "feedback-client-token"), idempotencyKey: 'vote-key-1', body: { rating: 'positive' } },
    { path: '/v1/projects/project%20%2F%20one/conversations/chat%3A1/messages/message%2Fid/feedback', method: 'DELETE',
      authorization: ("Bearer " + "feedback-client-token"), idempotencyKey: 'clear-key-1', body: null }
  ]);
});

test('task plan requests scope read and revisioned save to the same encoded task path', async () => {
  const requests: Array<{ path: string; method?: string; auth: string | null; body?: BodyInit | null; signal?: AbortSignal | null }> = [];
  const step = { id: 'step-1', objective: 'Inspect the plan', acceptance: 'Confirm the evidence', dependsOn: [],
    budget: { maxModelCalls: 3, maxToolCalls: 8, timeoutMs: 120_000 } };
  const saved = { revision: 1, steps: [step], createdAt: '2026-12-04T00:00:00.000Z' };
  globalThis.fetch = (async (input, init) => {
    requests.push({
      path: String(input), method: init?.method, auth: new Headers(init?.headers).get('authorization'),
      body: init?.body, signal: init?.signal
    });
    if (init?.method !== 'PUT') return Response.json({ plan: null });
    const body = JSON.parse(String(init.body));
    if (body.revision === 0 && requests.filter(request => request.method === 'PUT').length > 1) {
      return Response.json({ error: 'PLAN_REVISION_CONFLICT' }, { status: 409 });
    }
    return Response.json({ plan: saved });
  }) as typeof fetch;
  const client = createApi('plan-client-test-token');
  const signal = new AbortController().signal;
  assert.deepEqual(await client.taskPlan('p/1', 't/1', signal), { plan: null });
  assert.equal(requests[0]?.signal, signal);
  assert.deepEqual(await client.saveTaskPlan('p/1', 't/1', 0, [step]), { plan: saved });
  assert.deepEqual(JSON.parse(String(requests[1]?.body)), { revision: 0, steps: [step], reuseCompletedStepIds: [] });
  await assert.rejects(client.saveTaskPlan('p/1', 't/1', 0, [step]), (error: unknown) => {
    assert.ok(error instanceof ApiError);
    return error.status === 409;
  });
  await assert.rejects(client.saveTaskPlan('p/1', 't/1', 0, [step], ['step-1']), (error: unknown) => {
    assert.ok(error instanceof ApiError);
    return error.status === 409;
  });
  assert.deepEqual(JSON.parse(String(requests[3]?.body)).reuseCompletedStepIds, ['step-1']);
  assert.ok(requests.every(request => request.path === '/v1/projects/p%2F1/tasks/t%2F1/plan' &&
    request.auth === ("Bearer " + "plan-client-test-token")));
});

test('specialist assignment requests use an encoded parent route and stable idempotency key', async () => {
  const requests: Array<{ path: string; method?: string; authorization: string | null; key: string | null; body: unknown }> = [];
  const assignment = { id: 'assignment', projectId: 'p/1', parentTaskId: 't/1', childTaskId: 'child', specialist: 'research',
    objective: 'Find sources', acceptance: 'Return citations', budget: { maxModelCalls: 4, maxToolCalls: 16, timeoutMs: 60_000 },
    createdAt: '2026-12-11T00:00:00.000Z', workspaceBound: false, workspaceClaims: [], results: [], attemptsRemaining: 8, childTask: { id: 'child', projectId: 'p/1', objective: 'Find sources', state: 'queued',
      revision: 0, evidence: null, createdAt: '2026-12-11T00:00:00.000Z', updatedAt: '2026-12-11T00:00:00.000Z' } };
  globalThis.fetch = (async (input, init) => {
    requests.push({ path: String(input), method: init?.method, authorization: new Headers(init?.headers).get('authorization'),
      key: new Headers(init?.headers).get('idempotency-key'), body: init?.body ? JSON.parse(String(init.body)) : null });
    return init?.method === 'POST' ? Response.json({ assignment, created: true }, { status: 201 }) :
      Response.json({ assignments: [assignment], conflicts: [], canCreate: true, remaining: 7 });
  }) as typeof fetch;
  const client = createApi('assignment-client-test-token');
  assert.deepEqual(await client.agentAssignments('p/1', 't/1'), { assignments: [assignment], conflicts: [], canCreate: true, remaining: 7 });
  assert.deepEqual(await client.createAgentAssignment('p/1', 't/1', {
    specialist: 'research', objective: 'Find sources', acceptance: 'Return citations',
    budget: { maxModelCalls: 4, maxToolCalls: 16, timeoutMs: 60_000 }
  }, 'assignment-key-1'), { assignment, created: true });
  assert.equal(requests[0]?.path, '/v1/projects/p%2F1/tasks/t%2F1/assignments');
  assert.equal(requests[1]?.path, requests[0]?.path);
  assert.equal(requests[0]?.method, undefined);
  assert.equal(requests[1]?.method, 'POST');
  assert.equal(requests[1]?.authorization, ("Bearer " + "assignment-client-test-token"));
  assert.equal(requests[1]?.key, 'assignment-key-1');
  assert.deepEqual(requests[1]?.body, { specialist: 'research', objective: 'Find sources', acceptance: 'Return citations',
    budget: { maxModelCalls: 4, maxToolCalls: 16, timeoutMs: 60_000 } });
});

test('supervisor run requests use parent-scoped authenticated routes and preserve idempotency', async () => {
  const requests: Array<{ path: string; method: string; authorization: string | null; key: string | null; body: unknown }> = [];
  const run = { id: 'run-1', projectId: 'p/1', parentTaskId: 't/1', state: 'running' as const, concurrencyLimit: 2,
    createdAt: '2026-12-11T00:00:00.000Z', updatedAt: '2026-12-11T00:00:01.000Z', startedAt: '2026-12-11T00:00:01.000Z',
    children: [{ assignmentId: 'a-1', childTaskId: 'c-1', planRevision: 1, specialist: 'research' as const,
      taskState: 'running' as const, ordinal: 0 }] };
  globalThis.fetch = (async (input, init) => {
    const path = String(input);
    requests.push({ path, method: init?.method ?? 'GET', authorization: new Headers(init?.headers).get('authorization'),
      key: new Headers(init?.headers).get('idempotency-key'), body: init?.body ? JSON.parse(String(init.body)) : null });
    if (path.endsWith('/cancel')) return Response.json({ run: { ...run, state: 'cancelling' }, cancellationRequested: true });
    if (init?.method === 'POST') return Response.json({ run, created: true }, { status: 202 });
    return Response.json({ runs: [run] });
  }) as typeof fetch;
  const client = createApi('supervisor-client-test-token');
  assert.deepEqual(await client.agentSupervisorRuns('p/1', 't/1'), { runs: [run] });
  assert.deepEqual(await client.startAgentSupervisorRun('p/1', 't/1', 'stable-run-key'), { run, created: true });
  assert.deepEqual(await client.retryAgentSupervisorChild('p/1', 't/1', 'run-1', 'a/1', 'stable-child-key'), { run, created: true });
  const cancelled = await client.cancelAgentSupervisorRun('p/1', 't/1', 'run-1');
  assert.equal(cancelled.cancellationRequested, true);
  assert.deepEqual(requests.map(request => request.path), [
    '/v1/projects/p%2F1/tasks/t%2F1/supervisor-runs',
    '/v1/projects/p%2F1/tasks/t%2F1/supervisor-runs',
    '/v1/projects/p%2F1/tasks/t%2F1/supervisor-runs/run-1/children/a%2F1/retry',
    '/v1/projects/p%2F1/tasks/t%2F1/supervisor-runs/run-1/cancel'
  ]);
  assert.deepEqual(requests.map(request => request.method), ['GET', 'POST', 'POST', 'POST']);
  assert.equal(requests[1]?.authorization, ("Bearer " + "supervisor-client-test-token"));
  assert.equal(requests[1]?.key, 'stable-run-key');
  assert.equal(requests[1]?.body, null, 'the server derives roles, task IDs and limits from durable assignments');
  assert.equal(requests[2]?.authorization, ("Bearer " + "supervisor-client-test-token"));
  assert.equal(requests[2]?.key, 'stable-child-key');
  assert.equal(requests[2]?.body, null);
  assert.equal(requests[3]?.key, null);
});

test('supervisor synthesis client preserves source binding and exact local parent handoff', async () => {
  const requests: Array<{ path: string; method: string; authorization: string | null; key: string | null; body: unknown }> = [];
  const synthesisRecord = { packetId: 'packet-1', sourceRunId: 'run-1', parentTaskId: 'task-1', fingerprint: 'a'.repeat(64),
    state: 'ready' as const, draft: { summary: 'Reviewed reports differ.', findings: [{ statement: 'A specialist reported a value.', reportIds: ['report-1'] }],
      unresolvedConflictKeys: ['release.version'], missingEvidence: ['Check the release source.'] }, model: 'local-model', createdAt: '2026-12-11T00:00:00.000Z' };
  globalThis.fetch = (async (input, init) => {
    const path = new URL(String(input), 'http://localhost').pathname;
    const method = init?.method ?? 'GET';
    requests.push({ path, method, authorization: new Headers(init?.headers).get('authorization'),
      key: new Headers(init?.headers).get('idempotency-key'), body: init?.body ? JSON.parse(String(init.body)) : null });
    if (path.endsWith('/synthesis') && method === 'GET') return Response.json({ preview: { sourceRunId: 'run-1', parentTaskId: 'task-1',
      eligible: true, reason: null, fingerprint: 'a'.repeat(64), childCount: 2, conflictCount: 1 }, record: null });
    if (path.endsWith('/synthesis')) return Response.json(synthesisRecord);
    return Response.json({ id: 'task-1', projectId: 'p/1', objective: 'Review reports', state: 'verifying', revision: 2,
      evidence: 'The parent reported a conclusion for review.', createdAt: '2026-12-11T00:00:00.000Z', updatedAt: '2026-12-11T00:00:01.000Z' });
  }) as typeof fetch;

  const client = createApi('synthesis-client-token');
  const view = await client.agentSupervisorSynthesis('p/1', 'task-1', 'run-1');
  const prepared = await client.synthesizeAgentSupervisorReports('p/1', 'task-1', 'run-1', 'a'.repeat(64), 'synthesis-key-1');
  const task = await client.runNextTask('p/1', 'local-only', undefined, undefined, undefined, undefined, 'task-1', undefined,
    'native', undefined, 'packet-1');

  assert.equal(view.preview.conflictCount, 1);
  assert.equal(prepared.packetId, 'packet-1');
  assert.equal(task.state, 'verifying');
  assert.deepEqual(requests.map(request => [request.path, request.method]), [
    ['/v1/projects/p%2F1/tasks/task-1/supervisor-runs/run-1/synthesis', 'GET'],
    ['/v1/projects/p%2F1/tasks/task-1/supervisor-runs/run-1/synthesis', 'POST'],
    ['/v1/projects/p%2F1/tasks/run-next', 'POST']
  ]);
  assert.ok(requests.every(request => request.authorization === ("Bearer " + "synthesis-client-token")));
  assert.equal(requests[1]?.key, 'synthesis-key-1');
  assert.deepEqual(requests[1]?.body, { fingerprint: 'a'.repeat(64) });
  assert.deepEqual(requests[2]?.body, { privacy: 'local-only', taskId: 'task-1', synthesisPacketId: 'packet-1' });
});

test('local browser task request carries screenshot consent only with its exact approved page URL', async () => {
  let body: unknown;
  globalThis.fetch = (async (_input, init) => {
    body = init?.body ? JSON.parse(String(init.body)) : null;
    return Response.json({ id: 'task-browser', projectId: 'project', objective: 'Inspect a local page', state: 'verifying', revision: 2,
      evidence: 'Read the requested local page.', createdAt: '2026-12-13T00:00:00.000Z', updatedAt: '2026-12-13T00:01:00.000Z' });
  }) as typeof fetch;
  await createApi('browser-task-client-token').runNextTask('project', 'local-only', 'local-model', 'ollama', undefined, undefined,
    'task-browser', undefined, 'native', undefined, undefined, 'http://127.0.0.1:3000/preview',
    { kind: 'submit-form', formId: 'lookup', fieldName: 'query', value: 'approved-value', submitButtonId: 'submit',
      destinationUrl: 'http://127.0.0.1:3000/search' }, true);
  assert.deepEqual(body, { privacy: 'local-only', model: 'local-model', providerId: 'ollama', taskId: 'task-browser',
    browserUrl: 'http://127.0.0.1:3000/preview',
    browserAction: { kind: 'submit-form', formId: 'lookup', fieldName: 'query', value: 'approved-value', submitButtonId: 'submit',
      destinationUrl: 'http://127.0.0.1:3000/search' }, browserScreenshotConsent: true });
});

test('local browser link request carries the reviewed anchor and exact destination', async () => {
  let body: unknown;
  globalThis.fetch = (async (_input, init) => {
    body = init?.body ? JSON.parse(String(init.body)) : null;
    return Response.json({ id: 'task-browser-link', projectId: 'project', objective: 'Inspect a local result', state: 'verifying', revision: 2,
      evidence: 'Read the reviewed local result.', createdAt: '2026-12-13T00:00:00.000Z', updatedAt: '2026-12-13T00:01:00.000Z' });
  }) as typeof fetch;
  await createApi('browser-link-client-token').runNextTask('project', 'local-only', 'local-model', 'ollama', undefined, undefined,
    'task-browser-link', undefined, 'native', undefined, undefined, 'http://127.0.0.1:3000/preview',
    { kind: 'navigate-link', anchorId: 'results-link', destinationUrl: 'http://127.0.0.1:3000/results' });
  assert.deepEqual(body, { privacy: 'local-only', model: 'local-model', providerId: 'ollama', taskId: 'task-browser-link',
    browserUrl: 'http://127.0.0.1:3000/preview',
    browserAction: { kind: 'navigate-link', anchorId: 'results-link', destinationUrl: 'http://127.0.0.1:3000/results' } });
});

test('browser download retrieval is authenticated, scoped, bounded, and validates the exact receipt', async () => {
  let requestUrl = '';
  let authorization = '';
  let cache: RequestCache | undefined;
  const fileName = 'report.pdf';
  const body = new TextEncoder().encode('%PDF-1.7\nECHA test file');
  const receipt = { id: 'A'.repeat(43), fileName, mediaType: 'application/pdf' as const, byteLength: body.byteLength,
    expiresAt: new Date(Date.now() + 60_000).toISOString() };
  globalThis.fetch = (async (input, init) => {
    requestUrl = String(input);
    authorization = new Headers(init?.headers).get('authorization') ?? '';
    cache = init?.cache;
    return new Response(body, { headers: {
      'content-type': receipt.mediaType, 'content-length': String(receipt.byteLength),
      'content-disposition': `attachment; filename="${fileName}"`
    } });
  }) as typeof fetch;
  const result = await createApi('browser-download-client-token').downloadBrowserFile('project/id', 'task/1', receipt);
  assert.equal(requestUrl, `/v1/projects/project%2Fid/tasks/task%2F1/browser-downloads/${receipt.id}`);
  assert.equal(authorization, ("Bearer " + "browser-download-client-token"));
  assert.equal(cache, 'no-store');
  assert.equal(result.fileName, fileName);
  assert.equal(result.blob.type, 'application/pdf');
  assert.deepEqual(new Uint8Array(await result.blob.arrayBuffer()), body);
});

test('editing a user message uses the scoped child-conversation route and idempotency key', async () => {
  let path = '';
  let method = '';
  let authorization: string | null = null;
  let idempotencyKey: string | null = null;
  let body: unknown;
  const conversation = { id: 'child', projectId: 'project', title: 'Edited', parentId: 'conversation', createdAt: '2026-12-05T00:00:00.000Z' };
  const message = { id: 'edited-message', conversationId: 'child', role: 'user' as const, content: 'updated', createdAt: '2026-12-05T00:00:01.000Z' };
  globalThis.fetch = (async (input, init) => {
    path = String(input);
    method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    authorization = headers.get('authorization');
    idempotencyKey = headers.get('idempotency-key');
    body = JSON.parse(String(init?.body));
    return Response.json({ conversation, message });
  }) as typeof fetch;
  const result = await createApi('edit-client-test-token').editMessage('p/1', 'c 1', 'm?1', 'updated', 'edit-key');
  assert.deepEqual(result, { conversation, message });
  assert.equal(path, '/v1/projects/p%2F1/conversations/c%201/messages/m%3F1/edit');
  assert.equal(method, 'POST');
  assert.equal(authorization, ("Bearer " + "edit-client-test-token"));
  assert.equal(idempotencyKey, 'edit-key');
  assert.deepEqual(body, { content: 'updated' });
});

test('conversation lifecycle requests use view filters and scoped archive, trash, expiry and purge routes', async () => {
  const requests: Array<{ path: string; method: string; authorization: string | null; body: unknown }> = [];
  const active = { id: 'conversation', projectId: 'project', title: 'Active', parentId: null, createdAt: '2026-12-05T00:00:00.000Z', archivedAt: null, deletedAt: null, isTemporary: false, expiresAt: null };
  const archived = { ...active, title: 'Archived', archivedAt: '2026-12-05T00:01:00.000Z' };
  const trashed = { ...active, title: 'Trashed', deletedAt: '2026-12-05T00:02:00.000Z' };
  const temporary = { ...active, title: 'Temporary chat', isTemporary: true, expiresAt: '2026-12-06T00:00:00.000Z' };
  globalThis.fetch = (async (input, init) => {
    const path = String(input);
    const method = init?.method ?? 'GET';
    requests.push({ path, method, authorization: new Headers(init?.headers).get('authorization'), body: init?.body ? JSON.parse(String(init.body)) : null });
    if (path.includes('/conversations?view=')) {
      const view = new URL(path, 'http://localhost').searchParams.get('view');
      const conversations = view === 'archived' ? [archived] : view === 'trash' ? [trashed] : view === 'temporary' ? [temporary] : [active];
      return Response.json({ conversations });
    }
    if (path.includes('/conversations/search?')) return Response.json({ matches: [], truncated: false });
    if (path.endsWith('/archive')) return Response.json(archived);
    if (path.endsWith('/restore')) return Response.json(active);
    if (path.endsWith('/undelete')) return Response.json(active);
    if (path.endsWith('/permanent') || (method === 'DELETE' && path.endsWith('/conversation'))) return new Response(null, { status: 204 });
    return Response.json({ ...active, title: 'Renamed' });
  }) as typeof fetch;
  const client = createApi('conversation-client-token');
  assert.deepEqual((await client.conversations('project')).conversations, [active]);
  assert.deepEqual((await client.conversations('project', 'archived')).conversations, [archived]);
  assert.deepEqual((await client.conversations('project', 'trash')).conversations, [trashed]);
  assert.deepEqual((await client.conversations('project', 'temporary')).conversations, [temporary]);
  await client.searchConversationMessages('project', 'lifecycle', 'active');
  await client.searchConversationMessages('project', 'lifecycle', 'archived');
  await client.searchConversationMessages('project', 'lifecycle', 'trash');
  await client.searchConversationMessages('project', 'lifecycle', 'temporary');
  assert.deepEqual(await client.renameConversation('project', 'conversation', 'Renamed'), { ...active, title: 'Renamed' });
  assert.deepEqual(await client.archiveConversation('project', 'conversation'), archived);
  assert.deepEqual(await client.restoreConversation('project', 'conversation'), active);
  assert.deepEqual(await client.createConversation('project', 'Start temporary chat', { temporary: true }), { ...active, title: 'Renamed' });
  assert.equal(await client.deleteConversation('project', 'conversation'), null);
  assert.deepEqual(await client.undeleteConversation('project', 'conversation'), active);
  assert.equal(await client.permanentlyDeleteConversation('project', 'conversation'), null);
  const paths = requests.map(request => [request.path, request.method]);
  assert.deepEqual(paths.slice(0, 4), [
    ['/v1/projects/project/conversations?view=active', 'GET'],
    ['/v1/projects/project/conversations?view=archived', 'GET'],
    ['/v1/projects/project/conversations?view=trash', 'GET'],
    ['/v1/projects/project/conversations?view=temporary', 'GET']
  ]);
  assert.ok(paths.slice(4, 8).every(([path, method]) => method === 'GET' && String(path).includes('/conversations/search?q=lifecycle&view=')));
  assert.deepEqual(paths.slice(8), [
    ['/v1/projects/project/conversations/conversation', 'PATCH'],
    ['/v1/projects/project/conversations/conversation/archive', 'POST'],
    ['/v1/projects/project/conversations/conversation/restore', 'POST'],
    ['/v1/projects/project/conversations', 'POST'],
    ['/v1/projects/project/conversations/conversation', 'DELETE'],
    ['/v1/projects/project/conversations/conversation/undelete', 'POST'],
    ['/v1/projects/project/conversations/conversation/permanent', 'DELETE']
  ]);
  assert.deepEqual(requests[8]?.body, { title: 'Renamed' });
  assert.deepEqual(requests[11]?.body, { title: 'Start temporary chat', parentId: null, temporary: true });
  assert.deepEqual(requests.at(-1)?.body, { confirmId: 'conversation' });
  assert.ok(requests.every(request => request.authorization === ("Bearer " + "conversation-client-token")));
});

test('reviewed conversation purge sends the exact task revision and scoped review route', async () => {
  const calls: Array<{ path: string; method: string; body: unknown }> = [];
  const review = { conversationId: 'chat', task: { id: 'task', objective: 'Review', revision: 1, state: 'cancelled' }, eligible: true, reason: null };
  globalThis.fetch = (async (input, init) => {
    calls.push({ path: String(input), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null });
    return init?.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json(review);
  }) as typeof fetch;
  const client = createApi('review-client-token');
  assert.deepEqual(await client.conversationPurgeReview('project', 'chat'), review);
  assert.equal(await client.permanentlyDeleteConversation('project', 'chat', { id: 'task', revision: 1 }), null);
  assert.deepEqual(calls, [
    { path: '/v1/projects/project/conversations/chat/purge-review', method: 'GET', body: null },
    { path: '/v1/projects/project/conversations/chat/permanent', method: 'DELETE', body: { confirmId: 'chat', linkedTask: { id: 'task', revision: 1 } } }
  ]);
});

test('API errors retain response status without leaking token', async () => {
  globalThis.fetch = (async () => Response.json({ error: 'UNAUTHORIZED' }, { status: 401 })) as typeof fetch;
  await assert.rejects(createApi(fixtureCredential).projects(), error => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.status, 401);
    assert.equal(error.code, 'UNAUTHORIZED');
    assert.ok(!error.message.includes(fixtureCredential));
    return true;
  });
});

test('OpenAI event parser accepts text deltas and completion marker', () => {
  assert.equal(readOpenAiEvent('{"choices":[{"delta":{"content":"Hello"}}]}'), 'Hello');
  assert.equal(readOpenAiEvent('{"choices":[{"delta":{"tool_calls":[]}}]}'), '');
  assert.equal(readOpenAiEvent('[DONE]'), null);
});

test('streaming parser reconstructs split frames and emits progressive text', async () => {
  const chunks = ['data: {"choices":[{"delta":{"content":"Hel', 'lo"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":" world"}}]}\n\n', 'data: [DONE]\n\n'];
  const encoder = new TextEncoder();
  const messages = [{ role: 'user' as const, content: 'Hi', feedback: { rating: 'positive', updatedAt: '2026-12-10T00:00:00.000Z' } }];
  globalThis.fetch = (async (_input, init) => {
    assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${fixtureCredential}`);
    const body = JSON.parse(String(init?.body)) as { privacy: string; model: string; providerId: string; projectId: string; conversationId: string; userMessageId: string; reasoningEffort: string; messages: unknown[] };
    assert.equal(body.privacy, 'local-only');
    assert.equal(body.model, 'local-model');
    assert.equal(body.providerId, 'ollama');
    assert.equal(body.projectId, 'project');
    assert.equal(body.conversationId, 'temporary-chat');
    assert.equal(body.userMessageId, 'saved-user-message', 'Streaming inference is tied to the durable user turn.');
    assert.equal(body.reasoningEffort, 'high', 'The exact user-selected model-advertised effort reaches the streaming API.');
    assert.deepEqual(body.messages, [{ role: 'user', content: 'Hi' }], 'Only role and content reach the model stream.');
    return new Response(new ReadableStream({
      start(controller) { chunks.forEach(chunk => controller.enqueue(encoder.encode(chunk))); controller.close(); }
    }), { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch;
  const updates: string[] = [];
  const result = await createApi(fixtureCredential).streamChat(messages,
    'local-only', text => updates.push(text), 'local-model', 'ollama', undefined,
    { projectId: 'project', conversationId: 'temporary-chat', userMessageId: 'saved-user-message' }, 'high', true);
  assert.deepEqual(result, { content: 'Hello world', citations: [], citationReceipt: null });
  assert.deepEqual(updates, ['Hello', 'Hello world']);
});

test('stream parser reads scoped citations immediately before provider completion', async () => {
  const citation = { sourceId: 'source/id:3', sha256: 'c'.repeat(64), startLine: 4, endLine: 6,
    path: 'untrusted/path.txt', url: 'https://attacker.invalid/' };
  const payload = JSON.stringify({ citations: [citation], citationReceipt: 'receipt-1' });
  const chunks = [
    'data: {"choices":[{"delta":{"content":"Grounded answer"}}]}\n\n',
    `event: echa.citations\ndata: ${payload.slice(0, 27)}`,
    `${payload.slice(27)}\n\n`,
    'data: [DONE]\n\n'
  ];
  const encoder = new TextEncoder();
  let requestBody: Record<string, unknown> | null = null;
  globalThis.fetch = (async (_input, init) => {
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(new ReadableStream({
    start(controller) { chunks.forEach(chunk => controller.enqueue(encoder.encode(chunk))); controller.close(); }
    }), { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch;
  const result = await createApi(fixtureCredential).streamChat([{ role: 'user', content: 'Question' }], 'local-only', () => {});
  assert.deepEqual(result, {
    content: 'Grounded answer',
    citations: [{ sourceId: 'source/id:3', sha256: 'c'.repeat(64), startLine: 4, endLine: 6 }],
    citationReceipt: 'receipt-1'
  });
  assert.equal(Object.hasOwn(requestBody ?? {}, 'reasoningEffort'), false,
    'Automatic effort omits the request field and leaves the provider default in force.');
});

test('chat fallback sends scoped identifiers without client-side memory context', async () => {
  let body: unknown;
  globalThis.fetch = (async (_input, init) => {
    body = JSON.parse(String(init?.body));
    return Response.json({ choices: [{ message: { content: 'Ready' } }] });
  }) as typeof fetch;
  const messages = [{ role: 'user' as const, content: 'Hi', feedback: { rating: 'negative' as const, updatedAt: '2026-12-10T00:00:00.000Z' } }];
  const result = await createApi('scoped-chat-token').chat(messages, 'local-only', 'local-model', 'ollama', undefined,
    { projectId: 'project', conversationId: 'temporary-chat', userMessageId: 'saved-user-message' }, 'high');
  assert.deepEqual(result, { choices: [{ message: { content: 'Ready' } }] });
  assert.deepEqual(body, { messages: [{ role: 'user', content: 'Hi' }], privacy: 'local-only', model: 'local-model', providerId: 'ollama', projectId: 'project', conversationId: 'temporary-chat', userMessageId: 'saved-user-message', reasoningEffort: 'high' });
});

test('truncated stream fails instead of saving partial answer', async () => {
  globalThis.fetch = (async () => new Response('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n',
    { headers: { 'content-type': 'text/event-stream' } })) as typeof fetch;
  await assert.rejects(createApi(fixtureCredential).streamChat([{ role: 'user', content: 'Hi' }],
    'local-only', () => {}), /without completion/);
});

test('event stream sends bearer auth and updates from SSE data', async () => {
  let authorization = '';
  let path = '';
  globalThis.fetch = (async (input, init) => {
    path = String(input);
    authorization = new Headers(init?.headers).get('authorization') ?? '';
    return new Response('id: 13\nevent: task.created\ndata: {"version":1,"id":"event-13","sequence":13,"scopeId":"project","correlationId":"task","type":"task.created","payload":{},"createdAt":"2026-12-19T12:00:00Z"}\n\n',
      { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch;
  const seen: unknown[] = [];
  const lifecycle: string[] = [];
  await createApi(fixtureCredential).events('project', 12, new AbortController().signal, event => {
    lifecycle.push('event'); seen.push(event);
  }, () => lifecycle.push('connected'));
  assert.equal(new URL(path, 'http://localhost').searchParams.get('after'), '12');
  assert.equal(authorization, `Bearer ${fixtureCredential}`);
  assert.deepEqual(seen, [{ version: 1, id: 'event-13', sequence: 13, scopeId: 'project', correlationId: 'task',
    type: 'task.created', payload: {}, createdAt: '2026-12-19T12:00:00Z' }]);
  assert.deepEqual(lifecycle, ['connected', 'event']);
});

test('patch proposal preview and approval calls target explicit project routes', async () => {
  const paths: string[] = [];
  globalThis.fetch = (async input => {
    paths.push(String(input));
    return Response.json({ id: 'proposal', approvalId: 'grant', expiresInSeconds: 300, taskId: 'task', path: 'README.md', oldContent: 'old', newContent: 'new', originalSha256: 'a'.repeat(64), updatedSha256: 'b'.repeat(64), expiresAt: new Date(Date.now() + 60_000).toISOString() });
  }) as typeof fetch;
  const api = createApi(fixtureCredential);
  await api.patchProposal('project', 'proposal');
  await api.approvePatchProposal('project', 'proposal');
  assert.deepEqual(paths.map(path => new URL(path, 'http://localhost').pathname), ['/v1/projects/project/patch-proposals/proposal', '/v1/projects/project/patch-proposals/proposal/approve']);
});

test('project memory retrieval uses an isolated authenticated route', async () => {
  let path = '';
  globalThis.fetch = (async input => { path = String(input); return Response.json({ memories: [] }); }) as typeof fetch;
  await createApi(fixtureCredential).retrieveMemories('project id', 'local inference');
  assert.equal(new URL(path, 'http://localhost').pathname, '/v1/projects/project%20id/memories/retrieve');
  assert.equal(new URL(path, 'http://localhost').searchParams.get('q'), 'local inference');
});

test('terminal session recovery list uses the scoped authenticated project route', async () => {
  let path = '';
  let authorization = '';
  globalThis.fetch = (async (input, init) => {
    path = String(input);
    authorization = new Headers(init?.headers).get('authorization') ?? '';
    return Response.json({ sessions: [] });
  }) as typeof fetch;
  assert.deepEqual((await createApi(fixtureCredential).terminalSessions('project id', 12)).sessions, []);
  assert.equal(new URL(path, 'http://localhost').pathname, '/v1/projects/project%20id/terminal/sessions');
  assert.equal(new URL(path, 'http://localhost').searchParams.get('limit'), '12');
  assert.equal(authorization, `Bearer ${fixtureCredential}`);
});

test('Developer file APIs encode task-scoped paths and send editor patches only to the review route', async () => {
  const requests: Array<{ url: URL; init: RequestInit | undefined }> = [];
  const expectedSignal = new AbortController().signal;
  globalThis.fetch = (async (input, init) => {
    const url = new URL(String(input), 'http://localhost');
    requests.push({ url, init });
    if (url.pathname.endsWith('/workspace/files')) return Response.json({ path: '', entries: [], truncated: false });
    if (url.pathname.endsWith('/workspace/search')) return Response.json({ matches: [], filesScanned: 1, bytesScanned: 10, truncated: false });
    if (url.pathname.endsWith('/workspace/file')) return Response.json({ path: 'src/my file.ts', text: 'safe', sha256: 'a'.repeat(64), bytes: 4 });
    return Response.json({ id: 'proposal-id', originalSha256: 'a'.repeat(64), updatedSha256: 'b'.repeat(64) }, { status: 201 });
  }) as typeof fetch;
  const api = createApi('developer-workspace-token');

  await api.workspaceDirectory('project / one', 'task/one', '', expectedSignal);
  await api.searchWorkspace('project / one', 'task/one', 'needle phrase', expectedSignal);
  await api.readWorkspaceFile('project / one', 'task/one', 'src/my file.ts', expectedSignal);
  const proposal = await api.createWorkspacePatchProposal('project / one', 'task/one', {
    path: 'src/my file.ts', originalSha256: 'a'.repeat(64), content: 'review me'
  });

  assert.equal(requests[0]?.url.pathname, '/v1/projects/project%20%2F%20one/tasks/task%2Fone/workspace/files');
  assert.equal(requests[0]?.url.searchParams.get('path'), '');
  assert.equal(requests[0]?.init?.signal, expectedSignal);
  assert.equal(requests[1]?.url.pathname, '/v1/projects/project%20%2F%20one/tasks/task%2Fone/workspace/search');
  assert.equal(requests[1]?.url.searchParams.get('q'), 'needle phrase');
  assert.equal(requests[2]?.url.searchParams.get('path'), 'src/my file.ts');
  assert.equal(requests[3]?.url.pathname, '/v1/projects/project%20%2F%20one/tasks/task%2Fone/workspace/patch-proposals');
  assert.equal(requests[3]?.init?.method, 'POST');
  assert.deepEqual(JSON.parse(String(requests[3]?.init?.body)), {
    path: 'src/my file.ts', originalSha256: 'a'.repeat(64), content: 'review me'
  });
  assert.equal(new Headers(requests[3]?.init?.headers).get('authorization'), ("Bearer " + "developer-workspace-token"));
  assert.equal(proposal.id, 'proposal-id');
});

test('automatic memory settings use the authenticated project-scoped route', async () => {
  let path = '';
  let method = '';
  let payload = '';
  globalThis.fetch = (async (input, init) => {
    path = String(input); method = init?.method ?? 'GET'; payload = String(init?.body ?? '');
    return Response.json({ settings: { autoCaptureEnabled: true, retentionDays: 90 } });
  }) as typeof fetch;
  assert.deepEqual((await createApi(fixtureCredential).updateMemorySettings('project id', { autoCaptureEnabled: true, retentionDays: 90 })).settings,
    { autoCaptureEnabled: true, retentionDays: 90 });
  assert.equal(new URL(path, 'http://localhost').pathname, '/v1/projects/project%20id/memories/settings');
  assert.equal(method, 'PUT');
  assert.deepEqual(JSON.parse(payload), { autoCaptureEnabled: true, retentionDays: 90 });
});

test('project knowledge indexing and search use explicit authenticated routes', async () => {
  const paths: string[] = [];
  const methods: string[] = [];
  const bodies: string[] = [];
  const authorization: Array<string | null> = [];
  globalThis.fetch = (async (input, init) => {
    paths.push(String(input)); methods.push(init?.method ?? 'GET'); bodies.push(String(init?.body ?? ''));
    authorization.push(new Headers(init?.headers).get('Authorization'));
    if ((init?.method ?? 'GET') === 'POST') return Response.json({ index: { rootPath: 'C:/workspace', documentCount: 4, indexedAt: '2026-12-04', indexed: 1, updated: 2, unchanged: 1, deleted: 0 } });
    if ((init?.method ?? 'GET') === 'DELETE') return Response.json({ cleared: true });
    if (String(input).includes('/search?')) return Response.json({ results: [], staleCount: 0, needsSync: false });
    return Response.json({ index: { rootPath: 'C:/workspace', documentCount: 4, indexedAt: '2026-12-04' } });
  }) as typeof fetch;
  const api = createApi(fixtureCredential);
  assert.equal((await api.knowledgeIndex('project id')).index.documentCount, 4);
  assert.equal((await api.syncKnowledge('project id', 'C:/workspace')).index.updated, 2);
  assert.deepEqual((await api.searchKnowledge('project id', 'vector search')).results, []);
  assert.equal((await api.clearKnowledge('project id')).cleared, true);
  assert.deepEqual(paths.map(path => new URL(path, 'http://localhost').pathname), [
    '/v1/projects/project%20id/knowledge',
    '/v1/projects/project%20id/knowledge/sync',
    '/v1/projects/project%20id/knowledge/search',
    '/v1/projects/project%20id/knowledge'
  ]);
  assert.deepEqual(methods, ['GET', 'POST', 'GET', 'DELETE']);
  assert.deepEqual(JSON.parse(bodies[1]!), { workspaceRoot: 'C:/workspace' });
  assert.equal(new URL(paths[2]!, 'http://localhost').searchParams.get('q'), 'vector search');
  assert.deepEqual(authorization, Array(4).fill(`Bearer ${fixtureCredential}`));
});

test('document parsing posts bounded file bytes to the authenticated project route', async () => {
  let input = '';
  let options: RequestInit | undefined;
  globalThis.fetch = (async (request, init) => {
    input = String(request); options = init;
    return Response.json({ document: { name: 'guide.md', format: 'markdown', byteLength: 4, chunks: [
      { index: 0, text: '# Hi', references: [{ kind: 'line', line: 1 }] }
    ] } });
  }) as typeof fetch;
  const api = createApi(fixtureCredential);
  const file = new File([new TextEncoder().encode('# Hi')], 'guide.md', { type: 'text/markdown' });
  const result = await api.parseDocument('project id', file);
  assert.equal(new URL(input, 'http://localhost').pathname, '/v1/projects/project%20id/documents/parse');
  assert.equal(options?.method, 'POST');
  assert.equal(new Headers(options?.headers).get('Authorization'), `Bearer ${fixtureCredential}`);
  assert.equal(new Headers(options?.headers).get('Content-Type'), 'application/json');
  assert.deepEqual(JSON.parse(String(options?.body)), { name: 'guide.md', contentBase64: 'IyBIaQ==' });
  assert.equal(result.document.chunks[0]?.text, '# Hi');

  let fetchCalls = 0;
  let maxRequestBodyBytes = 0;
  globalThis.fetch = (async (_input, init) => {
    fetchCalls++;
    maxRequestBodyBytes = new TextEncoder().encode(String(init?.body ?? '')).byteLength;
    return Response.json({ document: { name: 'max.md', format: 'markdown', byteLength: MAX_DOCUMENT_UPLOAD_BYTES, chunks: [] } });
  }) as typeof fetch;
  const maxFile = new File([new Uint8Array(MAX_DOCUMENT_UPLOAD_BYTES)], 'max.md');
  await api.parseDocument('project id', maxFile);
  assert.equal(fetchCalls, 1, 'The exact decoded-byte limit is accepted.');
  assert.ok(maxRequestBodyBytes <= 2_800_000, 'Base64 encoding and the JSON envelope stay within the API body cap.');

  fetchCalls = 0;
  const oversized = new File([new Uint8Array(MAX_DOCUMENT_UPLOAD_BYTES + 1)], 'large.md');
  await assert.rejects(api.parseDocument('project id', oversized), error =>
    error instanceof ApiError && error.status === 413 && error.code === 'DOCUMENT_LIMIT_EXCEEDED');
  assert.equal(fetchCalls, 0, 'Oversized local files are rejected before any request is sent.');
});

test('attachment upload uses scoped conversation storage, exact base64 bytes, and a stable idempotency key', async () => {
  const requests: Array<{ path: string; method: string; authorization: string | null; idempotencyKey: string | null; body: unknown }> = [];
  const attachment = { id: 'attachment-1', projectId: 'project / one', conversationId: 'chat:1', name: 'guide.md', format: 'markdown',
    byteLength: 3, sha256: 'a'.repeat(64), createdAt: '2026-12-10T00:00:00.000Z', chunks: [{ index: 0, text: 'A\0B', references: [] }] };
  globalThis.fetch = (async (input, init) => {
    requests.push({ path: new URL(String(input), 'http://localhost').pathname, method: init?.method ?? 'GET',
      authorization: new Headers(init?.headers).get('authorization'), idempotencyKey: new Headers(init?.headers).get('idempotency-key'),
      body: init?.body ? JSON.parse(String(init.body)) as unknown : null });
    return Response.json({ attachment });
  }) as typeof fetch;
  const api = createApi('attachment-client-token');
  const file = new File([new Uint8Array([0, 255, 65])], 'guide.md', { type: 'text/markdown' });
  assert.deepEqual(await api.uploadAttachment('project / one', 'chat:1', file, 'upload-operation-1'), { attachment });
  await api.uploadAttachment('project / one', 'chat:1', file, 'upload-operation-1');
  assert.deepEqual(requests.map(({ path, method, idempotencyKey }) => [path, method, idempotencyKey]), [
    ['/v1/projects/project%20%2F%20one/conversations/chat%3A1/attachments', 'POST', 'upload-operation-1'],
    ['/v1/projects/project%20%2F%20one/conversations/chat%3A1/attachments', 'POST', 'upload-operation-1']
  ], 'A retry can reuse its caller-owned idempotency key without changing the scoped route.');
  assert.ok(requests.every(request => request.authorization === ("Bearer " + "attachment-client-token")));
  assert.deepEqual(requests[0]?.body, { name: 'guide.md', contentBase64: 'AP9B' });

  let fetchCalls = 0;
  globalThis.fetch = (async (_input, init) => {
    fetchCalls++;
    const body = JSON.parse(String(init?.body)) as { contentBase64: string };
    assert.equal(atob(body.contentBase64).length, MAX_ATTACHMENT_UPLOAD_BYTES, 'The maximum decoded-byte size is accepted.');
    assert.ok(new TextEncoder().encode(String(init?.body)).byteLength <= 2_800_000, 'Base64 and JSON fit the expected gateway body bound.');
    return Response.json({ attachment: { ...attachment, byteLength: MAX_ATTACHMENT_UPLOAD_BYTES } });
  }) as typeof fetch;
  await api.uploadAttachment('project', 'chat', new File([new Uint8Array(MAX_ATTACHMENT_UPLOAD_BYTES)], 'max.txt'), 'max-upload');
  assert.equal(fetchCalls, 1);
  await assert.rejects(api.uploadAttachment('project', 'chat', new File([new Uint8Array(MAX_ATTACHMENT_UPLOAD_BYTES + 1)], 'large.txt'), 'too-large'), error =>
    error instanceof ApiError && error.status === 413 && error.code === 'ATTACHMENT_LIMIT_EXCEEDED');
  await assert.rejects(api.uploadAttachment('project', 'chat', file, '  '), error =>
    error instanceof ApiError && error.status === 400 && error.code === 'IDEMPOTENCY_KEY_REQUIRED');
  assert.equal(fetchCalls, 1, 'Oversized files and empty idempotency keys are rejected before sending a request.');
});

test('project artifact requests are authenticated, project-scoped, idempotent, and download only bounded Markdown', async () => {
  const artifact: ProjectArtifact = { id: '00000000-0000-4000-8000-000000000001', projectId: 'project / one',
    conversationId: 'conversation:1', sourceMessageId: 'message/1', name: 'echa-response-deadbeef.md', format: 'markdown',
    mediaType: 'text/markdown', byteLength: 8, sha256: 'a'.repeat(64), version: 1, createdAt: '2026-12-12T00:00:00.000Z',
    updatedAt: '2026-12-12T00:00:00.000Z', content: '# saved' };
  const calls: Array<{ path: string; method: string; authorization: string | null; idempotencyKey: string | null; body: unknown; cache: RequestCache | undefined }> = [];
  globalThis.fetch = (async (input, init) => {
    const path = new URL(String(input), 'http://localhost').pathname;
    calls.push({ path, method: init?.method ?? 'GET', authorization: new Headers(init?.headers).get('authorization'),
      idempotencyKey: new Headers(init?.headers).get('idempotency-key'),
      body: init?.body ? JSON.parse(String(init.body)) as unknown : null, cache: init?.cache });
    if (path.endsWith('/download')) return new Response(artifact.content, { headers: {
      'content-type': 'text/markdown; charset=utf-8', 'content-disposition': `attachment; filename="${artifact.name}"`
    } });
    if (init?.method === 'DELETE') return new Response(null, { status: 204 });
    if (path.endsWith('/versions')) return Response.json({ versions: [{ version: 1, byteLength: 8, sha256: artifact.sha256, createdAt: artifact.createdAt }], truncated: false });
    if (path.endsWith('/versions/1')) return Response.json({ artifact });
    if (init?.method === 'PUT') return Response.json({ artifact: { ...artifact, version: 2, content: '# updated' }, created: true, replayed: false }, { status: 201 });
    if (path.endsWith('/artifacts') && init?.method !== 'POST') return Response.json({ artifacts: [artifact], truncated: false });
    return Response.json({ artifact });
  }) as typeof fetch;
  const api = createApi('artifact-client-token');
  assert.deepEqual(await api.projectArtifacts('project / one'), { artifacts: [artifact], truncated: false });
  assert.deepEqual(await api.createProjectArtifactFromMessage('project / one', 'conversation:1', 'message/1', 'artifact-operation-1'), { artifact });
  assert.deepEqual(await api.getProjectArtifact('project / one', artifact.id), { artifact });
  assert.deepEqual(await api.projectArtifactVersions('project / one', artifact.id), {
    versions: [{ version: 1, byteLength: 8, sha256: artifact.sha256, createdAt: artifact.createdAt }], truncated: false
  });
  assert.deepEqual(await api.getProjectArtifactVersion('project / one', artifact.id, 1), { artifact });
  const saveResult = await api.saveProjectArtifactVersion('project / one', artifact.id,
    { content: '# updated', expectedVersion: 1, expectedSha256: artifact.sha256 }, 'artifact-edit-1');
  assert.equal(saveResult.created, true);
  assert.equal(saveResult.artifact.version, 2);
  const download = await api.downloadProjectArtifact('project / one', artifact.id);
  assert.equal(download.fileName, artifact.name);
  assert.equal(await download.blob.text(), artifact.content);
  assert.equal(await api.deleteProjectArtifact('project / one', artifact.id), null);
  assert.deepEqual(calls.map(({ path, method }) => [path, method]), [
    ['/v1/projects/project%20%2F%20one/artifacts', 'GET'],
    ['/v1/projects/project%20%2F%20one/artifacts/from-message', 'POST'],
    [`/v1/projects/project%20%2F%20one/artifacts/${artifact.id}`, 'GET'],
    [`/v1/projects/project%20%2F%20one/artifacts/${artifact.id}/versions`, 'GET'],
    [`/v1/projects/project%20%2F%20one/artifacts/${artifact.id}/versions/1`, 'GET'],
    [`/v1/projects/project%20%2F%20one/artifacts/${artifact.id}`, 'PUT'],
    [`/v1/projects/project%20%2F%20one/artifacts/${artifact.id}/download`, 'GET'],
    [`/v1/projects/project%20%2F%20one/artifacts/${artifact.id}`, 'DELETE']
  ]);
  assert.ok(calls.every(call => call.authorization === ("Bearer " + "artifact-client-token") && call.cache === 'no-store'));
  assert.equal(calls[1]?.idempotencyKey, 'artifact-operation-1');
  assert.equal(calls[5]?.idempotencyKey, 'artifact-edit-1');
  assert.deepEqual(calls[5]?.body, { content: '# updated', expectedVersion: 1, expectedSha256: artifact.sha256 });
  assert.deepEqual(calls[1]?.body, { conversationId: 'conversation:1', messageId: 'message/1' },
    'The browser sends only identifiers; the server reads saved answer content.');
  assert.equal(MAX_PROJECT_ARTIFACT_BYTES, 256_000);
});

test('artifact download rejects wrong MIME, unsafe names, oversized data and sanitized server failures', async () => {
  const api = createApi('never-include-this-token');
  globalThis.fetch = (async () => new Response('bad', { headers: {
    'content-type': 'text/html', 'content-disposition': 'attachment; filename="evil.html"'
  } })) as typeof fetch;
  await assert.rejects(api.downloadProjectArtifact('project', 'artifact'), error =>
    error instanceof ApiError && error.status === 502 && error.code === 'PROJECT_ARTIFACT_DOWNLOAD_INVALID' && !error.message.includes('never-include-this-token'));
  globalThis.fetch = (async () => Response.json({ error: 'PROJECT_ARTIFACT_NOT_FOUND' }, { status: 404 })) as typeof fetch;
  await assert.rejects(api.downloadProjectArtifact('project', 'artifact'), error =>
    error instanceof ApiError && error.status === 404 && error.code === 'PROJECT_ARTIFACT_NOT_FOUND' && !error.message.includes('never-include-this-token'));
});

test('user message persistence sends attachment IDs and returns durable attachment summaries', async () => {
  let requestPath = '';
  let idempotencyKey: string | null = null;
  let requestBody: unknown;
  const message = { id: 'message-1', conversationId: 'chat-1', role: 'user', content: 'Use this file', createdAt: '2026-12-10T00:00:00.000Z',
    attachments: [{ id: 'attachment-1', name: 'guide.md', format: 'markdown', byteLength: 3, sha256: 'b'.repeat(64), createdAt: '2026-12-10T00:00:00.000Z' }] };
  globalThis.fetch = (async (input, init) => {
    requestPath = String(input);
    idempotencyKey = new Headers(init?.headers).get('idempotency-key');
    requestBody = JSON.parse(String(init?.body));
    return Response.json(message);
  }) as typeof fetch;
  const result = await createApi('message-client-token').createMessage('project-1', 'chat-1', 'user', 'Use this file', 'message-operation-1', undefined,
    ['attachment-1', 'attachment-1']);
  assert.equal(requestPath, '/v1/projects/project-1/conversations/chat-1/messages');
  assert.equal(idempotencyKey, 'message-operation-1');
  assert.deepEqual(requestBody, { role: 'user', content: 'Use this file', attachmentIds: ['attachment-1'] });
  assert.deepEqual(result.attachments, message.attachments, 'The just-saved user message exposes the server summaries.');
});

test('message reload retains attachment summaries and feedback without client-extracted chat text', async () => {
  const summary = { id: 'attachment-1', name: 'guide.md', format: 'markdown', byteLength: 3, sha256: 'c'.repeat(64), createdAt: '2026-12-10T00:00:00.000Z' };
  const feedback = { rating: 'negative', updatedAt: '2026-12-10T00:01:00.000Z' };
  const userMessage = { id: 'message-1', conversationId: 'chat-1', role: 'user', content: 'Question', createdAt: '2026-12-10T00:00:00.000Z', attachments: [summary] };
  const assistantMessage = { id: 'message-2', conversationId: 'chat-1', role: 'assistant', content: 'Answer', createdAt: '2026-12-10T00:01:00.000Z', feedback };
  globalThis.fetch = (async () => Response.json({ messages: [userMessage, assistantMessage], nextBefore: null })) as typeof fetch;
  const page = await createApi('reload-client-token').messages('project-1', 'chat-1');
  assert.deepEqual(page.messages[0]?.attachments, [summary]);
  assert.deepEqual(page.messages[1]?.feedback, feedback, 'The reloaded assistant message retains the persisted feedback rating and update timestamp.');
  assert.equal(page.messages[0]?.content, 'Question', 'Reload only carries the persisted user text; extracted chunks are not inserted by the browser.');
});

test('attachment preview GET and unbound DELETE share the scoped attachment resource path', async () => {
  const attachment = { id: 'file/id', projectId: 'project / one', conversationId: 'chat:1', name: 'guide.md', format: 'markdown',
    byteLength: 3, sha256: 'd'.repeat(64), createdAt: '2026-12-10T00:00:00.000Z', chunks: [] };
  const requests: Array<{ path: string; method: string; authorization: string | null }> = [];
  globalThis.fetch = (async (input, init) => {
    requests.push({ path: new URL(String(input), 'http://localhost').pathname, method: init?.method ?? 'GET',
      authorization: new Headers(init?.headers).get('authorization') });
    return init?.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({ attachment });
  }) as typeof fetch;
  const api = createApi('preview-client-token');
  assert.deepEqual(await api.getAttachment('project / one', 'chat:1', 'file/id'), { attachment });
  assert.equal(await api.deleteAttachment('project / one', 'chat:1', 'file/id'), null,
    'The shared JSON request helper accepts a successful 204 response with no body.');
  assert.deepEqual(requests, [
    { path: '/v1/projects/project%20%2F%20one/conversations/chat%3A1/attachments/file%2Fid', method: 'GET', authorization: ("Bearer " + "preview-client-token") },
    { path: '/v1/projects/project%20%2F%20one/conversations/chat%3A1/attachments/file%2Fid', method: 'DELETE', authorization: ("Bearer " + "preview-client-token") }
  ]);
});

test('plugin catalog, lifecycle, skill lookup, and declared tool calls use authenticated project routes', async () => {
  const requests: Array<{ path: string; method: string; authorization: string | null; body: unknown }> = [];
  globalThis.fetch = (async (input, init) => {
    const path = new URL(String(input), 'http://localhost').pathname;
    requests.push({ path, method: init?.method ?? 'GET', authorization: new Headers(init?.headers).get('authorization'),
      body: init?.body ? JSON.parse(String(init.body)) as unknown : null });
    return Response.json(path.endsWith('/catalog') ? { plugins: [] } : path.endsWith('/skills/research-brief')
      ? { pluginId: 'echa.sample.research-tools', pluginVersion: '1.0.0', id: 'research-brief', description: 'Brief', instructions: 'Check sources.' }
      : path.endsWith('/mcp-tools/echo') ? { content: [{ type: 'text', text: 'hello' }] }
      : path.endsWith('/uninstall') ? { uninstalled: true }
      : { id: 'echa.sample.research-tools', version: '1.0.0', status: 'enabled', permissions: ['mcp.read', 'skills.read'], manifestSha256: 'a'.repeat(64) });
  }) as typeof fetch;
  const api = createApi(fixtureCredential);
  await api.pluginCatalog();
  await api.projectPlugins('project id');
  await api.installPlugin('project id', 'echa.sample.research-tools');
    await api.enablePlugin('project id', 'echa.sample.research-tools', ['skills.read']);
    await api.enablePlugin('project id', 'echa.sample.research-tools', []);
  await api.pluginSkill('project id', 'echa.sample.research-tools', 'research-brief');
  await api.callPluginTool('project id', 'echa.sample.research-tools', 'echo', { value: 'hello' });
  await api.updatePlugin('project id', 'echa.sample.research-tools', '1.1.0');
  await api.pluginAction('project id', 'echa.sample.research-tools', 'revoke');
  await api.pluginAction('project id', 'echa.sample.research-tools', 'uninstall');
  assert.deepEqual(requests.map(({ path, method }) => [path, method]), [
    ['/v1/plugins/catalog', 'GET'],
    ['/v1/projects/project%20id/plugins', 'GET'],
    ['/v1/projects/project%20id/plugins/install', 'POST'],
    ['/v1/projects/project%20id/plugins/echa.sample.research-tools/enable', 'POST'],
      ['/v1/projects/project%20id/plugins/echa.sample.research-tools/enable', 'POST'],
    ['/v1/projects/project%20id/plugins/echa.sample.research-tools/skills/research-brief', 'GET'],
    ['/v1/projects/project%20id/plugins/echa.sample.research-tools/mcp-tools/echo', 'POST'],
    ['/v1/projects/project%20id/plugins/echa.sample.research-tools/update', 'POST'],
    ['/v1/projects/project%20id/plugins/echa.sample.research-tools/revoke', 'POST'],
    ['/v1/projects/project%20id/plugins/echa.sample.research-tools/uninstall', 'POST']
  ]);
  assert.ok(requests.every(request => request.authorization === `Bearer ${fixtureCredential}`));
  assert.deepEqual(requests[2]?.body, { pluginId: 'echa.sample.research-tools' });
    assert.deepEqual(requests[3]?.body, { permissions: ['skills.read'] }, 'only explicitly selected grants are sent');
    assert.deepEqual(requests[4]?.body, { permissions: [] }, 'no implicit or default grants are sent');
    assert.deepEqual(requests[6]?.body, { args: { value: 'hello' } });
    assert.deepEqual(requests[7]?.body, { version: '1.1.0' });
});

test('conversation mode and Engineering task calls remain scoped, authenticated, and exact-targeted', async () => {
  const requests: Array<{ path: string; method: string; authorization: string | null; idempotencyKey: string | null; body: unknown; signal?: AbortSignal | null }> = [];
  globalThis.fetch = (async (input, init) => {
    const path = new URL(String(input), 'http://localhost').pathname;
    requests.push({ path, method: init?.method ?? 'GET',
      authorization: new Headers(init?.headers).get('authorization'), idempotencyKey: new Headers(init?.headers).get('idempotency-key'),
      body: init?.body ? JSON.parse(String(init.body)) as unknown : null, signal: init?.signal });
    if (path.endsWith('/conversations')) return Response.json({ id: 'c/1', projectId: 'p/1', title: 'Engineering', parentId: null,
      createdAt: '2026-12-10T00:00:00.000Z', archivedAt: null, deletedAt: null, isTemporary: false, expiresAt: null, mode: 'engineering' });
    if (path.endsWith('/mode')) return Response.json({ id: 'c/1', projectId: 'p/1', title: 'Engineering', parentId: null,
      createdAt: '2026-12-10T00:00:00.000Z', archivedAt: null, deletedAt: null, isTemporary: false, expiresAt: null, mode: 'research' });
    const requestedTaskId = (requests.at(-1)?.body as { taskId?: string } | null)?.taskId;
    return Response.json({ id: requestedTaskId ?? 'task-1', projectId: 'p/1', objective: 'Implement it', state: 'verifying', revision: 2,
      evidence: 'provider output', createdAt: '2026-12-10T00:00:00.000Z', updatedAt: '2026-12-10T00:00:01.000Z', conversationId: 'c/1', sourceMessageId: 'm/1' });
  }) as typeof fetch;
  const api = createApi('mode-client-test-token');
  const conversation = await api.createConversation('p/1', 'Engineering', { mode: 'engineering' });
  await api.updateConversationMode('p/1', 'c/1', 'research');
  const createController = new AbortController();
  await api.createConversationEngineeringTask('p/1', 'c/1', 'm/1', 'stable-engineering-message-key', createController.signal);
  const runController = new AbortController();
  const task = await api.runNextTask('p/1', 'local-only', 'local-model', 'ollama', undefined, undefined, 'task-1', runController.signal);
  const codexTask = await api.runNextTask('p/1', 'cloud-assisted', undefined, undefined, undefined, undefined, 'task-2', undefined, 'codex-app-server');
  assert.equal(conversation.mode, 'engineering');
  assert.equal(task.conversationId, 'c/1');
  assert.equal(codexTask.id, 'task-2');
  assert.deepEqual(requests.map(({ path, method }) => [path, method]), [
    ['/v1/projects/p%2F1/conversations', 'POST'],
    ['/v1/projects/p%2F1/conversations/c%2F1/mode', 'PUT'],
    ['/v1/projects/p%2F1/conversations/c%2F1/messages/m%2F1/engineering-task', 'POST'],
    ['/v1/projects/p%2F1/tasks/run-next', 'POST'],
    ['/v1/projects/p%2F1/tasks/run-next', 'POST']
  ]);
  assert.deepEqual(requests[0]?.body, { title: 'Engineering', parentId: null, temporary: false, mode: 'engineering' });
  assert.deepEqual(requests[1]?.body, { mode: 'research' });
  assert.equal(requests[2]?.idempotencyKey, 'stable-engineering-message-key');
  assert.equal(requests[2]?.signal, createController.signal, 'Stop aborts task creation if it is still in flight.');
  assert.deepEqual(requests[3]?.body, { privacy: 'local-only', model: 'local-model', providerId: 'ollama', taskId: 'task-1' });
  assert.equal(requests[3]?.signal, runController.signal, 'Stop can abort the exact task run request and propagate cancellation to the server.');
  assert.deepEqual(requests[4]?.body, { privacy: 'cloud-assisted', taskId: 'task-2', engine: 'codex-app-server' },
    'Codex can run an exact Engineering task without requiring a ModelRegistry model.');
  assert.ok(requests.every(request => request.authorization === ("Bearer " + "mode-client-test-token")));
});

test('native remains the omitted task-engine default and Codex is excluded from local-only mode', () => {
  assert.equal(effectiveTaskExecutionEngine('local-only', 'codex-app-server'), 'native');
  assert.equal(effectiveTaskExecutionEngine('cloud-assisted', 'codex-app-server'), 'codex-app-server');
  assert.equal(taskExecutionRequiresModel('engineering', 'cloud-assisted', 'codex-app-server'), false);
  assert.equal(taskExecutionRequiresModel('engineering', 'local-only', 'codex-app-server'), true);
  assert.equal(taskExecutionRequiresModel('chat', 'cloud-assisted', 'codex-app-server'), true);
  assert.equal(taskExecutionRequiresModel('research', 'cloud-assisted', 'codex-app-server'), true);
});

test('human conflict disposition calls the exact scoped route with an idempotency key', async () => {
  let requestPath = '';
  let requestMethod = '';
  let authorization = '';
  let idempotencyKey = '';
  let requestBody: unknown;
  globalThis.fetch = (async (input, init) => {
    requestPath = new URL(String(input), 'http://localhost').pathname;
    requestMethod = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    authorization = headers.get('authorization') ?? '';
    idempotencyKey = headers.get('idempotency-key') ?? '';
    requestBody = init?.body ? JSON.parse(String(init.body)) as unknown : null;
    return Response.json({ conflict: { key: 'release.version', fingerprint: 'a'.repeat(64), status: 'human-selected',
      observations: [], disposition: { decision: 'select', selectedResultId: 'result-1',
        note: 'Chosen for the working draft pending a source check.', reviewedAt: '2026-12-11T00:00:00.000Z' } } });
  }) as typeof fetch;
  const api = createApi('conflict-review-token');
  const input = { fingerprint: 'a'.repeat(64), decision: 'select' as const, selectedResultId: 'result-1',
    note: 'Chosen for the working draft pending a source check.' };
  const result = await api.reviewAgentAssignmentConflict('project /1', 'parent:1', 'release.version', input, 'review-key-1');
  assert.equal(requestPath, '/v1/projects/project%20%2F1/tasks/parent%3A1/assignments/conflicts/release.version/disposition');
  assert.equal(requestMethod, 'POST');
  assert.equal(authorization, ("Bearer " + "conflict-review-token"));
  assert.equal(idempotencyKey, 'review-key-1');
  assert.deepEqual(requestBody, input);
  assert.equal(result.conflict.status, 'human-selected');
});
