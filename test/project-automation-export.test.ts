import assert from 'node:assert/strict';
import test from 'node:test';
import { Value } from 'typebox/value';
import { randomUUID } from 'node:crypto';
import { automationExportRowSchemas, readAutomationExportRows } from '../src/project-automation-export.js';
import { Store } from '../src/storage.js';
import { projectExportSchema } from '../src/privacy-contracts.js';

test('automation export scopes configuration and omits operational authorization and request secrets', () => {
  const store = new Store(':memory:');
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    const agent = store.createPersonalAgent(a.id, { name: 'Agent A', goal: 'Private profile goal' });
    const other = store.createPersonalAgent(b.id, { name: 'Agent B', goal: 'Foreign profile' });
    const localDateTime = new Date(Date.now() + 86_400_000).toISOString().slice(0, 16);
    const schedule = { objective: 'Review daily', localDateTime, timeZone: 'UTC', disambiguation: 'earlier' as const, misfirePolicy: 'run_once' as const,
      backgroundAllowed: true, recurrence: { frequency: 'daily' as const } };
    const trigger = { eventType: 'task.failed' as const, objective: 'Review failure', backgroundAllowed: true,
      notificationsEnabled: true, quietHours: { start: '22:00', end: '07:00', timeZone: 'UTC' } };
    store.createPersonalAgentSchedule(a.id, agent.id, schedule, 'secret-schedule-key');
    store.createPersonalAgentSchedule(b.id, other.id, { ...schedule, objective: 'Foreign schedule' }, 'foreign-schedule-key');
    store.createPersonalAgentEventTrigger(a.id, agent.id, trigger, 'secret-trigger-key');
    store.createPersonalAgentEventTrigger(b.id, other.id, { ...trigger, objective: 'Foreign trigger' }, 'foreign-trigger-key');
    const schedules = [...readAutomationExportRows(store.db, a.id, 'personalAgentSchedules')];
    const triggers = [...readAutomationExportRows(store.db, a.id, 'personalAgentTriggers')];
    assert.equal(schedules.length, 1); assert.equal(triggers.length, 1);
    assert.deepEqual(schedules[0]?.recurrence, { frequency: 'daily' });
    assert.equal(triggers[0]?.notificationsEnabled, true);
    assert.equal(Value.Check(automationExportRowSchemas.personalAgentSchedules, schedules[0]), true);
    assert.equal(Value.Check(automationExportRowSchemas.personalAgentTriggers, triggers[0]), true);
    assert.doesNotMatch(JSON.stringify([schedules, triggers]), /secret-|Foreign|Private profile|backgroundAllowed|requestSha256|profileSnapshot/u);
    assert.deepEqual([...readAutomationExportRows(store.db, 'missing', 'personalAgentSchedules')], []);
    const exported = store.exportProject(a.id)!;
    assert.equal(Value.Check(projectExportSchema, exported), true);
    assert.equal(exported.personalAgentSchedules.length, 1);
    assert.equal(exported.personalAgentTriggers.length, 1);
    assert.deepEqual(exported.personalAgentOccurrences, []);
    assert.deepEqual(exported.personalAgentTriggerFires, []);
    assert.doesNotMatch(JSON.stringify(exported), /secret-schedule-key|secret-trigger-key|Foreign schedule|Foreign trigger|backgroundAllowed|profileSnapshot/u);
    const instance = randomUUID();
    store.setPersonalAgentDaemonEnabled(true);
    assert.equal(store.tryAcquirePersonalAgentDaemon(instance, process.pid), true);
    const due = new Date().toISOString();
    store.db.prepare('UPDATE personal_agent_schedules SET due_at=? WHERE project_id=?').run(due, a.id);
    assert.equal(store.promoteDuePersonalAgentSchedules(instance, due), 1);
    const failed = store.createTask(a.id, 'Failure source');
    const lease = store.claimNextTaskLease(a.id)!;
    // The scheduled task may be older than the failure source. Claim the exact task through the standard lease API.
    if (lease.task.id !== failed.id) {
      store.transitionTask(a.id, lease.task.id, lease.task.revision, 'blocked');
      const next = store.claimNextTaskLease(a.id)!;
      assert.equal(next.task.id, failed.id);
      store.transitionTask(a.id, failed.id, next.task.revision, 'failed');
    } else store.transitionTask(a.id, failed.id, lease.task.revision, 'failed');
    store.processPersonalAgentEventTriggers(instance);
    const withHistory = store.exportProject(a.id)!;
    assert.equal(withHistory.personalAgentOccurrences.length, 1);
    assert.equal(withHistory.personalAgentTriggerFires.length, 1);
    assert.equal(Value.Check(projectExportSchema, withHistory), true);
    store.db.prepare('UPDATE personal_agent_schedules SET recurrence_json=? WHERE project_id=?').run('{"frequency":"bogus"}', a.id);
    assert.throws(() => [...readAutomationExportRows(store.db, a.id, 'personalAgentSchedules')], /PROJECT_AUTOMATION_EXPORT_CORRUPT/u);
  } finally { store.close(); }
});
