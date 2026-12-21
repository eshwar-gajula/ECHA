import type { DatabaseSync } from 'node:sqlite';
import { Type } from 'typebox';
import { Value } from 'typebox/value';
const personalAgentScheduleRecurrenceSchema = Type.Union([
  Type.Object({ frequency: Type.Literal('daily') }, { additionalProperties: false }),
  Type.Object({ frequency: Type.Literal('weekly'), weekdays: Type.Array(Type.Integer({ minimum: 1, maximum: 7 }),
    { minItems: 1, maxItems: 7, uniqueItems: true }) }, { additionalProperties: false })
]);

const text = Type.String(), nullable = Type.Union([text, Type.Null()]);
const count = Type.Integer({ minimum: 0 });
const strict = { additionalProperties: false };
export const automationExportRowSchemas = {
  personalAgentSchedules: Type.Object({ id: text, agentId: text, objective: text, localDateTime: text, timeZone: text,
    disambiguation: nullable, dueAt: text, misfirePolicy: text, state: text, taskId: nullable, createdAt: text, updatedAt: text,
    promotedAt: nullable, recurrence: Type.Union([personalAgentScheduleRecurrenceSchema, Type.Null()]), nextLocalDateTime: nullable,
    occurrenceIndex: count, terminalReason: nullable }, strict),
  personalAgentTriggers: Type.Object({ id: text, agentId: text, eventType: text, objective: text, notificationsEnabled: Type.Boolean(),
    quietHoursStart: nullable, quietHoursEnd: nullable, timeZone: nullable, state: text, createdAt: text, updatedAt: text }, strict),
  personalAgentOccurrences: Type.Object({ id: text, scheduleId: text, occurrenceKey: text, localDateTime: text, dueAt: nullable,
    state: text, taskId: nullable, createdAt: text, coalescedCount: count, coalescedThroughLocalDateTime: nullable }, strict),
  personalAgentTriggerFires: Type.Object({ id: text, triggerId: text, sourceSequence: count, sourceEventType: text,
    sourceTaskId: text, taskId: text, notificationState: text, notificationDueAt: nullable, createdAt: text, updatedAt: text }, strict)
} as const;
export type AutomationExportSection = keyof typeof automationExportRowSchemas;

// Deliberate projections exclude authorization flags, idempotency keys, request hashes and profile snapshots.
const selections: Record<AutomationExportSection, string> = {
  personalAgentSchedules: `SELECT id,agent_id AS agentId,objective,local_datetime AS localDateTime,time_zone AS timeZone,
    disambiguation,due_at AS dueAt,misfire_policy AS misfirePolicy,state,
    CASE WHEN NOT EXISTS(SELECT 1 FROM conversation_tasks ct JOIN conversations c ON c.id=ct.conversation_id
      WHERE ct.task_id=personal_agent_schedules.task_id AND (c.is_temporary=1 OR c.deleted_at IS NOT NULL)) THEN task_id END AS taskId,created_at AS createdAt,
    updated_at AS updatedAt,promoted_at AS promotedAt,recurrence_json AS recurrence,next_local_datetime AS nextLocalDateTime,
    occurrence_index AS occurrenceIndex,terminal_reason AS terminalReason FROM personal_agent_schedules WHERE project_id=? ORDER BY created_at,id`,
  personalAgentTriggers: `SELECT id,agent_id AS agentId,event_type AS eventType,objective,notifications_enabled AS notificationsEnabled,
    quiet_hours_start AS quietHoursStart,quiet_hours_end AS quietHoursEnd,time_zone AS timeZone,state,created_at AS createdAt,
    updated_at AS updatedAt FROM personal_agent_event_triggers WHERE project_id=? ORDER BY created_at,id`,
  personalAgentOccurrences: `SELECT id,schedule_id AS scheduleId,occurrence_key AS occurrenceKey,local_datetime AS localDateTime,
    due_at AS dueAt,state,task_id AS taskId,created_at AS createdAt,coalesced_count AS coalescedCount,
    coalesced_through_local_datetime AS coalescedThroughLocalDateTime FROM personal_agent_schedule_occurrences
    WHERE project_id=? AND NOT EXISTS(SELECT 1 FROM conversation_tasks ct JOIN conversations c ON c.id=ct.conversation_id
      WHERE ct.task_id=personal_agent_schedule_occurrences.task_id AND (c.is_temporary=1 OR c.deleted_at IS NOT NULL)) ORDER BY created_at,id`,
  personalAgentTriggerFires: `SELECT f.id,f.trigger_id AS triggerId,f.source_sequence AS sourceSequence,f.source_event_type AS sourceEventType,
    f.source_task_id AS sourceTaskId,f.task_id AS taskId,f.notification_state AS notificationState,
    f.notification_due_at AS notificationDueAt,f.created_at AS createdAt,f.updated_at AS updatedAt FROM personal_agent_trigger_fires f
    JOIN tasks t ON t.id=f.source_task_id AND t.project_id=f.project_id WHERE f.project_id=?
    AND NOT EXISTS(SELECT 1 FROM conversation_tasks ct JOIN conversations c ON c.id=ct.conversation_id
      WHERE ct.task_id IN (f.source_task_id,f.task_id) AND (c.is_temporary=1 OR c.deleted_at IS NOT NULL)) ORDER BY f.created_at,f.id`
};

export function* readAutomationExportRows(db: DatabaseSync, projectId: string, section: AutomationExportSection): Generator<Record<string, unknown>> {
  for (const row of db.prepare(selections[section]).iterate(projectId)) {
    const result: Record<string, unknown> = { ...row };
    if (section === 'personalAgentSchedules') {
      try { result.recurrence = result.recurrence === null ? null : JSON.parse(String(result.recurrence)); }
      catch { throw new Error('PROJECT_AUTOMATION_EXPORT_CORRUPT'); }
      if (result.recurrence !== null && !Value.Check(personalAgentScheduleRecurrenceSchema, result.recurrence)) throw new Error('PROJECT_AUTOMATION_EXPORT_CORRUPT');
    }
    if (section === 'personalAgentTriggers') result.notificationsEnabled = result.notificationsEnabled === 1;
    if (!Value.Check(automationExportRowSchemas[section], result)) throw new Error('PROJECT_AUTOMATION_EXPORT_CORRUPT');
    yield result;
  }
}
