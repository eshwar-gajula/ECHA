import { Elysia } from 'elysia';
import { Value } from 'typebox/value';
import { createPersonalAgentEventTriggerSchema, taskIdempotencyKeySchema, personalAgentTriggerFireList, personalAgentTriggerNotificationsSchema,
  type PersonalAgentTriggerNotifications,
  type CreatePersonalAgentEventTriggerInput } from './task-contracts.js';
import type { Harness } from './harness.js';
import type { Store } from './storage.js';

const noStoreHeaders = { 'cache-control': 'no-store' };

function jsonResponse(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: noStoreHeaders });
}

/** Feature routes are mounted behind the authenticated Hono gateway via Elysia's Web Request handler. */
export function createPersonalAgentEventTriggerApi(store: Store, harness?: Harness) {
  return new Elysia()
    .patch('/v1/projects/:projectId/personal-agents/:agentId/event-triggers/:triggerId', async ({ params, request }) => {
      const body: unknown = await request.json().catch(() => null);
      if (!Value.Check(personalAgentTriggerNotificationsSchema, body)) return jsonResponse({ error: 'INVALID_TRIGGER_NOTIFICATIONS' }, 400);
      try {
        const trigger = store.updatePersonalAgentTriggerNotifications(params.projectId, params.agentId, params.triggerId, body as PersonalAgentTriggerNotifications);
        return trigger ? jsonResponse({ trigger }) : jsonResponse({ error: 'PERSONAL_AGENT_EVENT_TRIGGER_NOT_FOUND' }, 404);
      } catch (error) {
        const code = error instanceof Error ? error.message : '';
        if (code === 'PERSONAL_AGENT_TRIGGER_DISABLED') return jsonResponse({ error: code }, 409);
        if (['INVALID_QUIET_HOURS', 'INVALID_QUIET_HOURS_TIME_ZONE', 'QUIET_HOURS_END_UNRESOLVABLE'].includes(code)) return jsonResponse({ error: code }, 400);
        throw error;
      }
    })
    .get('/v1/projects/:projectId/personal-agents/:agentId/event-triggers/:triggerId/fires', ({ params, request }) => {
      const query = new URL(request.url).searchParams, before = query.get('before');
      if ([...query.keys()].some(key => key !== 'before' || query.getAll(key).length !== 1) ||
          (before !== null && !/^[1-9]\d{0,15}$/u.test(before)) || (before !== null && !Number.isSafeInteger(Number(before)))) {
        return jsonResponse({ error: 'INVALID_TRIGGER_CURSOR' }, 400);
      }
      const result = store.listPersonalAgentTriggerFires(params.projectId, params.agentId, params.triggerId, before === null ? undefined : Number(before));
      if (!result) return jsonResponse({ error: 'PERSONAL_AGENT_EVENT_TRIGGER_NOT_FOUND' }, 404);
      if (!Value.Check(personalAgentTriggerFireList, result)) return jsonResponse({ error: 'INVALID_TRIGGER_HISTORY' }, 500);
      return jsonResponse(result);
    })
    .get('/v1/projects/:projectId/personal-agents/:agentId/event-triggers', ({ params }) => {
      const result = store.listPersonalAgentEventTriggers(params.projectId, params.agentId);
      if (!result) return jsonResponse({ error: 'PERSONAL_AGENT_NOT_FOUND' }, 404);
      return jsonResponse(result);
    })
    .post('/v1/projects/:projectId/personal-agents/:agentId/event-triggers', async ({ params, request }) => {
      const { projectId, agentId } = params;
      if (!store.getProject(projectId)) return jsonResponse({ error: 'PROJECT_NOT_FOUND' }, 404);
      const key = request.headers.get('idempotency-key');
      if (!key || !Value.Check(taskIdempotencyKeySchema, key)) return jsonResponse({ error: 'INVALID_IDEMPOTENCY_KEY' }, 400);
      const body: unknown = await request.json().catch(() => null);
      if (!Value.Check(createPersonalAgentEventTriggerSchema, body)) return jsonResponse({ error: 'INVALID_PERSONAL_AGENT_EVENT_TRIGGER' }, 400);
      try {
        const result = store.createPersonalAgentEventTrigger(projectId, agentId, body as CreatePersonalAgentEventTriggerInput, key);
        return jsonResponse({ trigger: result.trigger }, result.created ? 201 : 200);
      } catch (error) {
        const code = error instanceof Error ? error.message : 'PERSONAL_AGENT_EVENT_TRIGGER_FAILED';
        if (code === 'PERSONAL_AGENT_NOT_FOUND') return jsonResponse({ error: code }, 404);
        if (['PERSONAL_AGENT_NOT_ACTIVE', 'EVENT_TRIGGER_BACKGROUND_REQUIRES_LOCAL_ONLY', 'IDEMPOTENCY_CONFLICT'].includes(code)) {
          return jsonResponse({ error: code }, 409);
        }
        if (['INVALID_QUIET_HOURS', 'INVALID_QUIET_HOURS_TIME_ZONE', 'QUIET_HOURS_END_UNRESOLVABLE', 'INVALID_IDEMPOTENCY_KEY'].includes(code)) {
          return jsonResponse({ error: code }, 400);
        }
        throw error;
      }
    })
    .delete('/v1/projects/:projectId/personal-agents/:agentId/event-triggers/:triggerId', ({ params }) => {
      const { projectId, agentId, triggerId } = params;
      const result = store.disablePersonalAgentEventTrigger(projectId, agentId, triggerId);
      if (!result) return jsonResponse({ error: 'PERSONAL_AGENT_EVENT_TRIGGER_NOT_FOUND' }, 404);
      const daemonStatus = store.getPersonalAgentDaemonStatus();
      const detachedTaskId = daemonStatus.activeProjectId === projectId && result.activeTaskIds.includes(daemonStatus.activeTaskId ?? '')
        ? daemonStatus.activeTaskId : null;
      let cancellationRequested = detachedTaskId !== null;
      for (const taskId of result.activeTaskIds) {
        if (harness?.cancel(taskId)) cancellationRequested = true;
      }
      return jsonResponse({ trigger: result.trigger, cancellationRequested });
    });
}
