import assert from 'node:assert/strict';
import test from 'node:test';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';

const token = 'agent-activity-integration-token-at-least-32';

test('specialist activity exposes project-scoped task milestones and safe latest-event summaries', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Agent activity');
    const otherProject = store.createProject('Other project');
    const parent = store.createTask(project.id, 'Review the current architecture');
    const assignment = store.createAgentAssignment(project.id, parent.id, {
      specialist: 'coding', objective: 'Inspect the build and report a safe fix',
      acceptance: 'Report a reproduced issue and a verification command'
    }, 'agent-activity-coding-1');
    const unrelatedParent = store.createTask(otherProject.id, 'Private parent task');
    store.createAgentAssignment(otherProject.id, unrelatedParent.id, {
      specialist: 'security', objective: 'Private assignment objective', acceptance: 'Private acceptance text'
    }, 'agent-activity-private-1');

    let activity = store.listProjectAgentRunActivity(project.id);
    assert.equal(activity?.items.length, 1);
    assert.equal(activity?.items[0]?.specialist, 'coding');
    assert.equal(activity?.items[0]?.state, 'queued');
    assert.deepEqual(activity?.items[0]?.progress, { completed: 0, total: 1 });
    assert.equal(activity?.items[0]?.currentStep, assignment.objective);
    assert.equal(activity?.items[0]?.latestEventType, 'agent.assignment-created');

    const running = store.transitionTask(project.id, assignment.childTaskId, assignment.childTask.revision, 'running');
    const plan = store.getTaskPlanReadiness(project.id, assignment.childTaskId)!;
    const claimId = store.claimTaskPlanStep(project.id, assignment.childTaskId, plan.revision, plan.steps[0]!.id);
    activity = store.listProjectAgentRunActivity(project.id);
    assert.equal(activity?.items[0]?.state, 'running');
    assert.equal(activity?.items[0]?.latestEventType, 'task.plan-step-started');
    assert.ok(activity?.items[0]?.latestEventAt);
    assert.equal(activity?.items[0]?.currentStep, assignment.objective);

    store.finishTaskPlanStep(project.id, running.id, claimId, 'completed');
    activity = store.listProjectAgentRunActivity(project.id);
    const item = activity?.items[0];
    assert.equal(item?.latestEventType, 'task.plan-step-finished');
    assert.deepEqual(item?.progress, { completed: 1, total: 1 });
    assert.equal(item?.currentStep, null);
    assert.equal(item?.parentTitle, parent.objective);
    assert.equal(item?.childTaskId, assignment.childTaskId);
    assert.equal(item?.latestEventAt, store.events(project.id, 0).at(-1)?.createdAt);

    for (const forbidden of ['payload', 'evidence', 'results', 'claims', 'acceptance', 'budget', 'workspaceClaims']) {
      assert.equal(Object.hasOwn(item!, forbidden), false, `Activity projection excludes ${forbidden}.`);
    }
    assert.equal(JSON.stringify(activity).includes('Private assignment objective'), false,
      'An assignment from another project is never included.');
    assert.deepEqual(store.listProjectAgentRunActivity('missing-project'), undefined);

    const secondParent = store.createTask(project.id, 'A second parent task');
    store.createAgentAssignment(project.id, secondParent.id, {
      specialist: 'research', objective: 'Find a source', acceptance: 'Save the source and a short summary'
    }, 'agent-activity-research-1');
    const bounded = store.listProjectAgentRunActivity(project.id, 1);
    assert.equal(bounded?.items.length, 1);
    assert.equal(bounded?.truncated, true);
  } finally { store.close(); }
});

test('agent activity route is authenticated, project-scoped, and validates its response contract', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Route scope');
    const parent = store.createTask(project.id, 'Parent task');
    const assignment = store.createAgentAssignment(project.id, parent.id, {
      specialist: 'testing', objective: 'Check one behavior', acceptance: 'Record a check'
    }, 'agent-activity-route-1');
    const app = createApi(store, token);
    const path = `/v1/projects/${project.id}/agent-activity`;
    assert.equal((await app.request(path)).status, 401);
    const response = await app.request(path, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json() as { items: Array<{ childTaskId: string; specialist: string }>; truncated: boolean };
    assert.equal(body.truncated, false);
    assert.deepEqual(body.items.map(item => [item.childTaskId, item.specialist]), [[assignment.childTaskId, 'testing']]);
    assert.equal((await app.request('/v1/projects/not-a-project/agent-activity', {
      headers: { authorization: `Bearer ${token}` }
    })).status, 404);
  } finally { store.close(); }
});
