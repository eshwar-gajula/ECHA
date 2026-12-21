import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Store } from '../src/storage.js';

const input = { eventType: 'task.failed' as const, objective: 'Review failure', backgroundAllowed: true,
  notificationsEnabled: true, quietHours: { start: '22:00', end: '07:00', timeZone: 'UTC' } };

function failTask(store: Store, projectId: string) {
  const task = store.createTask(projectId, 'Source task');
  const claimed = store.claimNextTaskLease(projectId)!;
  assert.equal(claimed.task.id, task.id);
  store.transitionTask(projectId, task.id, claimed.task.revision, 'failed');
}

test('a corrupt persisted trigger is revoked without blocking other projects or granting background work', () => {
  const store = new Store(':memory:');
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    const aa = store.createPersonalAgent(a.id, { name: 'A', goal: 'Review' });
    const ba = store.createPersonalAgent(b.id, { name: 'B', goal: 'Review' });
    const bad = store.createPersonalAgentEventTrigger(a.id, aa.id, input, 'a').trigger;
    const good = store.createPersonalAgentEventTrigger(b.id, ba.id, input, 'b').trigger;
    failTask(store, a.id); failTask(store, b.id);
    store.db.prepare('UPDATE personal_agent_event_triggers SET time_zone=? WHERE id=?').run('Invalid/Zone', bad.id);
    store.setPersonalAgentDaemonEnabled(true); const owner = randomUUID();
    assert.equal(store.tryAcquirePersonalAgentDaemon(owner, process.pid), true);
    const now = new Date().toISOString();
    assert.equal(store.processPersonalAgentEventTriggers(owner, now), 1);
    assert.equal(store.processPersonalAgentEventTriggers(owner, now), 0);
    assert.equal(store.listPersonalAgentEventTriggers(a.id, aa.id)?.triggers[0]?.state, 'disabled');
    assert.equal(store.listPersonalAgentEventTriggers(b.id, ba.id)?.triggers[0]?.state, 'enabled');
    assert.equal(Number(store.db.prepare('SELECT count(*) n FROM personal_agent_trigger_fires WHERE trigger_id=?').get(bad.id)?.n), 0);
    assert.equal(Number(store.db.prepare('SELECT count(*) n FROM personal_agent_trigger_fires WHERE trigger_id=?').get(good.id)?.n), 1);
    assert.equal(Number(store.db.prepare("SELECT count(*) n FROM events WHERE scope_id=? AND type='personal-agent.trigger-invalid'").get(a.id)?.n), 1);
  } finally { store.close(); }
});

test('corruption discovered at notification delivery suppresses pending work and preserves healthy delivery', () => {
  const store = new Store(':memory:');
  try {
    const p = store.createProject('P');
    const agents = ['A', 'B'].map(name => store.createPersonalAgent(p.id, { name, goal: 'Review' }));
    const triggers = agents.map((agent, i) => store.createPersonalAgentEventTrigger(p.id, agent.id, { ...input, quietHours: null }, String(i)).trigger);
    failTask(store, p.id);
    store.setPersonalAgentDaemonEnabled(true); const owner = randomUUID(); assert.equal(store.tryAcquirePersonalAgentDaemon(owner, process.pid), true);
    const now = new Date().toISOString(); assert.equal(store.processPersonalAgentEventTriggers(owner, now), 2);
    store.db.prepare('UPDATE personal_agent_event_triggers SET quiet_hours_start=?,quiet_hours_end=?,time_zone=? WHERE id=?')
      .run('22:00', '22:00', 'UTC', triggers[0]!.id);
    assert.equal(store.deliverDuePersonalAgentTriggerNotifications(owner, now), 1);
    assert.equal(store.deliverDuePersonalAgentTriggerNotifications(owner, now), 0);
    const rows = store.db.prepare('SELECT trigger_id,notification_state FROM personal_agent_trigger_fires').all();
    assert.equal(rows.find(row => row.trigger_id === triggers[0]!.id)?.notification_state, 'suppressed');
    assert.equal(rows.find(row => row.trigger_id === triggers[1]!.id)?.notification_state, 'delivered');
    const taskId = store.db.prepare('SELECT task_id FROM personal_agent_trigger_fires WHERE trigger_id=?').get(triggers[0]!.id)?.task_id;
    assert.equal(store.getTask(p.id, String(taskId))?.state, 'cancelled');
  } finally { store.close(); }
});
