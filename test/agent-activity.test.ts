import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';

const token = randomUUID();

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

test('specialist history pages use immutable project-bound anchors even when tasks change', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Paged specialists'), other = store.createProject('Other');
    const parent = store.createTask(project.id, 'Parent');
    const assignments = Array.from({ length: 7 }, (_, index) => store.createAgentAssignment(project.id, parent.id, {
      specialist: 'testing', objective: `Assignment ${index}`, acceptance: 'Report results'
    }, `page-${index}`));
    const first = store.listProjectAgentRunActivity(project.id, 2)!;
    assert.equal(first.truncated, true);
    assert.ok(first.nextCursor);
    const firstIds = first.items.map(item => item.assignmentId);
    const changed = assignments.find(item => !firstIds.includes(item.id))!;
    store.transitionTask(project.id, changed.childTaskId, changed.childTask.revision, 'running');
    const added = store.createAgentAssignment(project.id, parent.id, {
      specialist: 'testing', objective: 'New assignment', acceptance: 'Report results'
    }, 'new-after-first-page');
    // Give the new fixture a distinct later timestamp even on coarse clocks.
    store.db.prepare('UPDATE agent_assignments SET created_at=? WHERE project_id=? AND id=?')
      .run('2099-01-01T00:00:00.000Z', project.id, added.id);
    const ids = [...firstIds];
    let cursor: string | null = first.nextCursor;
    while (cursor) {
      const page = store.listProjectAgentRunActivity(project.id, 2, cursor)!;
      ids.push(...page.items.map(item => item.assignmentId));
      assert.equal(page.truncated, page.nextCursor !== null);
      cursor = page.nextCursor;
    }
    assert.equal(new Set(ids).size, 7);
    assert.deepEqual(new Set(ids), new Set(assignments.map(item => item.id)));
    assert.equal(ids.includes(added.id), false);
    assert.throws(() => store.listProjectAgentRunActivity(other.id, 2, first.nextCursor!), /INVALID_AGENT_ACTIVITY_CURSOR/u);
    assert.throws(() => store.listProjectAgentRunActivity(project.id, 2, 'not-a-cursor'), /INVALID_AGENT_ACTIVITY_CURSOR/u);
    const app = createApi(store, token), base = `/v1/projects/${project.id}/agent-activity`;
    const headers = { authorization: `Bearer ${token}` };
    const response = await app.request(`${base}?limit=2&cursor=${first.nextCursor}`, { headers });
    assert.equal(response.status, 200);
    assert.equal((await response.json() as { items: unknown[] }).items.length, 2);
    for (const query of ['?cursor=', '?cursor=bad', '?limit=101', '?limit=0', '?limit=2&limit=3', '?unknown=1']) {
      assert.equal((await app.request(base + query, { headers })).status, 400, query);
    }
    assert.equal((await app.request(`/v1/projects/${other.id}/agent-activity?cursor=${first.nextCursor}`, { headers })).status, 400);
  } finally { store.close(); }
});
