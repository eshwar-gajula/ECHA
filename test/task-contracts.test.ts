import assert from 'node:assert/strict';
import test from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';

test('published task and event contracts match authenticated gateway responses', async () => {
  const store = new Store(':memory:');
  const token = 'task-contract-fixture-token-at-least-32';
  const models = new ModelRegistry([]);
  const app = createApi(store, token, models, undefined, new Harness(store, models));
  const project = store.createProject('Contract fixture');
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const root = `/v1/projects/${project.id}`;
  const specRoot = '/v1/projects/{projectId}';
  try {
    assert.equal((await app.request('/v1/openapi.json')).status, 401);
    const doc = await app.request('/v1/openapi.json', { headers });
    assert.equal(doc.status, 200);
    const contract = await doc.json() as ReturnType<typeof import('../src/task-contracts.js').generateGatewayOpenApi>;
    assert.equal(contract.openapi, '3.1.0');
    assert.deepEqual(contract.security, [{ bearerAuth: [] }]);
    const retryPath = `${specRoot}/tasks/{taskId}/assignments/{assignmentId}/retry`;
    const retrySpec = contract.paths[retryPath]!.post;
    assert.equal(retrySpec.operationId, 'retryAgentAssignment');
    assert.deepEqual(contract.paths[retryPath]!.parameters?.map(parameter => parameter.name), ['projectId', 'taskId', 'assignmentId']);
    assert.ok(retrySpec.responses[200]);
    assert.ok(retrySpec.responses[404]);
    assert.ok(retrySpec.responses[409]);
    const conflictReviewPath = `${specRoot}/tasks/{taskId}/assignments/conflicts/{claimKey}/disposition`;
    const conflictReview = contract.paths[conflictReviewPath]!.post;
    assert.equal(conflictReview.operationId, 'reviewAgentAssignmentConflict');
    assert.ok(conflictReview.parameters?.some(parameter => parameter.name === 'Idempotency-Key' && parameter.required));
    assert.ok(conflictReview.responses[200]);
    assert.ok(conflictReview.responses[409]);
    const conflictReviewSchema = conflictReview.requestBody.content['application/json'].schema;
    assert.equal(Value.Check(conflictReviewSchema, { fingerprint: 'a'.repeat(64), decision: 'select',
      selectedResultId: 'result-id', note: 'Select this report pending verification.' }), true);
    assert.equal(Value.Check(conflictReviewSchema, { fingerprint: 'bad', decision: 'select',
      selectedResultId: 'result-id', note: 'Select this report pending verification.' }), false);
    assert.equal(Value.Check(conflictReviewSchema, { fingerprint: 'a'.repeat(64), decision: 'select',
      note: 'Select this report pending verification.' }), false);
    const supervisorPath = `${specRoot}/tasks/{taskId}/supervisor-runs`;
    const supervisorStart = contract.paths[supervisorPath]!.post;
    assert.equal(supervisorStart.operationId, 'startAgentSupervisorRun');
    assert.equal(supervisorStart.responses[202]?.description, 'Supervisor run accepted for background execution');
    assert.ok(supervisorStart.parameters?.some(parameter => parameter.name === 'Idempotency-Key' && parameter.required));
    const supervisorCancel = contract.paths[`${supervisorPath}/{runId}/cancel`]!.post;
    assert.equal(supervisorCancel.operationId, 'cancelAgentSupervisorRun');
    assert.equal(supervisorCancel.responses[200]?.description, 'Durable cancellation request state');
    const supervisorChildRetry = contract.paths[`${supervisorPath}/{runId}/children/{assignmentId}/retry`]!.post;
    assert.equal(supervisorChildRetry.operationId, 'retryFailedAgentSupervisorChild');
    assert.deepEqual(supervisorChildRetry.parameters?.map(parameter => parameter.name), ['Idempotency-Key']);
    assert.ok(supervisorChildRetry.parameters?.find(parameter => parameter.name === 'Idempotency-Key')?.required);
    assert.equal(supervisorChildRetry.responses[202]?.description, 'One-child retry accepted in a fresh supervisor run');
    assert.ok(supervisorChildRetry.responses[404]);
    assert.ok(supervisorChildRetry.responses[409]);
    const taskPost = contract.paths[`${specRoot}/tasks`]!.post;
    for (const objective of ['', '  ', 'x'.repeat(10001), 12]) {
      const invalid = { objective };
      assert.equal(Value.Check(taskPost.requestBody.content['application/json'].schema, invalid), false);
      const response = await app.request(`${root}/tasks`, { method: 'POST', headers, body: JSON.stringify(invalid) });
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { error: 'INVALID_OBJECTIVE' });
    }
    const body = { objective: 'Check OpenAPI' };
    assert.equal(Value.Check(taskPost.requestBody.content['application/json'].schema, body), true);
    const created = await app.request(`${root}/tasks`, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal(created.status, 201);
    const task = await created.json() as { id: string; revision: number };
    assert.ok(Value.Check(taskPost.responses[201].content['application/json'].schema, task));
    const request = (path: string, body: string) => app.request(`${root}/tasks/${path}`, { method: 'POST', headers, body });
    assert.equal((await request('run-next', '{')).status, 400);
    assert.equal(store.getTask(project.id, task.id)?.state, 'queued');
    const runNext = contract.paths[`${specRoot}/tasks/run-next`]!.post;
    const runNextSchema = runNext.requestBody?.content['application/json'].schema;
    assert.ok(runNextSchema);
    assert.match(runNext.description ?? '', /main-frame link navigation/u);
    const reviewedLinkRun = {
      privacy: 'local-only', taskId: task.id, browserUrl: 'http://127.0.0.1:3000/',
      browserAction: { kind: 'navigate-link', anchorId: 'results-link', destinationUrl: 'http://127.0.0.1:3000/results' }
    };
    assert.equal(Value.Check(runNextSchema, reviewedLinkRun), true);
    assert.equal(Value.Check(runNextSchema, { ...reviewedLinkRun, browserAction: { ...reviewedLinkRun.browserAction, anchorId: 'bad id' } }), false);
    assert.equal(Value.Check(runNextSchema, { ...reviewedLinkRun, browserAction: { ...reviewedLinkRun.browserAction, extra: true } }), false);
    const running = store.transitionTask(project.id, task.id, task.revision, 'running');
    const verifying = store.transitionTask(project.id, task.id, running.revision, 'verifying');
    const forged = await request(`${task.id}/transition`, JSON.stringify({
      state: 'completed', revision: verifying.revision, evidence: 'verified: fabricated'
    }));
    assert.equal(forged.status, 409);
    assert.deepEqual(await forged.json(), { error: 'VERIFICATION_REQUIRED' });
    assert.equal((await request(`${task.id}/verify`, JSON.stringify({ evidence: 'Review', claims: [{}] }))).status, 400);
    assert.equal(store.getTask(project.id, task.id)?.state, 'verifying');
    const events = await app.request(`${root}/events?after=0`, { headers });
    assert.ok(Value.Check(contract.paths[`${specRoot}/events`]!.get.responses[200].content['application/json'].schema, await events.json()));
    assert.equal((await app.request(`${root}/events/stream`, { headers: { ...headers, 'Last-Event-ID': '9007199254740992' } })).status, 400);

    const assignmentParent = store.createTask(project.id, 'Retry contract parent');
    const assignment = store.createAgentAssignment(project.id, assignmentParent.id, {
      specialist: 'review', objective: 'Review one bounded result', acceptance: 'Record independent review'
    }, 'contract-retry');
    let child = store.getTask(project.id, assignment.childTaskId)!;
    child = store.transitionTask(project.id, child.id, child.revision, 'running');
    store.recordAgentAssignmentResult(project.id, child.id, 'contract-attempt-1', { evidence: 'Specialist report awaits human review.' });
    child = store.transitionTask(project.id, child.id, child.revision, 'verifying');
    store.transitionTask(project.id, child.id, child.revision, 'blocked', 'Independent verification failed: reviewer requested another attempt.');
    const retried = await app.request(`${root}/tasks/${assignmentParent.id}/assignments/${assignment.id}/retry`, { method: 'POST', headers });
    assert.equal(retried.status, 200);
    const retriedBody = await retried.json();
    assert.ok(Value.Check(retrySpec.responses[200].content['application/json'].schema, retriedBody));
    assert.equal((retriedBody as { assignment: { attemptsRemaining: number } }).assignment.attemptsRemaining, 7);
    for (let attempt = 2; attempt <= 8; attempt++) {
      child = store.getTask(project.id, assignment.childTaskId)!;
      child = store.transitionTask(project.id, child.id, child.revision, 'running');
      store.recordAgentAssignmentResult(project.id, child.id, `contract-attempt-${attempt}`, {
        evidence: `Specialist report ${attempt} awaits human review.`
      });
      child = store.transitionTask(project.id, child.id, child.revision, 'verifying');
      child = store.transitionTask(project.id, child.id, child.revision, 'blocked', 'Independent verification failed: reviewer requested another attempt.');
      const response = await app.request(`${root}/tasks/${assignmentParent.id}/assignments/${assignment.id}/retry`, { method: 'POST', headers });
      if (attempt < 8) {
        assert.equal(response.status, 200);
        const body = await response.json() as { assignment: { attemptsRemaining: number } };
        assert.equal(body.assignment.attemptsRemaining, 8 - attempt);
      } else {
        assert.equal(response.status, 409);
        assert.deepEqual(await response.json(), { error: 'AGENT_RESULT_LIMIT' });
      }
    }
    assert.equal(store.getAgentAssignment(project.id, assignmentParent.id, assignment.id)?.attemptsRemaining, 0);
  } finally {
    app.dispose();
    store.close();
  }
});

test('task API exposes project-scoped queued pause, resume and cancellation with supervisor fencing', async () => {
  const store = new Store(':memory:');
  const token = 'task-pause-contract-fixture-token-at-least-32';
  const models = new ModelRegistry([]);
  const app = createApi(store, token, models, undefined, new Harness(store, models));
  const project = store.createProject('Pause project');
  const otherProject = store.createProject('Other pause project');
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const post = (path: string, body: object, authHeaders: Record<string, string> = headers) => app.request(path, {
    method: 'POST', headers: authHeaders, body: JSON.stringify(body)
  });
  try {
    const task = store.createTask(project.id, 'Pause from the task workspace');
    const pausePath = `/v1/projects/${project.id}/tasks/${task.id}/transition`;
    assert.equal((await post(pausePath, { state: 'paused', revision: task.revision }, { 'content-type': 'application/json' })).status, 401);
    const foreignScope = await post(`/v1/projects/${otherProject.id}/tasks/${task.id}/transition`, { state: 'paused', revision: task.revision });
    assert.equal(foreignScope.status, 404, 'another project cannot pause the task');
    assert.equal(store.getTask(project.id, task.id)?.state, 'queued');

    const pausedResponse = await post(pausePath, { state: 'paused', revision: task.revision });
    assert.equal(pausedResponse.status, 200);
    const paused = await pausedResponse.json() as { id: string; state: string; revision: number };
    assert.equal(paused.state, 'paused');
    assert.equal(paused.revision, task.revision + 1);
    const openapi = await (await app.request('/v1/openapi.json', { headers })).json() as ReturnType<typeof import('../src/task-contracts.js').generateGatewayOpenApi>;
    const taskSchema = openapi.paths['/v1/projects/{projectId}/tasks/{taskId}/transition']!.post.responses[200]!
      .content['application/json'].schema;
    assert.ok(Value.Check(taskSchema, paused), 'OpenAPI response schema accepts the persisted paused state');
    assert.match(openapi.paths['/v1/projects/{projectId}/tasks/{taskId}/transition']!.post.description!, /Queued tasks may be paused/);

    const staleResume = await post(pausePath, { state: 'queued', revision: task.revision });
    assert.equal(staleResume.status, 409);
    assert.deepEqual(await staleResume.json(), { error: 'REVISION_CONFLICT' });
    const resumedResponse = await post(pausePath, { state: 'queued', revision: paused.revision });
    assert.equal(resumedResponse.status, 200);
    assert.equal((await resumedResponse.json() as { state: string }).state, 'queued');

    const running = store.createTask(project.id, 'Running work cannot be paused');
    store.transitionTask(project.id, running.id, running.revision, 'running');
    const unsafePause = await post(`/v1/projects/${project.id}/tasks/${running.id}/transition`, { state: 'paused', revision: 1 });
    assert.equal(unsafePause.status, 409);
    assert.deepEqual(await unsafePause.json(), { error: 'INVALID_TRANSITION' });

    const cancel = store.createTask(project.id, 'Cancel after pausing');
    const cancelPaused = store.transitionTask(project.id, cancel.id, cancel.revision, 'paused');
    const cancelledResponse = await app.request(`/v1/projects/${project.id}/tasks/${cancel.id}/cancel-run`, { method: 'POST', headers });
    assert.equal(cancelledResponse.status, 200);
    const cancelled = await cancelledResponse.json() as { cancellationRequested: boolean; task?: { state: string; revision: number } };
    assert.equal(cancelled.cancellationRequested, false);
    assert.equal(cancelled.task?.state, 'cancelled');
    assert.equal(cancelled.task?.revision, cancelPaused.revision + 1);

    const parent = store.createTask(project.id, 'Supervisor child pause must be rejected');
    const assignment = store.createAgentAssignment(project.id, parent.id, {
      specialist: 'review', objective: 'Review bounded work', acceptance: 'Return an independent report'
    }, 'task-api-pause-supervisor-child');
    store.createAgentSupervisorRun(project.id, parent.id, 'task-api-pause-supervisor-run');
    const childPause = await post(`/v1/projects/${project.id}/tasks/${assignment.childTaskId}/transition`, {
      state: 'paused', revision: assignment.childTask.revision
    });
    assert.equal(childPause.status, 409);
    assert.deepEqual(await childPause.json(), { error: 'TASK_SUPERVISOR_MANAGED' });
    store.db.prepare("UPDATE tasks SET state='paused',revision=revision+1 WHERE project_id=? AND id=?")
      .run(project.id, assignment.childTaskId);
    const pausedChild = store.getTask(project.id, assignment.childTaskId)!;
    const childResume = await post(`/v1/projects/${project.id}/tasks/${assignment.childTaskId}/transition`, {
      state: 'queued', revision: pausedChild.revision
    });
    assert.equal(childResume.status, 409);
    assert.deepEqual(await childResume.json(), { error: 'TASK_SUPERVISOR_MANAGED' });
    assert.equal(store.getTask(project.id, assignment.childTaskId)?.state, 'paused');
  } finally { app.dispose(); store.close(); }
});

test('paused task cancellation does not require the execution harness', async () => {
  const store = new Store(':memory:');
  const token = 'task-cancel-without-harness-fixture-token';
  const app = createApi(store, token);
  const project = store.createProject('Storage-only cancellation');
  const headers = { authorization: `Bearer ${token}` };
  try {
    const task = store.createTask(project.id, 'Cancel without an execution worker');
    const paused = store.transitionTask(project.id, task.id, task.revision, 'paused');
    const cancelled = await app.request(`/v1/projects/${project.id}/tasks/${task.id}/cancel-run`, { method: 'POST', headers });
    assert.equal(cancelled.status, 200);
    const result = await cancelled.json() as { cancellationRequested: boolean; task?: { state: string; revision: number } };
    assert.equal(result.cancellationRequested, false);
    assert.equal(result.task?.state, 'cancelled');
    assert.equal(result.task?.revision, paused.revision + 1);

    const running = store.createTask(project.id, 'An active task still requires its harness');
    store.transitionTask(project.id, running.id, running.revision, 'running');
    const activeCancellation = await app.request(`/v1/projects/${project.id}/tasks/${running.id}/cancel-run`, { method: 'POST', headers });
    assert.equal(activeCancellation.status, 503);
    assert.deepEqual(await activeCancellation.json(), { error: 'HARNESS_NOT_CONFIGURED' });
    assert.equal(store.getTask(project.id, running.id)?.state, 'running');
  } finally { app.dispose(); store.close(); }
});

test('published conversation contracts cover message retries and project isolation', async () => {
  const store = new Store(':memory:');
  const token = 'conversation-contract-fixture-token-32';
  const app = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const post = (path: string, data: object, extra = {}) => app.request(path, {
    method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify(data)
  });
  try {
    const doc = await (await app.request('/v1/openapi.json', { headers })).json() as ReturnType<typeof import('../src/task-contracts.js').generateGatewayOpenApi>;
    const projectResponse = await post('/v1/projects', { name: 'Contract project' });
    assert.equal(projectResponse.status, 201);
    const project = await projectResponse.json() as { id: string };
    assert.ok(Value.Check(doc.paths['/v1/projects'].post.responses[201].content['application/json'].schema, project));
    const conversationListSpec = doc.paths['/v1/projects/{projectId}/conversations']!.get;
    assert.equal(conversationListSpec.parameters?.some(parameter => parameter.name === 'view'), true);
    const renameSpec = doc.paths['/v1/projects/{projectId}/conversations/{conversationId}']!.patch;
    assert.equal(renameSpec.operationId, 'renameConversation');
    assert.ok(Value.Check(renameSpec.requestBody.content['application/json'].schema, { title: 'Renamed' }));
    assert.equal(Value.Check(renameSpec.requestBody.content['application/json'].schema, { title: '  ' }), false);
    assert.equal(Value.Check(renameSpec.requestBody.content['application/json'].schema, { title: ' Renamed' }), false);
    assert.equal(Value.Check(renameSpec.requestBody.content['application/json'].schema, { title: 'Renamed ' }), false);
    assert.equal(Value.Check(renameSpec.requestBody.content['application/json'].schema, { title: 'x'.repeat(200) }), true);
    assert.equal(Value.Check(renameSpec.requestBody.content['application/json'].schema, { title: 'x'.repeat(201) }), false);
    const archiveSpec = doc.paths['/v1/projects/{projectId}/conversations/{conversationId}/archive']!.post;
    const restoreSpec = doc.paths['/v1/projects/{projectId}/conversations/{conversationId}/restore']!.post;
    assert.equal(archiveSpec.operationId, 'archiveConversation');
    assert.equal(restoreSpec.operationId, 'restoreConversation');
    assert.equal(doc.paths['/v1/projects/{projectId}/conversations/search']!.get.parameters?.some(parameter => parameter.name === 'view'), true);
    const deleteSpec = doc.paths['/v1/projects/{projectId}/conversations/{conversationId}']!.delete;
    const undeleteSpec = doc.paths['/v1/projects/{projectId}/conversations/{conversationId}/undelete']!.post;
    const permanentDeleteSpec = doc.paths['/v1/projects/{projectId}/conversations/{conversationId}/permanent']!.delete;
    assert.equal(deleteSpec.operationId, 'deleteConversation');
    assert.equal(deleteSpec.responses[204]?.description.includes('purged from the live database'), true);
    assert.equal(undeleteSpec.operationId, 'undeleteConversation');
    assert.equal(permanentDeleteSpec.operationId, 'permanentlyDeleteConversation');
    assert.ok(Value.Check(permanentDeleteSpec.requestBody.content['application/json'].schema, { confirmId: 'conversation-id' }));
    assert.equal(Value.Check(permanentDeleteSpec.requestBody.content['application/json'].schema, { confirmId: ' ' }), false);
    assert.equal(permanentDeleteSpec.responses[204]?.description.includes('repeated purge is idempotent'), true);
    const other = store.createProject('Other project');
    const conversationResponse = await post(`/v1/projects/${project.id}/conversations`, { title: 'Conversation' });
    assert.equal(conversationResponse.status, 201);
    const conversation = await conversationResponse.json() as { id: string };
    const route = (id: string) => `/v1/projects/${id}/conversations/${conversation.id}/messages`;
    const spec = doc.paths['/v1/projects/{projectId}/conversations/{conversationId}/messages']!;
    const editSpec = doc.paths['/v1/projects/{projectId}/conversations/{conversationId}/messages/{messageId}/edit']!;
    const editContent = { content: 'Edited user turn' };
    assert.equal(editSpec.post.operationId, 'editUserMessage');
    assert.equal(editSpec.post.parameters[0]?.name, 'Idempotency-Key');
    assert.equal(editSpec.post.parameters[0]?.required, true);
    assert.ok(Value.Check(editSpec.post.requestBody.content['application/json'].schema, editContent));
    assert.equal(Value.Check(editSpec.post.requestBody.content['application/json'].schema, { content: '  ' }), false);
    const message = { role: 'user', content: 'Please keep the same message.' };
    const key = { 'idempotency-key': 'message-retry' };
    assert.ok(Value.Check(spec.post.requestBody.content['application/json'].schema, message));
    const first = await post(route(project.id), message, key);
    const retry = await post(route(project.id), message, key);
    assert.equal(first.status, 201);
    assert.equal(retry.status, 201);
    const created = await first.json();
    assert.ok(Value.Check(spec.post.responses[201].content['application/json'].schema, created));
    assert.deepEqual(await retry.json(), created);
    assert.equal((await post(route(project.id), { ...message, content: 'Changed content' }, key)).status, 409);
    assert.equal((await post(route(other.id), message, key)).status, 404);
    const editedRoute = `${route(project.id)}/${(created as { id: string }).id}/edit`;
    const editKey = { 'idempotency-key': 'edit-message-retry' };
    const editedResponse = await post(editedRoute, editContent, editKey);
    assert.equal(editedResponse.status, 201);
    const edited = await editedResponse.json();
    assert.ok(Value.Check(editSpec.post.responses[201].content['application/json'].schema, edited));
    const editedRetry = await post(editedRoute, editContent, editKey);
    assert.equal(editedRetry.status, 200);
    assert.ok(Value.Check(editSpec.post.responses[200].content['application/json'].schema, await editedRetry.json()));
    const list = await (await app.request(route(project.id), { headers })).json();
    assert.ok(Value.Check(spec.get.responses[200].content['application/json'].schema, list));
    assert.deepEqual(list, { messages: [created] });
    for (const content of ['second', 'third', 'fourth']) store.addMessage(project.id, conversation.id, 'user', content);
    const all = store.listMessages(project.id, conversation.id)!.map(row => ({ ...row }));
    const page = await (await app.request(`${route(project.id)}?limit=2`, { headers })).json() as { messages: typeof all; nextBefore: string };
    assert.deepEqual(page.messages, all.slice(-2));
    const newer = store.addMessage(project.id, conversation.id, 'user', 'arrived after page one');
    store.db.prepare('UPDATE messages SET created_at=? WHERE id=?').run('2099-01-01T00:00:00.000Z', newer.id);
    const older = await (await app.request(`${route(project.id)}?limit=2&before=${page.nextBefore}`, { headers })).json();
    assert.deepEqual(older, { messages: all.slice(0, 2), nextBefore: null });
    assert.equal((await app.request(`${route(project.id)}?limit=101`, { headers })).status, 400);
    const foreign = store.createConversation(other.id, 'Foreign conversation');
    const foreignMessage = store.addMessage(other.id, foreign.id, 'user', 'Other project content');
    assert.equal((await app.request(`${route(project.id)}?before=${foreignMessage.id}`, { headers })).status, 400);
    const search = (id: string, query: string) => app.request(`/v1/projects/${id}/conversations/search?${new URLSearchParams({ q: query })}`, { headers });
    const found = await (await search(project.id, 'KEEP THE SAME')).json() as { matches: Array<{ conversationId: string; excerpt: string }> };
    assert.equal(found.matches.length, 1);
    assert.equal(found.matches[0]?.conversationId, conversation.id);
    assert.match(found.matches[0]?.excerpt ?? '', /keep the same/);
    assert.deepEqual(await (await search(project.id, 'Other project content')).json(), { matches: [], truncated: false });
    assert.deepEqual(await (await search(project.id, '%')).json(), { matches: [], truncated: false });
    assert.equal((await search(project.id, 'x'.repeat(121))).status, 400);
    const conversationShape = store.getConversation(project.id, conversation.id)!;
    assert.equal(conversationShape.archivedAt, null);
    assert.equal(conversationShape.deletedAt, null);
    assert.equal(conversationShape.isTemporary, false);
    assert.equal(conversationShape.expiresAt, null);
    assert.ok(Value.Check(renameSpec.responses[200].content['application/json'].schema, conversationShape));
    assert.ok(Value.Check(archiveSpec.responses[200].content['application/json'].schema, conversationShape));
    assert.ok(Value.Check(restoreSpec.responses[200].content['application/json'].schema, conversationShape));
  } finally {
    app.dispose();
    store.close();
  }
});
