import assert from 'node:assert/strict';
import test from 'node:test';
import { Store } from '../src/storage.js';

function fixture() {
  const store = new Store(':memory:', 'supervisor-owner');
  const project = store.createProject('Dispatch fences');
  const parent = store.createTask(project.id, 'Coordinate work');
  const assignment = store.createAgentAssignment(project.id, parent.id, {
    specialist: 'research', objective: 'Inspect evidence', acceptance: 'Report bounded evidence.'
  }, 'dispatch-child');
  const run = store.createAgentSupervisorRun(project.id, parent.id, 'dispatch-run').run;
  assert.equal(store.claimAgentSupervisorRun(project.id, parent.id, run.id), true);
  assert.equal(store.claimNextAgentSupervisorChild(project.id, parent.id, run.id)?.assignmentId, assignment.id);
  const count = (type: string) => Number((store.db.prepare('SELECT count(*) AS count FROM events WHERE scope_id=? AND type=?')
    .get(project.id, type) as { count: number }).count);
  const dispatchState = () => (store.db.prepare('SELECT dispatch_state AS state FROM agent_supervisor_run_children WHERE run_id=? AND assignment_id=?')
    .get(run.id, assignment.id) as { state: string }).state;
  return { store, project, parent, assignment, run, count, dispatchState };
}

test('failed claims cannot block unrelated, unclaimed, or foreign tasks', () => {
  const { store, project, parent, assignment, run, count, dispatchState } = fixture();
  try {
    const unrelated = store.createTask(project.id, 'Unrelated work');
    store.blockUnclaimedAgentSupervisorChild(project.id, run.id, unrelated.id);
    store.blockUnclaimedAgentSupervisorChild(project.id, 'other-run', assignment.childTaskId);
    store.blockUnclaimedAgentSupervisorChild('other-project', run.id, assignment.childTaskId);
    assert.equal(store.getTask(project.id, unrelated.id)?.state, 'queued');
    assert.equal(store.getTask(project.id, assignment.childTaskId)?.state, 'queued');
    assert.equal(dispatchState(), 'running');
    assert.equal(count('agent.supervisor-child-blocked'), 0);
    store.blockUnclaimedAgentSupervisorChild(project.id, run.id, assignment.childTaskId);
    store.blockUnclaimedAgentSupervisorChild(project.id, run.id, assignment.childTaskId);
    store.finishAgentSupervisorChild(project.id, parent.id, run.id, assignment.id);
    assert.equal(store.getTask(project.id, assignment.childTaskId)?.state, 'blocked');
    assert.equal(dispatchState(), 'finished');
    assert.equal(count('agent.supervisor-child-blocked'), 1);
    assert.equal(count('agent.supervisor-child-finished'), 0);
  } finally { store.close(); }
});

test('expired or replaced supervisors cannot block or finish a child dispatch', () => {
  const { store, project, parent, assignment, run, count, dispatchState } = fixture();
  try {
    store.db.prepare("UPDATE agent_supervisor_runs SET lease_expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(run.id);
    store.blockUnclaimedAgentSupervisorChild(project.id, run.id, assignment.childTaskId);
    assert.equal(store.getTask(project.id, assignment.childTaskId)?.state, 'queued');
    assert.equal(dispatchState(), 'running');
    store.db.prepare("UPDATE agent_supervisor_runs SET lease_expires_at='2999-01-01T00:00:00.000Z',owner_id='replacement' WHERE id=?").run(run.id);
    store.blockUnclaimedAgentSupervisorChild(project.id, run.id, assignment.childTaskId);
    const lease = store.getTask(project.id, assignment.childTaskId)!;
    store.transitionTask(project.id, lease.id, lease.revision, 'cancelled');
    store.finishAgentSupervisorChild(project.id, parent.id, run.id, assignment.id);
    assert.equal(dispatchState(), 'running');
    assert.equal(count('agent.supervisor-child-blocked'), 0);
    assert.equal(count('agent.supervisor-child-finished'), 0);
    assert.equal(store.recoverExpiredAgentSupervisorRuns(), 0, 'a live replacement lease is not recovered');
  } finally { store.close(); }
});

test('finishing a dispatch is idempotent and cannot finish a still queued task', () => {
  const { store, project, parent, assignment, run, count, dispatchState } = fixture();
  try {
    store.finishAgentSupervisorChild(project.id, parent.id, run.id, assignment.id);
    assert.equal(dispatchState(), 'running');
    assert.equal(count('agent.supervisor-child-finished'), 0);
    const task = store.getTask(project.id, assignment.childTaskId)!;
    store.transitionTask(project.id, task.id, task.revision, 'cancelled');
    store.finishAgentSupervisorChild(project.id, 'other-parent', run.id, assignment.id);
    assert.equal(dispatchState(), 'running');
    store.finishAgentSupervisorChild(project.id, parent.id, run.id, assignment.id);
    store.finishAgentSupervisorChild(project.id, parent.id, run.id, assignment.id);
    assert.equal(dispatchState(), 'cancelled');
    assert.equal(count('agent.supervisor-child-finished'), 1);
  } finally { store.close(); }
});
