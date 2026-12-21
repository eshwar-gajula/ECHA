import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Task } from '../src/api';
import { recentProjectTasks, searchProjectTasks } from '../src/ui/project-recent-tasks';

const task = (id: string, projectId: string, objective: string, state: Task['state']): Task => ({
  id, projectId, objective, state, revision: 1, evidence: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z'
});
const tasks = [task('alpha', 'one', 'Review release notes', 'queued'), task('beta', 'one', 'Build release', 'completed'),
  task('private', 'two', 'Review private work', 'queued')];

test('project task search matches all terms in names, IDs and state within the selected project', () => {
  const scoped = recentProjectTasks(tasks, 'one');
  assert.deepEqual(searchProjectTasks(scoped, ' RELEASE queued ').map(t => t.id), ['alpha']);
  assert.deepEqual(searchProjectTasks(scoped, 'beta').map(t => t.id), ['beta']);
  assert.deepEqual(searchProjectTasks(scoped, 'private'), []);
  assert.deepEqual(searchProjectTasks(scoped, '  '), scoped);
  assert.equal(tasks.length, 3);
});
