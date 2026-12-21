import assert from 'node:assert/strict';
import { test } from 'node:test';
import { personalAgentPresence } from '../src/ui/personal-agent-presence.js';
import type { PersonalAgentDaemonStatus, PersonalAgentTaskActivity } from '../src/api.js';

const activity: PersonalAgentTaskActivity[] = [
  { taskId: 'task-a', agentName: 'Research partner', state: 'running', updatedAt: '' },
  { taskId: 'task-b', agentName: 'Review partner', state: 'queued', updatedAt: '' }
];
const daemon: PersonalAgentDaemonStatus = { enabled: true, running: true, activeTaskId: 'task-a', activeProjectId: 'a',
  lastHeartbeatAt: null, errorCode: null, authorizedQueuedTasks: 0 };

test('presence names a confirmed project-scoped running agent', () => {
  assert.deepEqual(personalAgentPresence('a', 2, activity, daemon, false, false), { label: 'Research partner is working', working: true });
  assert.deepEqual(personalAgentPresence('b', 2, activity, daemon, false, false), { label: '1 task running', working: true });
});

test('presence never describes queued, unavailable or unscoped work as running', () => {
  assert.deepEqual(personalAgentPresence('a', 1, activity.slice(1), daemon, false, false), { label: '1 personal agent in this project', working: false });
  assert.equal(personalAgentPresence(null, 2, activity, daemon, false, false).working, false);
  assert.equal(personalAgentPresence('a', 2, activity, daemon, true, false).working, false);
  assert.equal(personalAgentPresence('a', 2, activity, daemon, false, true).working, false);
});
