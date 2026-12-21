import assert from 'node:assert/strict';
import test from 'node:test';
import { advanceProjectScope, matchesProjectScope, type ProjectScopeVersion } from '../src/project-scope.js';

test('project scope changes advance a visit generation and invalidate callbacks from an earlier visit', () => {
  const firstVisit: ProjectScopeVersion = { projectId: 'project-a', generation: 4 };
  const projectB = advanceProjectScope(firstVisit, 'project-b');
  assert.deepEqual(projectB, { projectId: 'project-b', generation: 5 });
  assert.equal(matchesProjectScope(projectB, 'project-a', firstVisit.generation), false);

  const secondVisitToA = advanceProjectScope(projectB, 'project-a');
  assert.deepEqual(secondVisitToA, { projectId: 'project-a', generation: 6 });
  assert.equal(matchesProjectScope(secondVisitToA, 'project-a', firstVisit.generation), false,
    'an A→B→A return cannot revive callbacks captured during the first visit');
  assert.equal(matchesProjectScope(secondVisitToA, 'project-a', secondVisitToA.generation), true);
});

test('selecting the same project does not invalidate current work', () => {
  const current: ProjectScopeVersion = { projectId: 'project-a', generation: 3 };
  assert.equal(advanceProjectScope(current, 'project-a'), current);
  assert.equal(matchesProjectScope(advanceProjectScope(current, 'project-a'), 'project-a', 3), true);
});

test('disconnect and reconnect to the same project create a fresh scope generation', () => {
  const current: ProjectScopeVersion = { projectId: 'project-a', generation: 2 };
  const disconnected = advanceProjectScope(current, null);
  assert.deepEqual(disconnected, { projectId: null, generation: 3 });
  const reconnected = advanceProjectScope(disconnected, 'project-a');
  assert.deepEqual(reconnected, { projectId: 'project-a', generation: 4 });
  assert.equal(matchesProjectScope(reconnected, 'project-a', current.generation), false);
});
