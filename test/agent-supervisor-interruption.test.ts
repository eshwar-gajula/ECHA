import assert from 'node:assert/strict';
import test from 'node:test';
import { AgentSupervisorRuns } from '../src/agent-supervisor-runs.js';
import type { Harness, RunOptions } from '../src/harness.js';
import { Store } from '../src/storage.js';

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error('Supervisor did not settle');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

test('unexpected dispatch failure aborts siblings, cancels unstarted work and durably requires review', async () => {
  const store = new Store(':memory:', 'interruption-owner');
  const project = store.createProject('Interruption');
  const parent = store.createTask(project.id, 'Coordinate');
  const assignments = Array.from({ length: 3 }, (_, i) => store.createAgentAssignment(project.id, parent.id, {
    specialist: 'research', objective: `Research ${i}`, acceptance: 'Report evidence.'
  }, `interrupted-${i}`));
  const claim = store.claimNextAgentSupervisorChild.bind(store);
  let calls = 0;
  store.claimNextAgentSupervisorChild = (...args) => {
    if (++calls === 2) throw new Error('private storage failure');
    return claim(...args);
  };
  const interrupt = store.interruptOwnedAgentSupervisorRun.bind(store);
  let interruptions = 0;
  store.interruptOwnedAgentSupervisorRun = (...args) => {
    if (++interruptions === 1) throw new Error('transient database error');
    return interrupt(...args);
  };
  const started: string[] = [];
  const harness = {
    cancel: () => false,
    async runNext(projectId: string, options: RunOptions) {
      const lease = store.claimAgentSupervisorTaskLease(projectId, options.supervisorRunId!, options.taskId!);
      assert.ok(lease);
      started.push(lease.task.id);
      await new Promise<void>(resolve => {
        if (options.signal?.aborted) resolve();
        else options.signal?.addEventListener('abort', () => resolve(), { once: true });
      });
      const task = store.getTask(projectId, lease.task.id)!;
      return store.transitionTask(projectId, task.id, task.revision, 'cancelled');
    }
  } as unknown as Harness;
  const manager = new AgentSupervisorRuns(store, harness);
  try {
    const { run } = manager.start(project.id, parent.id, 'interruption-test');
    await waitFor(() => store.getAgentSupervisorRun(project.id, parent.id, run.id)?.state === 'needs-review');
    assert.deepEqual(started, [assignments[0]!.childTaskId]);
    assert.equal(interruptions, 2, 'the durable fence is retried after a transient failure');
    assert.ok(assignments.every(item => store.getTask(project.id, item.childTaskId)?.state === 'cancelled'));
    assert.equal(store.claimAgentSupervisorRun(project.id, parent.id, run.id), false);
    const events = store.db.prepare(`SELECT payload FROM events WHERE scope_id=? AND type='agent.supervisor-run-interrupted'`)
      .all(project.id) as Array<{ payload: string }>;
    assert.equal(events.length, 1);
    assert.equal(JSON.parse(events[0]!.payload).replayed, false);
    assert.doesNotMatch(events[0]!.payload, /private|database error/);
  } finally { manager.dispose(); store.close(); }
});

test('interruption is owner scoped and remains reviewable even after all children complete', () => {
  const store = new Store(':memory:', 'owner');
  try {
    const project = store.createProject('Review fence');
    const parent = store.createTask(project.id, 'Coordinate');
    const assignment = store.createAgentAssignment(project.id, parent.id, {
      specialist: 'review', objective: 'Review evidence', acceptance: 'Report findings.'
    }, 'review-child');
    const run = store.createAgentSupervisorRun(project.id, parent.id, 'review-run').run;
    assert.equal(store.claimAgentSupervisorRun(project.id, parent.id, run.id), true);
    assert.ok(store.claimNextAgentSupervisorChild(project.id, parent.id, run.id));
    assert.ok(store.claimAgentSupervisorTaskLease(project.id, run.id, assignment.childTaskId));
    assert.equal(store.interruptOwnedAgentSupervisorRun('other-project', parent.id, run.id), false);
    assert.equal(store.interruptOwnedAgentSupervisorRun(project.id, 'other-parent', run.id), false);
    assert.equal(store.interruptOwnedAgentSupervisorRun(project.id, parent.id, run.id), true);
    assert.equal(store.interruptOwnedAgentSupervisorRun(project.id, parent.id, run.id), false);
    const task = store.getTask(project.id, assignment.childTaskId)!;
    const verifying = store.transitionTask(project.id, task.id, task.revision, 'verifying');
    store.completeTaskAfterVerification(project.id, task.id, verifying.revision, 'verified: independently reviewed.', 'specialist-review');
    assert.equal(store.finalizeAgentSupervisorRun(project.id, parent.id, run.id)?.state, 'needs-review');
    assert.equal(store.getAgentSupervisorRun(project.id, parent.id, run.id)?.children[0]?.taskState, 'completed');
  } finally { store.close(); }
});

test('cancellation closes a claimed dispatch whose task has not yet started', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Cancellation race');
    const parent = store.createTask(project.id, 'Coordinate');
    const assignment = store.createAgentAssignment(project.id, parent.id, {
      specialist: 'review', objective: 'Review evidence', acceptance: 'Report findings.'
    }, 'cancel-child');
    const run = store.createAgentSupervisorRun(project.id, parent.id, 'cancel-run').run;
    assert.equal(store.claimAgentSupervisorRun(project.id, parent.id, run.id), true);
    assert.ok(store.claimNextAgentSupervisorChild(project.id, parent.id, run.id));
    assert.equal(store.requestCancelAgentSupervisorRun(project.id, parent.id, run.id)?.state, 'cancelling');
    assert.equal(store.getTask(project.id, assignment.childTaskId)?.state, 'cancelled');
    assert.equal(store.claimAgentSupervisorTaskLease(project.id, run.id, assignment.childTaskId), undefined);
    assert.equal(store.finalizeAgentSupervisorRun(project.id, parent.id, run.id)?.state, 'cancelled');
  } finally { store.close(); }
});

test('a rejected harness with a live task is quarantined without replaying effects', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Unsettled worker');
  const parent = store.createTask(project.id, 'Coordinate');
  const assignment = store.createAgentAssignment(project.id, parent.id, {
    specialist: 'research', objective: 'Inspect evidence', acceptance: 'Report evidence.'
  }, 'unsettled-child');
  let executions = 0;
  const harness = {
    cancel: () => false,
    async runNext(projectId: string, options: RunOptions) {
      executions++;
      assert.ok(store.claimAgentSupervisorTaskLease(projectId, options.supervisorRunId!, options.taskId!));
      const effect = store.claimToolEffect(projectId, options.taskId!, 'workspace.readText', 'a'.repeat(64), 'uncertain-read');
      assert.ok(store.claimToolEffectOutboxDispatch(effect.id, 'interrupted-worker'));
      throw new Error('worker lost');
    }
  } as unknown as Harness;
  const manager = new AgentSupervisorRuns(store, harness);
  try {
    const { run } = manager.start(project.id, parent.id, 'unsettled-run');
    await waitFor(() => store.getAgentSupervisorRun(project.id, parent.id, run.id)?.state === 'needs-review');
    assert.equal(executions, 1);
    assert.equal(store.getTask(project.id, assignment.childTaskId)?.state, 'running');
    store.db.prepare("UPDATE task_run_leases SET expires_at='2000-01-01T00:00:00.000Z' WHERE task_id=?").run(assignment.childTaskId);
    store.reconcileInterruptedExecution();
    assert.equal(store.getTask(project.id, assignment.childTaskId)?.state, 'blocked');
    assert.equal(store.getToolEffect(assignment.childTaskId, 'uncertain-read')?.state, 'uncertain');
    assert.equal(store.claimAgentSupervisorRun(project.id, parent.id, run.id), false);
    assert.equal(executions, 1);
  } finally { manager.dispose(); store.close(); }
});
