import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { Store } from '../src/storage.js';

function triggerInput(options: Partial<{
  eventType: 'task.failed' | 'task.blocked'; objective: string; backgroundAllowed: boolean;
  notificationsEnabled: boolean; quietHours: { start: string; end: string; timeZone: string } | null;
}> = {}) {
  return {
    eventType: options.eventType ?? 'task.failed',
    objective: options.objective ?? 'Review the failed work and prepare a recovery recommendation.',
    backgroundAllowed: options.backgroundAllowed ?? false,
    notificationsEnabled: options.notificationsEnabled ?? true,
    quietHours: options.quietHours ?? null
  };
}

function enableDaemon(store: Store): string {
  store.setPersonalAgentDaemonEnabled(true);
  const instanceId = randomUUID();
  assert.equal(store.tryAcquirePersonalAgentDaemon(instanceId, process.pid), true);
  return instanceId;
}

function createFailure(store: Store, projectId: string, objective: string, nextState: 'failed' | 'blocked' = 'failed') {
  const task = store.createTask(projectId, objective);
  const claim = store.claimNextTaskLease(projectId);
  assert.equal(claim?.task.id, task.id);
  return store.transitionTask(projectId, task.id, claim!.task.revision, nextState);
}

test('offline recovery defers overdue notices through the next local quiet window atomically', () => {
  const store = new Store(':memory:');
  const project = store.createProject('Offline quiet recovery');
  const agent = store.createPersonalAgent(project.id, { name: 'Monitor', goal: 'Notify after quiet hours' });
  const trigger = store.createPersonalAgentEventTrigger(project.id, agent.id, triggerInput({
    quietHours: { start: '22:00', end: '07:00', timeZone: 'America/New_York' }
  }), 'offline-quiet').trigger;
  const instanceId = enableDaemon(store);
  try {
    // 10:00 local, outside quiet hours. The daemon next wakes at 23:00 the following day.
    const createdAt = '2026-01-10T15:00:00.000Z', wakeAt = '2026-01-12T04:00:00.000Z';
    const availableAt = '2026-01-12T12:00:00.000Z';
    store.db.prepare('UPDATE personal_agent_daemon_runtime SET lease_expires_at=? WHERE id=1').run('2026-01-13T00:00:00.000Z');
    createFailure(store, project.id, 'Review after downtime');
    assert.equal(store.processPersonalAgentEventTriggers(instanceId, createdAt), 1);
    const fire = () => store.db.prepare(`SELECT notification_state AS state,notification_due_at AS due
      FROM personal_agent_trigger_fires WHERE trigger_id=?`).get(trigger.id) as { state: string; due: string | null };
    assert.deepEqual({ ...fire() }, { state: 'pending', due: createdAt });
    store.db.exec(`CREATE TRIGGER fail_defer BEFORE UPDATE OF notification_due_at ON personal_agent_trigger_fires
      BEGIN SELECT RAISE(ABORT,'TEST_DEFER_FAILURE'); END`);
    assert.throws(() => store.deliverDuePersonalAgentTriggerNotifications(instanceId, wakeAt), /TEST_DEFER_FAILURE/u);
    assert.deepEqual({ ...fire() }, { state: 'pending', due: createdAt });
    store.db.exec('DROP TRIGGER fail_defer');
    assert.equal(store.deliverDuePersonalAgentTriggerNotifications(instanceId, wakeAt), 0);
    assert.deepEqual({ ...fire() }, { state: 'pending', due: availableAt });
    assert.equal(store.deliverDuePersonalAgentTriggerNotifications(instanceId, wakeAt), 0);
    assert.equal(store.recentEvents(project.id, 100)?.filter(event => event.type === 'personal-agent.trigger-notification').length, 0);
    assert.equal(store.deliverDuePersonalAgentTriggerNotifications(instanceId, availableAt), 1);
    assert.deepEqual({ ...fire() }, { state: 'delivered', due: null });
    assert.equal(store.deliverDuePersonalAgentTriggerNotifications(instanceId, availableAt), 0);
    assert.equal(store.recentEvents(project.id, 100)?.filter(event => event.type === 'personal-agent.trigger-notification').length, 1);
  } finally { store.releasePersonalAgentDaemon(instanceId); store.close(); }
});
