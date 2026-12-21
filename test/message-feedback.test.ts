import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';

const token = 'message-feedback-test-token-long-enough-123456789';
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

type Feedback = { rating: 'positive' | 'negative'; updatedAt: string };

function feedbackRoute(projectId: string, conversationId: string, messageId: string): string {
  return `/v1/projects/${projectId}/conversations/${conversationId}/messages/${messageId}/feedback`;
}

function messagesRoute(projectId: string, conversationId: string): string {
  return `/v1/projects/${projectId}/conversations/${conversationId}/messages`;
}

function setup(path = ':memory:') {
  const store = new Store(path);
  const app = createApi(store, token);
  return { store, app, close: () => { app.dispose(); store.close(); } };
}

async function setFeedback(app: ReturnType<typeof createApi>, route: string, rating: Feedback['rating'], key?: string) {
  return app.request(route, {
    method: 'PUT', headers: key === undefined ? headers : { ...headers, 'idempotency-key': key },
    body: JSON.stringify({ rating })
  });
}

async function clearFeedback(app: ReturnType<typeof createApi>, route: string, key?: string) {
  return app.request(route, {
    method: 'DELETE', headers: key === undefined ? headers : { ...headers, 'idempotency-key': key }
  });
}

function countFeedbackRows(store: Store, table: 'message_feedback' | 'message_feedback_operations', messageId: string): number {
  const row = store.db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE message_id=?`).get(messageId) as { count: number };
  return Number(row.count);
}

test('feedback APIs enforce authentication, project/conversation/message scope, and assistant-only eligibility', async () => {
  const { store, app, close } = setup();
  try {
    const project = store.createProject('Feedback scope');
    const foreignProject = store.createProject('Foreign feedback scope');
    const conversation = store.createConversation(project.id, 'Feedback conversation');
    const otherConversation = store.createConversation(project.id, 'Other feedback conversation');
    const foreignConversation = store.createConversation(foreignProject.id, 'Foreign conversation');
    const assistant = store.addMessage(project.id, conversation.id, 'assistant', 'The answer to review.');
    const user = store.addMessage(project.id, conversation.id, 'user', 'A user question.');
    const system = store.addMessage(project.id, conversation.id, 'system', 'Internal system context.');
    const otherAssistant = store.addMessage(project.id, otherConversation.id, 'assistant', 'A separate answer.');
    const route = feedbackRoute(project.id, conversation.id, assistant.id);

    assert.equal((await app.request(route, {
      method: 'PUT', headers: { 'content-type': 'application/json', 'idempotency-key': 'unauthorized-feedback' },
      body: JSON.stringify({ rating: 'positive' })
    })).status, 401);
    assert.equal((await app.request(route, {
      method: 'PUT', headers, body: JSON.stringify({ rating: 'positive' })
    })).status, 400, 'PUT requires an idempotency key');
    assert.equal((await app.request(route, { method: 'DELETE', headers })).status, 400, 'DELETE requires an idempotency key');

    assert.equal((await setFeedback(app, feedbackRoute(foreignProject.id, foreignConversation.id, assistant.id), 'positive', 'wrong-project')).status, 404);
    assert.equal((await setFeedback(app, feedbackRoute(project.id, otherConversation.id, assistant.id), 'positive', 'wrong-conversation')).status, 404);
    assert.equal((await setFeedback(app, feedbackRoute(project.id, conversation.id, '00000000-0000-4000-8000-000000000000'), 'positive', 'wrong-message')).status, 404);
    assert.equal((await setFeedback(app, feedbackRoute(project.id, conversation.id, user.id), 'positive', 'user-message')).status, 409);
    assert.equal((await clearFeedback(app, feedbackRoute(project.id, conversation.id, system.id), 'system-message')).status, 409);

    const malformed = await app.request(route, {
      method: 'PUT', headers: { ...headers, 'idempotency-key': 'invalid-rating-2' },
      body: JSON.stringify({ rating: 'neutral' })
    });
    assert.equal(malformed.status, 400, 'only positive or negative feedback is accepted');

    const foreignDelete = await clearFeedback(app, feedbackRoute(foreignProject.id, foreignConversation.id, assistant.id), 'wrong-project-delete');
    assert.equal(foreignDelete.status, 404);
    assert.equal((await clearFeedback(app, feedbackRoute(project.id, otherConversation.id, assistant.id), 'wrong-conversation-delete')).status, 404);
    assert.equal((await clearFeedback(app, feedbackRoute(project.id, conversation.id, otherAssistant.id), 'wrong-message-delete')).status, 404);
  } finally { close(); }
});

test('positive, negative, clear, same-key retry, conflicts, history, branch copies, and restart preserve feedback semantics', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-message-feedback-'));
  const databasePath = join(directory, 'state.sqlite');
  let store: Store | undefined;
  let app: ReturnType<typeof createApi> | undefined;
  try {
    store = new Store(databasePath);
    app = createApi(store, token);
    const project = store.createProject('Durable feedback');
    const conversation = store.createConversation(project.id, 'Assistant answers');
    const answer = store.addMessage(project.id, conversation.id, 'assistant', 'The durable assistant answer.');
    const otherAnswer = store.addMessage(project.id, conversation.id, 'assistant', 'A second answer in the same conversation.');
    const route = feedbackRoute(project.id, conversation.id, answer.id);

    const positiveResponse = await setFeedback(app, route, 'positive', 'vote-positive-1');
    assert.equal(positiveResponse.status, 200);
    const positive = (await positiveResponse.json() as { feedback: Feedback }).feedback;
    assert.equal(positive.rating, 'positive');
    assert.ok(Number.isFinite(Date.parse(positive.updatedAt)));
    const positiveReplay = await setFeedback(app, route, 'positive', 'vote-positive-1');
    assert.deepEqual(await positiveReplay.json(), { feedback: positive }, 'exact retry returns the original stored response');

    assert.equal((await setFeedback(app, route, 'negative', 'vote-negative-2')).status, 200);
    const stalePositiveReplay = await setFeedback(app, route, 'positive', 'vote-positive-1');
    assert.deepEqual(await stalePositiveReplay.json(), { feedback: positive }, 'replay returns its original result after a later update');
    const changedHistoryResponse = await app.request(messagesRoute(project.id, conversation.id), { headers });
    assert.equal(changedHistoryResponse.status, 200);
    const changedHistory = (await changedHistoryResponse.json() as { messages: Array<{ id: string; feedback?: Feedback }> }).messages;
    assert.equal(changedHistory.find(message => message.id === answer.id)?.feedback?.rating, 'negative',
      'a stale idempotent replay does not mutate the current value');

    assert.equal((await setFeedback(app, route, 'negative', 'vote-positive-1')).status, 409, 'same key with a different rating conflicts');
    assert.equal((await clearFeedback(app, route, 'vote-positive-1')).status, 409, 'same key reused for another operation conflicts');
    assert.equal((await setFeedback(app, feedbackRoute(project.id, conversation.id, otherAnswer.id), 'positive', 'vote-positive-1')).status, 409,
      'same key reused for another message conflicts');
    const otherHistory = await app.request(messagesRoute(project.id, conversation.id), { headers });
    const otherHistoryItems = (await otherHistory.json() as { messages: Array<{ id: string; feedback?: Feedback }> }).messages;
    assert.equal(otherHistoryItems.find(message => message.id === otherAnswer.id)?.feedback, undefined);

    const clearResponse = await clearFeedback(app, route, 'clear-feedback-3');
    assert.equal(clearResponse.status, 200);
    assert.deepEqual(await clearResponse.json(), { feedback: null });
    assert.deepEqual(await (await clearFeedback(app, route, 'clear-feedback-3')).json(), { feedback: null },
      'clear retry returns the original cleared result');
    assert.equal((await setFeedback(app, route, 'positive', 'vote-after-clear-4')).status, 200);
    assert.deepEqual(await (await clearFeedback(app, route, 'clear-feedback-3')).json(), { feedback: null },
      'stale clear replay returns its original result without clearing a newer vote');
    const currentBeforeRestart = await app.request(messagesRoute(project.id, conversation.id), { headers });
    assert.equal(((await currentBeforeRestart.json() as { messages: Array<{ id: string; feedback?: Feedback }> }).messages
      .find(message => message.id === answer.id)?.feedback?.rating), 'positive');

    const branchResponse = await app.request(`/v1/projects/${project.id}/conversations`, {
      method: 'POST', headers, body: JSON.stringify({ title: 'Feedback-free transcript branch', parentId: conversation.id })
    });
    assert.equal(branchResponse.status, 201);
    const branch = await branchResponse.json() as { id: string };
    const branchHistoryResponse = await app.request(messagesRoute(project.id, branch.id), { headers });
    assert.equal(branchHistoryResponse.status, 200);
    const branchMessages = (await branchHistoryResponse.json() as { messages: Array<{ id: string; content: string; feedback?: Feedback }> }).messages;
    const branchAnswer = branchMessages.find(message => message.content === answer.content);
    assert.ok(branchAnswer);
    assert.notEqual(branchAnswer.id, answer.id);
    assert.equal(branchAnswer.feedback, undefined, 'branch transcript copies do not inherit the source message feedback');

    app.dispose();
    app = undefined;
    store.close();
    store = undefined;

    store = new Store(databasePath);
    app = createApi(store, token);
    const afterRestart = await app.request(messagesRoute(project.id, conversation.id), { headers });
    assert.equal(afterRestart.status, 200);
    const restoredMessages = (await afterRestart.json() as { messages: Array<{ id: string; feedback?: Feedback }> }).messages;
    assert.equal(restoredMessages.find(message => message.id === answer.id)?.feedback?.rating, 'positive',
      'current feedback survives a Store process restart and reload');
    assert.deepEqual(await (await setFeedback(app, route, 'positive', 'vote-positive-1')).json(), { feedback: positive },
      'the idempotency result survives a Store process restart');
    const afterReplay = await app.request(messagesRoute(project.id, conversation.id), { headers });
    assert.equal(((await afterReplay.json() as { messages: Array<{ id: string; feedback?: Feedback }> }).messages
      .find(message => message.id === answer.id)?.feedback?.rating), 'positive');
  } finally {
    app?.dispose();
    store?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('fresh feedback mutations reject archived, trashed, or expired conversations and purge cascades rows', async () => {
  const { store, app, close } = setup();
  try {
    const project = store.createProject('Feedback lifecycle');

    const archived = store.createConversation(project.id, 'Archived feedback');
    const archivedAnswer = store.addMessage(project.id, archived.id, 'assistant', 'Archived answer.');
    assert.equal((await app.request(`/v1/projects/${project.id}/conversations/${archived.id}/archive`, { method: 'POST', headers })).status, 200);
    assert.equal((await setFeedback(app, feedbackRoute(project.id, archived.id, archivedAnswer.id), 'positive', 'archived-fresh')).status, 409);
    assert.equal((await clearFeedback(app, feedbackRoute(project.id, archived.id, archivedAnswer.id), 'archived-clear')).status, 409);

    const trashed = store.createConversation(project.id, 'Trashed feedback');
    const trashedAnswer = store.addMessage(project.id, trashed.id, 'assistant', 'Trashed answer.');
    assert.equal((await app.request(`/v1/projects/${project.id}/conversations/${trashed.id}`, { method: 'DELETE', headers })).status, 200);
    assert.equal((await setFeedback(app, feedbackRoute(project.id, trashed.id, trashedAnswer.id), 'positive', 'trashed-fresh')).status, 409);

    const expired = store.createConversation(project.id, 'temporary', null, true);
    const expiredAnswer = store.addMessage(project.id, expired.id, 'assistant', 'Expired answer.');
    const expiredRoute = feedbackRoute(project.id, expired.id, expiredAnswer.id);
    assert.equal((await setFeedback(app, expiredRoute, 'positive', 'expired-before-ttl')).status, 200);
    store.db.prepare('UPDATE conversations SET expires_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z', expired.id);
    assert.equal((await setFeedback(app, expiredRoute, 'negative', 'expired-fresh')).status, 409,
      'an expired temporary conversation rejects fresh updates');
    assert.equal((await clearFeedback(app, expiredRoute, 'expired-clear')).status, 409,
      'an expired temporary conversation rejects fresh clears');
    assert.equal(store.cleanupConversationRetention(10), 1);
    assert.equal(countFeedbackRows(store, 'message_feedback', expiredAnswer.id), 0);
    assert.equal(countFeedbackRows(store, 'message_feedback_operations', expiredAnswer.id), 0,
      'expiry cleanup removes both the current vote and its conversation-scoped retry journal');

    const temporary = store.createConversation(project.id, 'temporary', null, true);
    const temporaryAnswer = store.addMessage(project.id, temporary.id, 'assistant', 'Temporary answer.');
    assert.equal((await setFeedback(app, feedbackRoute(project.id, temporary.id, temporaryAnswer.id), 'negative', 'temp-purge')).status, 200);
    assert.equal((await app.request(`/v1/projects/${project.id}/conversations/${temporary.id}`, { method: 'DELETE', headers })).status, 204);
    assert.equal(countFeedbackRows(store, 'message_feedback', temporaryAnswer.id), 0);
    assert.equal(countFeedbackRows(store, 'message_feedback_operations', temporaryAnswer.id), 0,
      'immediate temporary-chat purge cascades through feedback and retry records');

    const persistent = store.createConversation(project.id, 'Persistent conversation to purge');
    const persistentAnswer = store.addMessage(project.id, persistent.id, 'assistant', 'Persistent answer.');
    assert.equal((await setFeedback(app, feedbackRoute(project.id, persistent.id, persistentAnswer.id), 'positive', 'permanent-purge')).status, 200);
    assert.equal((await app.request(`/v1/projects/${project.id}/conversations/${persistent.id}`, { method: 'DELETE', headers })).status, 200);
    assert.equal((await app.request(`/v1/projects/${project.id}/conversations/${persistent.id}/permanent`, {
      method: 'DELETE', headers, body: JSON.stringify({ confirmId: persistent.id })
    })).status, 204);
    assert.equal(countFeedbackRows(store, 'message_feedback', persistentAnswer.id), 0);
    assert.equal(countFeedbackRows(store, 'message_feedback_operations', persistentAnswer.id), 0,
      'permanent Trash purge cascades through feedback and retry records');
  } finally { close(); }
});
