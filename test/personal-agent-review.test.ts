import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';
import { Store } from '../src/storage.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

const token = 'personal-agent-human-review-test-token-0123456789';
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

function createReviewableAgentTask(store: Store, projectId: string, objective: string, report = 'The agent recorded a report for review.') {
  const agent = store.createPersonalAgent(projectId, { name: 'Research assistant', goal: 'Prepare useful, reviewable project reports.' });
  const task = store.createPersonalAgentTask(projectId, agent.id, objective);
  const running = store.transitionTask(projectId, task.id, task.revision, 'running');
  const verifying = store.transitionTask(projectId, task.id, running.revision, 'verifying', report);
  return verifying;
}

test('unbound personal-agent reports require an explicit human decision and persist a verified report', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, token, undefined, undefined, new Harness(store, new ModelRegistry([])));
  try {
    const project = store.createProject('Human review project');
    const task = createReviewableAgentTask(store, project.id, 'Summarize the saved project findings');
    assert.equal(task.reviewMode, 'personal-agent-report');
    const inboxPath = `/v1/projects/${project.id}/inbox`;
    const pendingResponse = await app.request(inboxPath, { headers });
    assert.equal(pendingResponse.status, 200);
    const pendingBody = await pendingResponse.json() as { items: Array<Record<string, unknown>> };
    assert.ok(pendingBody.items.some(item => item.kind === 'task-review' && item.taskId === task.id &&
      item.reviewMode === 'personal-agent-report'));
    const inboxSchema = generateGatewayOpenApi().paths['/v1/projects/{projectId}/inbox']!.get.responses[200]!
      .content['application/json'].schema;
    assert.equal(Value.Check(inboxSchema, pendingBody), true);

    const path = `/v1/projects/${project.id}/tasks/${task.id}/verify`;
    const missingDecision = await app.request(path, { method: 'POST', headers, body: JSON.stringify({
      evidence: 'I read the agent report and checked its result against the project notes.'
    }) });
    assert.equal(missingDecision.status, 400, 'free-form evidence alone cannot approve the report');

    const evidence = 'I compared the report with the saved project notes and confirmed the summary.';
    const report = task.evidence!;
    const accepted = await app.request(path, { method: 'POST', headers, body: JSON.stringify({
      evidence, manualReviewDecision: 'accept', claims: []
    }) });
    assert.equal(accepted.status, 200);
    const reviewedTask = await accepted.json() as { id: string; state: string; evidence: string; reviewMode?: string };
    assert.equal(reviewedTask.id, task.id);
    assert.equal(reviewedTask.state, 'completed');
    assert.match(reviewedTask.evidence, /^verified: human-reviewed personal-agent report/);
    assert.ok(reviewedTask.evidence.includes(`Agent report:\n${report}`), 'Approval preserves the exact agent report.');
    assert.ok(reviewedTask.evidence.includes(`Reviewer note:\n${evidence}`), 'Approval preserves the reviewer note with the report.');

    const completedResponse = await app.request(inboxPath, { headers });
    const completed = await completedResponse.json() as { items: Array<Record<string, unknown>> };
    assert.equal(completed.items.some(item => item.kind === 'task-review' && item.taskId === task.id), false);
    assert.ok(completed.items.some(item => item.kind === 'verified-report' && item.taskId === task.id &&
      item.state === 'completed' && String(item.evidence).startsWith('verified:') &&
      String(item.evidence).includes(`Agent report:\n${report}`) && String(item.evidence).includes(`Reviewer note:\n${evidence}`)));
    const reviewEvent = store.events(project.id).find(event => event.type === 'task.human-reviewed' &&
      (event.payload as { taskId?: string }).taskId === task.id);
    assert.ok(reviewEvent);
    assert.deepEqual(reviewEvent.payload, {
      taskId: task.id, reviewMode: 'personal-agent-report', decision: 'accept',
      evidenceSha256: createHash('sha256').update(evidence).digest('hex'), evidenceCharacters: evidence.length
    });
  } finally {
    app.dispose();
    store.close();
  }
});

test('declining a report leaves the outcome blocked and unverified', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, token, undefined, undefined, new Harness(store, new ModelRegistry([])));
  try {
    const project = store.createProject('Review rejection');
    const report = 'The agent found an incomplete summary that needs stronger supporting evidence.';
    const task = createReviewableAgentTask(store, project.id, 'Review a report that needs more evidence', report);
    const response = await app.request(`/v1/projects/${project.id}/tasks/${task.id}/verify`, {
      method: 'POST', headers, body: JSON.stringify({
        evidence: 'The summary is missing a source for its main conclusion; please add one.', manualReviewDecision: 'reject'
      })
    });
    assert.equal(response.status, 200);
    const rejected = await response.json() as { state: string; evidence: string };
    assert.equal(rejected.state, 'blocked');
    assert.match(rejected.evidence, /^Independent human review requested/);
    assert.ok(rejected.evidence.includes(`Agent report:\n${report}`), 'Decline keeps the original report available.');
    assert.ok(rejected.evidence.includes('Reviewer note:\nThe summary is missing a source'), 'Decline keeps the review note.');
    assert.equal(rejected.evidence.startsWith('verified:'), false);
    const inbox = await (await app.request(`/v1/projects/${project.id}/inbox`, { headers })).json() as { items: Array<Record<string, unknown>> };
    assert.equal(inbox.items.some(item => item.kind === 'verified-report' && item.taskId === task.id), false);
  } finally {
    app.dispose();
    store.close();
  }
});

test('an unbound personal-agent task with no recorded report cannot be approved', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, token, undefined, undefined, new Harness(store, new ModelRegistry([])));
  try {
    const project = store.createProject('Missing report');
    const task = createReviewableAgentTask(store, project.id, 'Do not approve an empty result', '');
    const response = await app.request(`/v1/projects/${project.id}/tasks/${task.id}/verify`, {
      method: 'POST', headers, body: JSON.stringify({
        evidence: 'I inspected the available result and need the agent report before deciding.', manualReviewDecision: 'accept'
      })
    });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: 'PERSONAL_AGENT_REPORT_MISSING' });
    assert.equal(store.getTask(project.id, task.id)?.state, 'verifying');
  } finally {
    app.dispose();
    store.close();
  }
});

test('manual report review cannot bypass workspace, ordinary-task, or specialist verification', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-personal-review-bound-workspace-'));
  const store = new Store(':memory:');
  const app = createApi(store, token, undefined, undefined, new Harness(store, new ModelRegistry([])));
  try {
    const project = store.createProject('Review policy');
    const ordinary = store.createTask(project.id, 'Verify an ordinary task');
    const ordinaryRunning = store.transitionTask(project.id, ordinary.id, ordinary.revision, 'running');
    const ordinaryReview = store.transitionTask(project.id, ordinary.id, ordinaryRunning.revision, 'verifying');

    const agent = store.createPersonalAgent(project.id, { name: 'Bound researcher', goal: 'Prepare reports grounded in the workspace.' });
    const bound = store.createPersonalAgentTask(project.id, agent.id, 'Review a workspace-bound report');
    const boundRunning = store.transitionTask(project.id, bound.id, bound.revision, 'running');
    const identity = await captureWorkspaceDirectoryIdentity(root);
    store.setTaskWorkspaceIdentity(project.id, bound.id, identity);
    const boundReview = store.transitionTask(project.id, bound.id, boundRunning.revision, 'verifying');

    for (const task of [ordinaryReview, boundReview]) {
      const response = await app.request(`/v1/projects/${project.id}/tasks/${task.id}/verify`, {
        method: 'POST', headers, body: JSON.stringify({
          evidence: 'I carefully reviewed the result and would like to approve this report.', manualReviewDecision: 'accept', claims: []
        })
      });
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { error: 'INVALID_HUMAN_REVIEW' });
      assert.equal(store.getTask(project.id, task.id)?.state, 'verifying');
    }

    const assignmentParent = store.createTask(project.id, 'Review a specialist assignment');
    const assignment = store.createAgentAssignment(project.id, assignmentParent.id, {
      specialist: 'review', objective: 'Review the assigned report', acceptance: 'Present a specialist report for review'
    }, 'manual-review-fence');
    const child = store.getTask(project.id, assignment.childTaskId)!;
    store.transitionTask(project.id, child.id, child.revision, 'running');
    const runningChild = store.getTask(project.id, child.id)!;
    store.recordAgentAssignmentResult(project.id, child.id, 'manual-review-report', {
      evidence: 'Specialist report available for scoped review.', claims: []
    });
    const verifyingChild = store.transitionTask(project.id, child.id, runningChild.revision, 'verifying');
    assert.equal(verifyingChild.reviewMode, 'specialist-assignment');
    const forbidden = await app.request(`/v1/projects/${project.id}/tasks/${child.id}/verify`, {
      method: 'POST', headers, body: JSON.stringify({
        evidence: 'I carefully reviewed the result and would like to approve this report.', manualReviewDecision: 'accept', claims: []
      })
    });
    assert.equal(forbidden.status, 400);
    assert.deepEqual(await forbidden.json(), { error: 'INVALID_HUMAN_REVIEW' });
  } finally {
    app.dispose();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
