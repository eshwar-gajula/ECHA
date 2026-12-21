import { Elysia } from 'elysia';
import { Value } from 'typebox/value';
import { createPersonalAgentEventTriggerSchema, taskIdempotencyKeySchema,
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
