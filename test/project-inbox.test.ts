import { randomBytes as fixtureRandomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';
import { Store } from '../src/storage.js';

const token = fixtureRandomBytes(32).toString('hex');
const headers = { authorization: `Bearer ${token}` };

function makeVerifyingTask(store: Store, projectId: string, objective: string) {
  const task = store.createTask(projectId, objective);
  const running = store.transitionTask(projectId, task.id, task.revision, 'running');
  return store.transitionTask(projectId, running.id, running.revision, 'verifying');
}

function makeRunningTask(store: Store, projectId: string, objective: string) {
  const task = store.createTask(projectId, objective);
  return store.transitionTask(projectId, task.id, task.revision, 'running');
}

test('project inbox returns only current review items in the requested project', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, token);
  try {
    const alpha = store.createProject('Alpha');
    const beta = store.createProject('Beta');
    const alphaVerifying = makeVerifyingTask(store, alpha.id, 'Review Alpha task');
    const activeTask = store.createTask(alpha.id, 'An in-progress tool action');
    store.claimNextTaskLease(alpha.id);
    const activeEffect = store.claimToolEffect(alpha.id, activeTask.id, 'workspace.write', 'a'.repeat(64), 'active-effect');
    const pendingTask = store.createTask(alpha.id, 'Do not classify a queued task as review');

    const uncertainTask = store.createTask(alpha.id, 'Review uncertain tool actions');
    const uncertainEffect = store.claimToolEffect(alpha.id, uncertainTask.id, 'browser.click', 'b'.repeat(64), 'uncertain-effect');
    const resolvedTask = store.createTask(alpha.id, 'Resolved tool actions');
    const observedEffect = store.claimToolEffect(alpha.id, resolvedTask.id, 'browser.click', 'c'.repeat(64), 'observed-effect');
    const notObservedEffect = store.claimToolEffect(alpha.id, resolvedTask.id, 'terminal.exec', 'd'.repeat(64), 'not-observed-effect');
    for (const effect of [uncertainEffect, observedEffect, notObservedEffect]) {
      assert.ok(store.claimToolEffectOutboxDispatch(effect.id, 'interrupted-worker'));
    }
    assert.equal(store.reconcilePendingEffects(), 3);
    store.reviewUncertainTaskEffect(alpha.id, uncertainTask.id, uncertainEffect.id, 'inconclusive');
    store.reviewUncertainTaskEffect(alpha.id, resolvedTask.id, observedEffect.id, 'observed');
    store.reviewUncertainTaskEffect(alpha.id, resolvedTask.id, notObservedEffect.id, 'not-observed');

    const patchTask = makeRunningTask(store, alpha.id, 'Review an exact patch');
    const pendingPatch = store.createPatchProposal(alpha.id, patchTask.id, 'src/example.ts',
      'PRIVATE_OLD_PATCH_BODY', 'PRIVATE_NEW_PATCH_BODY', new Date(Date.now() + 60_000).toISOString());
    const expiredPatch = store.createPatchProposal(alpha.id, patchTask.id, 'src/expired.ts', 'old', 'new',
      new Date(Date.now() - 60_000).toISOString());
    const approvedPatch = store.createPatchProposal(alpha.id, patchTask.id, 'src/approved.ts', 'old', 'new',
      new Date(Date.now() + 60_000).toISOString());
    store.setPatchProposalState(alpha.id, approvedPatch.id, 'pending', 'approved');

    const grantTask = makeVerifyingTask(store, alpha.id, 'An approval was already granted');
    const grantedApprovalId = store.grantApproval(alpha.id, grantTask.id, 'workspace.write',
      new Date(Date.now() + 60_000).toISOString(), 'src/granted.ts', 'e'.repeat(64), 'f'.repeat(64));
    const betaVerifying = makeVerifyingTask(store, beta.id, 'Other project task');
    const betaPatchTask = makeRunningTask(store, beta.id, 'Other project patch');
    const betaPatch = store.createPatchProposal(beta.id, betaPatchTask.id, 'private/beta.ts', 'old', 'new',
      new Date(Date.now() + 60_000).toISOString());
    const apiPath = `/v1/projects/${alpha.id}/inbox`;

    assert.equal((await app.request(apiPath)).status, 401);
    const response = await app.request(apiPath, { headers });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const inbox = await response.json() as { items: Array<Record<string, unknown>>; truncated: boolean };
    assert.equal(inbox.truncated, false);
    assert.deepEqual(new Set(inbox.items.map(item => item.kind)), new Set(['task-review', 'tool-effect-review', 'patch-review']));
    assert.ok(inbox.items.some(item => item.kind === 'task-review' && item.taskId === alphaVerifying.id));
    assert.ok(inbox.items.some(item => item.kind === 'tool-effect-review' && item.effectId === uncertainEffect.id && item.disposition === 'inconclusive'));
    assert.ok(inbox.items.some(item => item.kind === 'tool-effect-review' && item.effectId === uncertainEffect.id &&
      item.deliveryState === 'uncertain' && item.deliveryAttempts === 1));
    assert.ok(inbox.items.some(item => item.kind === 'patch-review' && item.proposalId === pendingPatch.id));
    assert.equal(inbox.items.some(item => item.taskId === betaVerifying.id || item.proposalId === betaPatch.id), false,
      'review items from another project must not cross the project boundary');
    assert.equal(inbox.items.some(item => item.taskId === pendingTask.id || item.effectId === activeEffect.id), false,
      'queued work and an actively pending effect are not user-review work');
    assert.equal(inbox.items.some(item => item.effectId === observedEffect.id || item.effectId === notObservedEffect.id), false,
      'resolved effect findings are not pending review');
    assert.ok(inbox.items.some(item => item.proposalId === expiredPatch.id && item.state === 'pending'), 'expired proposals remain rejectable');
    assert.ok(inbox.items.some(item => item.proposalId === approvedPatch.id && item.state === 'approved'), 'approved proposals remain actionable');
    assert.equal(inbox.items.some(item => item.kind === 'approval' || item.approvalId === grantedApprovalId), false,
      'a persisted approval grant is an already completed user decision, not a pending request');
    const serialized = JSON.stringify(inbox);
    assert.equal(serialized.includes('PRIVATE_OLD_PATCH_BODY'), false);
    assert.equal(serialized.includes('PRIVATE_NEW_PATCH_BODY'), false);

    const contract = generateGatewayOpenApi();
    const responseSchema = contract.paths['/v1/projects/{projectId}/inbox']!.get.responses[200]!.content['application/json'].schema;
    assert.equal(Value.Check(responseSchema, inbox), true);
    assert.equal((await app.request('/v1/projects/missing/inbox', { headers })).status, 404);
  } finally {
    app.dispose();
    store.close();
  }
});

test('project inbox represents an empty project with no synthetic pending items', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, token);
  try {
    const project = store.createProject('Empty inbox');
    const response = await app.request(`/v1/projects/${project.id}/inbox`, { headers });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { items: [], truncated: false });
  } finally {
    app.dispose();
    store.close();
  }
});

test('project inbox lists verified task reports and only delivered personal-agent notices in the matching project', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, token);
  let daemonId: string | undefined;
  try {
    const alpha = store.createProject('Alpha reports');
    const beta = store.createProject('Beta reports');
    const complete = (projectId: string, title: string) => {
      const task = store.createTask(projectId, title);
      const running = store.transitionTask(projectId, task.id, task.revision, 'running');
      const verifying = store.transitionTask(projectId, running.id, running.revision, 'verifying');
      return store.completeTaskAfterVerification(projectId, verifying.id, verifying.revision, 'verified: independent review accepted the task report.', 'specialist-review');
    };
    const alphaReport = complete(alpha.id, 'Alpha completed research');
    const betaReport = complete(beta.id, 'Beta completed work');

    const agent = store.createPersonalAgent(alpha.id, { name: 'Failure watcher', goal: 'Follow up on failed project work' });
    const trigger = store.createPersonalAgentEventTrigger(alpha.id, agent.id, {
      eventType: 'task.failed', objective: 'Review this failed task', backgroundAllowed: false,
      notificationsEnabled: true, quietHours: null
    }, 'inbox-trigger').trigger;
    const sourceTask = store.createTask(alpha.id, 'Alpha build failed');
    const runningSource = store.transitionTask(alpha.id, sourceTask.id, sourceTask.revision, 'running');
    store.transitionTask(alpha.id, runningSource.id, runningSource.revision, 'failed');

    store.setPersonalAgentDaemonEnabled(true);
    daemonId = randomUUID();
    assert.equal(store.tryAcquirePersonalAgentDaemon(daemonId, process.pid), true);
    assert.equal(store.processPersonalAgentEventTriggers(daemonId), 1);
    const fire = store.db.prepare(`SELECT notification_state AS state,notification_due_at AS dueAt,task_id AS taskId
      FROM personal_agent_trigger_fires WHERE project_id=? AND trigger_id=?`).get(alpha.id, trigger.id) as {
        state: string; dueAt: string | null; taskId: string;
      };
    assert.equal(fire.state, 'pending');
    assert.ok(fire.dueAt);
    const beforeDelivery = store.listProjectInbox(alpha.id)!;
    assert.ok(beforeDelivery.items.some(item => item.kind === 'verified-report' && item.taskId === alphaReport.id));
    assert.equal(beforeDelivery.items.some(item => item.kind === 'personal-agent-notification'), false,
      'pending scheduler notices are not represented as delivered notifications');

    const leaseExpiry = new Date(Date.parse(fire.dueAt!) + 60_000).toISOString();
    store.db.prepare('UPDATE personal_agent_daemon_runtime SET lease_expires_at=? WHERE id=1').run(leaseExpiry);
    assert.equal(store.deliverDuePersonalAgentTriggerNotifications(daemonId, fire.dueAt!), 1);

    const alphaResponse = await app.request(`/v1/projects/${alpha.id}/inbox`, { headers });
    assert.equal(alphaResponse.status, 200);
    const alphaInbox = await alphaResponse.json() as { items: Array<Record<string, unknown>>; truncated: boolean };
    assert.equal(alphaInbox.truncated, false);
    assert.ok(alphaInbox.items.some(item => item.kind === 'verified-report' && item.taskId === alphaReport.id &&
      item.state === 'completed' && item.evidence === alphaReport.evidence));
    assert.ok(alphaInbox.items.some(item => item.kind === 'personal-agent-notification' && item.triggerId === trigger.id &&
      item.agentId === agent.id && item.agentName === agent.name && item.eventType === 'task.failed' &&
      item.sourceTaskId === sourceTask.id && item.taskId === fire.taskId && item.title === sourceTask.objective));
    assert.equal(alphaInbox.items.some(item => item.taskId === betaReport.id), false, 'reports from another project never cross the boundary');
    assert.equal((await app.request(`/v1/projects/${alpha.id}/inbox`)).status, 401);

    const betaResponse = await app.request(`/v1/projects/${beta.id}/inbox`, { headers });
    const betaInbox = await betaResponse.json() as { items: Array<Record<string, unknown>> };
    assert.ok(betaInbox.items.some(item => item.kind === 'verified-report' && item.taskId === betaReport.id));
    assert.equal(betaInbox.items.some(item => item.taskId === alphaReport.id || item.kind === 'personal-agent-notification'), false);

    const responseSchema = generateGatewayOpenApi().paths['/v1/projects/{projectId}/inbox']!.get.responses[200]!.content['application/json'].schema;
    assert.equal(Value.Check(responseSchema, alphaInbox), true);
  } finally {
    if (daemonId) store.releasePersonalAgentDaemon(daemonId);
    app.dispose();
    store.close();
  }
});

test('project inbox applies one 100-item cap across current reviews and completed reports', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Bounded inbox');
    for (let index = 0; index < 101; index++) {
      const task = store.createTask(project.id, `Verified report ${index}`);
      const running = store.transitionTask(project.id, task.id, task.revision, 'running');
      const verifying = store.transitionTask(project.id, running.id, running.revision, 'verifying');
      store.completeTaskAfterVerification(project.id, verifying.id, verifying.revision, `verified: report ${index} reviewed independently.`, 'specialist-review');
    }
    const inbox = store.listProjectInbox(project.id)!;
    assert.equal(inbox.items.length, 100);
    assert.equal(inbox.truncated, true);
    assert.ok(inbox.items.every(item => item.kind === 'verified-report'));
  } finally { store.close(); }
});

test('recent project events return the newest bounded entries in chronological order', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, token);
  try {
    const alpha = store.createProject('Events Alpha');
    const beta = store.createProject('Events Beta');
    const first = store.createTask(alpha.id, 'First event task');
    store.createTask(alpha.id, 'Second event task');
    store.createTask(beta.id, 'Other project event');
    store.transitionTask(alpha.id, first.id, first.revision, 'running');

    const path = `/v1/projects/${alpha.id}/events/recent?limit=2`;
    assert.equal((await app.request(path)).status, 401);
    const response = await app.request(path, { headers });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json() as { events: Array<{ sequence: number; scopeId: string }> };
    const allAlphaEvents = store.events(alpha.id);
    assert.deepEqual(body.events.map(event => event.sequence), allAlphaEvents.slice(-2).map(event => event.sequence));
    assert.ok(body.events[0]!.sequence < body.events[1]!.sequence, 'events are in chronological order');
    assert.ok(body.events.every(event => event.scopeId === alpha.id));
    assert.equal((await app.request(`/v1/projects/${alpha.id}/events/recent`, { headers })).status, 200,
      'the default limit is valid');
    for (const limit of ['0', '101', '-1', '01', '1.5', 'not-a-number']) {
      const invalid = await app.request(`/v1/projects/${alpha.id}/events/recent?limit=${limit}`, { headers });
      assert.equal(invalid.status, 400, `invalid limit ${limit}`);
      assert.deepEqual(await invalid.json(), { error: 'INVALID_LIMIT' });
    }
    assert.equal((await app.request(`/v1/projects/${alpha.id}/events/recent?limit=1&limit=2`, { headers })).status, 400);
    assert.equal((await app.request('/v1/projects/missing/events/recent', { headers })).status, 404);

    const recentSchema = generateGatewayOpenApi().paths['/v1/projects/{projectId}/events/recent']!.get.responses[200]!.content['application/json'].schema;
    assert.equal(Value.Check(recentSchema, body), true);
    const storageRecent = store.recentEvents(alpha.id, 2);
    assert.deepEqual(storageRecent?.map(event => event.sequence), body.events.map(event => event.sequence));
    assert.deepEqual(store.recentEvents('missing', 10), undefined);
  } finally {
    app.dispose();
    store.close();
  }
});

test('project event history pages are chronological, exclusive, authenticated, and isolated by project', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, token);
  try {
    const alpha = store.createProject('History Alpha');
    const beta = store.createProject('History Beta');
    for (let index = 0; index < 5; index++) store.createTask(alpha.id, `Alpha history task ${index}`);
    store.createTask(beta.id, 'Beta must not appear in Alpha history');
    const expected = store.events(alpha.id);
    const path = `/v1/projects/${alpha.id}/events/history`;

    assert.equal((await app.request(`${path}?limit=2`)).status, 401, 'history requires the gateway bearer token');
    const firstResponse = await app.request(`${path}?limit=2`, { headers });
    assert.equal(firstResponse.status, 200);
    assert.equal(firstResponse.headers.get('cache-control'), 'no-store');
    const first = await firstResponse.json() as { events: Array<{ sequence: number; scopeId: string }>; hasMore: boolean; nextCursor: number | null };
    assert.equal(Value.Check(generateGatewayOpenApi().paths['/v1/projects/{projectId}/events/history']!.get.responses[200]!.content['application/json'].schema, first), true);
    assert.deepEqual(first.events.map(event => event.sequence), expected.slice(-2).map(event => event.sequence));
    assert.ok(first.events[0]!.sequence < first.events[1]!.sequence);
    assert.ok(first.events.every(event => event.scopeId === alpha.id));
    assert.equal(first.hasMore, true);
    assert.equal(first.nextCursor, first.events[0]!.sequence);

    const secondResponse = await app.request(`${path}?limit=2&beforeSequence=${first.nextCursor}`, { headers });
    assert.equal(secondResponse.status, 200);
    const second = await secondResponse.json() as typeof first;
    assert.deepEqual(second.events.map(event => event.sequence), expected.slice(-4, -2).map(event => event.sequence));
    assert.ok(second.events.every(event => event.sequence < first.nextCursor!), 'the cursor is exclusive');
    assert.equal(second.hasMore, expected.length > 4);
    assert.equal(second.nextCursor, second.hasMore ? second.events[0]!.sequence : null);

    const allPages = [...second.events, ...first.events].sort((left, right) => left.sequence - right.sequence);
    let cursor = second.nextCursor;
    while (cursor !== null) {
      const response = await app.request(`${path}?limit=2&beforeSequence=${cursor}`, { headers });
      assert.equal(response.status, 200);
      const page = await response.json() as typeof first;
      allPages.push(...page.events);
      assert.ok(page.events.every(event => event.sequence < cursor!), 'every subsequent page is strictly older');
      cursor = page.nextCursor;
    }
    assert.deepEqual([...new Map(allPages.map(event => [event.sequence, event])).keys()].sort((a, b) => a - b),
      expected.map(event => event.sequence), 'walking pages returns each project event exactly once');
    assert.ok(allPages.every(event => event.scopeId === alpha.id));
    assert.deepEqual(store.eventHistory(alpha.id, 2)?.events.map(event => event.sequence), first.events.map(event => event.sequence));
    assert.equal(store.eventHistory('missing'), undefined);
    assert.throws(() => store.eventHistory(alpha.id, 2, 0), /INVALID_EVENT_CURSOR/u);

    for (const query of ['limit=0', 'limit=101', 'limit=01', 'limit=1.5', 'limit=bad', 'limit=1&limit=2']) {
      const response = await app.request(`${path}?${query}`, { headers });
      assert.equal(response.status, 400, `invalid history parameters ${query}`);
      assert.deepEqual(await response.json(), { error: 'INVALID_LIMIT' });
    }
    for (const query of ['beforeSequence=0', 'beforeSequence=-1', 'beforeSequence=01', 'beforeSequence=bad',
      'beforeSequence=9007199254740992', 'beforeSequence=1&beforeSequence=2']) {
      const response = await app.request(`${path}?${query}`, { headers });
      assert.equal(response.status, 400, `invalid cursor ${query}`);
      assert.deepEqual(await response.json(), { error: 'INVALID_CURSOR' });
    }
    assert.equal((await app.request('/v1/projects/missing/events/history', { headers })).status, 404);
  } finally {
    app.dispose();
    store.close();
  }
});
