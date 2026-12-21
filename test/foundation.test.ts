import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { afterEach, test } from 'node:test';
import { createApi } from '../src/api.js';
import { Store, type MessageCitation } from '../src/storage.js';
import { serve } from '@hono/node-server';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const stores: Store[] = [];
const apps: ReturnType<typeof createApi>[] = [];
afterEach(() => {
  while (apps.length) apps.pop()?.dispose();
  while (stores.length) stores.pop()?.close();
});
const testAccess = randomUUID() + randomUUID();
function fixture() {
  const store = new Store(':memory:');
  stores.push(store);
  const app = createApi(store, testAccess);
  apps.push(app);
  return { store, app, headers: { authorization: `Bearer ${testAccess}`, 'content-type': 'application/json' } };
}

test('schema migration and foreign keys are active', () => {
  const { store } = fixture();
  assert.equal((store.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, DATABASE_SCHEMA_VERSION);
  assert.equal((store.db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys, 1);
  const citationForeignKeys = store.db.prepare('PRAGMA foreign_key_list(message_citations)').all() as Array<{ table: string; from: string; on_delete: string }>;
  assert.deepEqual(citationForeignKeys.map(({ table, from, on_delete }) => ({ table, from, on_delete })), [
    { table: 'messages', from: 'message_id', on_delete: 'CASCADE' }
  ]);
});

test('project, conversation, message and event persist together', () => {
  const { store } = fixture();
  const project = store.createProject('Alpha');
  const conversation = store.createConversation(project.id, 'Hello');
  const message = store.addMessage(project.id, conversation.id, 'user', 'Hi');
  assert.deepEqual(store.listMessages(project.id, conversation.id)?.map(row => ({ ...row })), [message]);
  assert.deepEqual(store.events(project.id).map(event => event.type), ['project.created', 'conversation.created', 'message.created']);
  assert.equal(store.events(project.id, 2).length, 1);
});

test('assistant citations persist in message order and hydrate through history and paging', () => {
  const { store } = fixture();
  const project = store.createProject('Alpha');
  const conversation = store.createConversation(project.id, 'Cited answer');
  const citations = [
    { sourceId: '12', sha256: 'a'.repeat(64), startLine: 3, endLine: 7 },
    { sourceId: '47', sha256: 'b'.repeat(64), startLine: 9, endLine: 9 }
  ];
  const message = store.addMessage(project.id, conversation.id, 'assistant', 'Answer', 'answer-request', citations);

  assert.deepEqual(message.citations, citations);
  assert.deepEqual(store.listMessages(project.id, conversation.id), [message]);
  assert.deepEqual(store.pageMessages(project.id, conversation.id, 1)?.messages, [message]);
  assert.deepEqual(store.addMessage(project.id, conversation.id, 'assistant', 'Answer', 'answer-request', citations), message);
  assert.throws(() => store.addMessage(project.id, conversation.id, 'assistant', 'Answer', 'answer-request', [citations[1]!, citations[0]!]), /IDEMPOTENCY_CONFLICT/);
});

test('malformed citations are rejected without inserting messages', () => {
  const { store } = fixture();
  const project = store.createProject('Alpha');
  const conversation = store.createConversation(project.id, 'Validation');
  const valid = { sourceId: '12', sha256: 'a'.repeat(64), startLine: 3, endLine: 7 };
  const invalid = [
    { ...valid, sourceId: '0' },
    { ...valid, sha256: 'A'.repeat(64) },
    { ...valid, startLine: 0 },
    { ...valid, endLine: 2 },
    { ...valid, endLine: 203 },
    { ...valid, unexpected: 'path disclosure' }
  ];
  for (const citation of invalid) {
    assert.throws(() => store.addMessage(project.id, conversation.id, 'assistant', 'Invalid', undefined, [citation as unknown as MessageCitation]), /INVALID_MESSAGE_CITATIONS/);
  }
  assert.throws(() => store.addMessage(project.id, conversation.id, 'user', 'User text', undefined, [valid]), /INVALID_MESSAGE_CITATIONS/);
  assert.equal(Number((store.db.prepare('SELECT COUNT(*) AS count FROM messages WHERE conversation_id=?').get(conversation.id) as { count: number }).count), 0);
});

test('message citation inserts roll back atomically and message deletion cascades citations', () => {
  const { store } = fixture();
  const project = store.createProject('Alpha');
  const conversation = store.createConversation(project.id, 'Cascade');
  const citation = { sourceId: '12', sha256: 'a'.repeat(64), startLine: 1, endLine: 1 };
  store.db.exec(`CREATE TRIGGER fail_citation_insert BEFORE INSERT ON message_citations BEGIN SELECT RAISE(ABORT, 'citation insert failed'); END`);
  assert.throws(() => store.addMessage(project.id, conversation.id, 'assistant', 'Answer', undefined, [citation]), /citation insert failed/);
  assert.equal(Number((store.db.prepare('SELECT COUNT(*) AS count FROM messages WHERE conversation_id=?').get(conversation.id) as { count: number }).count), 0);
  store.db.exec('DROP TRIGGER fail_citation_insert');
  const message = store.addMessage(project.id, conversation.id, 'assistant', 'Answer', undefined, [citation]);
  assert.equal(Number((store.db.prepare('SELECT COUNT(*) AS count FROM message_citations WHERE message_id=?').get(message.id) as { count: number }).count), 1);
  store.db.prepare('DELETE FROM messages WHERE id=?').run(message.id);
  assert.equal(Number((store.db.prepare('SELECT COUNT(*) AS count FROM message_citations WHERE message_id=?').get(message.id) as { count: number }).count), 0);
});

test('idempotent message retry does not duplicate side effects', () => {
  const { store } = fixture();
  const project = store.createProject('Alpha');
  const conversation = store.createConversation(project.id, 'Hello');
  const first = store.addMessage(project.id, conversation.id, 'user', 'Hi', 'request-1');
  const second = store.addMessage(project.id, conversation.id, 'user', 'Hi', 'request-1');
  assert.equal(first.id, second.id);
  assert.equal(store.events(project.id).length, 3);
  assert.throws(() => store.addMessage(project.id, conversation.id, 'user', 'Different', 'request-1'), /IDEMPOTENCY_CONFLICT/);
});

test('project isolation also applies to branches and messages', () => {
  const { store } = fixture();
  const alpha = store.createProject('Alpha');
  const beta = store.createProject('Beta');
  const conversation = store.createConversation(alpha.id, 'Secret');
  assert.equal(store.getConversation(beta.id, conversation.id), undefined);
  assert.equal(store.listMessages(beta.id, conversation.id), undefined);
  assert.throws(() => store.createConversation(beta.id, 'Bad branch', conversation.id), /PARENT_NOT_FOUND/);
  assert.deepEqual(store.events(beta.id).map(event => event.type), ['project.created']);
});

test('branch copies the ordered transcript into independent rows without replaying message side effects', () => {
  const { store } = fixture();
  const project = store.createProject('Alpha');
  store.setMemorySettings(project.id, { autoCaptureEnabled: true, retentionDays: 365 });
  const parent = store.createConversation(project.id, 'Parent');
  store.addMessage(project.id, parent.id, 'user', 'First turn', 'parent-request-1');
  const citations = [{ sourceId: '12', sha256: 'c'.repeat(64), startLine: 2, endLine: 4 }];
  store.addMessage(project.id, parent.id, 'assistant', 'First answer', undefined, citations);
  store.addMessage(project.id, parent.id, 'user', 'Second turn', 'parent-request-2');
  store.db.prepare('UPDATE messages SET created_at=? WHERE conversation_id=?').run('2026-12-05T00:00:00.000Z', parent.id);
  const source = store.listMessages(project.id, parent.id)!;
  const eventsBeforeBranch = store.events(project.id);
  const captureJobsBeforeBranch = Number((store.db.prepare('SELECT COUNT(*) AS count FROM memory_capture_jobs WHERE project_id=?').get(project.id) as { count: number }).count);

  const branch = store.createConversation(project.id, 'Parent branch', parent.id);
  const copied = store.listMessages(project.id, branch.id)!;
  assert.equal(branch.parentId, parent.id);
  assert.deepEqual(copied.map(({ role, content, createdAt }) => ({ role, content, createdAt })), source.map(({ role, content, createdAt }) => ({ role, content, createdAt })));
  assert.deepEqual(copied.map(({ citations: stored }) => stored), source.map(({ citations: stored }) => stored));
  assert.deepEqual(copied.find(message => message.content === 'First answer')?.citations, citations);
  assert.equal(new Set(copied.map(message => message.id)).size, source.length);
  assert.equal(copied.some(message => source.some(original => original.id === message.id)), false);
  assert.equal(store.events(project.id).length, eventsBeforeBranch.length + 1);
  assert.equal(store.events(project.id).at(-1)?.type, 'conversation.created');
  assert.equal(Number((store.db.prepare('SELECT COUNT(*) AS count FROM memory_capture_jobs WHERE project_id=?').get(project.id) as { count: number }).count), captureJobsBeforeBranch);

  store.addMessage(project.id, branch.id, 'user', 'Branch-only turn', 'parent-request-1');
  assert.equal(store.listMessages(project.id, parent.id)?.length, source.length);
  assert.equal(store.listMessages(project.id, branch.id)?.length, source.length + 1);
});

test('branch transcript copy rolls back the child conversation if a message insert fails', () => {
  const { store } = fixture();
  const project = store.createProject('Alpha');
  const parent = store.createConversation(project.id, 'Parent');
  store.addMessage(project.id, parent.id, 'user', 'Persisted message');
  const conversationCount = Number((store.db.prepare('SELECT COUNT(*) AS count FROM conversations WHERE project_id=?').get(project.id) as { count: number }).count);
  const eventCount = store.events(project.id).length;
  store.db.exec(`CREATE TRIGGER fail_branch_copy BEFORE INSERT ON messages
    WHEN NEW.conversation_id != '${parent.id}' BEGIN SELECT RAISE(ABORT, 'branch copy failed'); END`);
  assert.throws(() => store.createConversation(project.id, 'Failed branch', parent.id), /branch copy failed/);
  store.db.exec('DROP TRIGGER fail_branch_copy');
  assert.equal(Number((store.db.prepare('SELECT COUNT(*) AS count FROM conversations WHERE project_id=?').get(project.id) as { count: number }).count), conversationCount);
  assert.equal(store.events(project.id).length, eventCount);
});

test('authenticated branch API returns copied conversation history', async () => {
  const { store, app, headers } = fixture();
  const project = store.createProject('Alpha');
  const parent = store.createConversation(project.id, 'Parent');
  store.addMessage(project.id, parent.id, 'user', 'Question');
  store.addMessage(project.id, parent.id, 'assistant', 'Answer');
  const sourceHistory = store.listMessages(project.id, parent.id)!.map(({ role, content }) => ({ role, content }));

  const created = await app.request(`/v1/projects/${project.id}/conversations`, {
    method: 'POST', headers, body: JSON.stringify({ title: 'Parent branch', parentId: parent.id })
  });
  assert.equal(created.status, 201);
  const branch = await created.json() as { id: string; parentId: string | null };
  assert.equal(branch.parentId, parent.id);
  const history = await app.request(`/v1/projects/${project.id}/conversations/${branch.id}/messages`, { headers });
  assert.equal(history.status, 200);
  const result = await history.json() as { messages: Array<{ role: string; content: string; conversationId: string }> };
  assert.deepEqual(result.messages.map(({ role, content }) => ({ role, content })), sourceHistory);
  assert.equal(result.messages.every(message => message.conversationId === branch.id), true);
});

test('edit-and-regenerate forks through the user turn, captures only the edited turn once, and replays idempotently', async () => {
  const { store, app, headers } = fixture();
  const project = store.createProject('Alpha');
  store.setMemorySettings(project.id, { autoCaptureEnabled: true, retentionDays: 365 });
  const parent = store.createConversation(project.id, 'Conversation');
  const firstUser = store.addMessage(project.id, parent.id, 'user', 'Earlier question');
  const citations = [{ sourceId: '77', sha256: 'd'.repeat(64), startLine: 5, endLine: 8 }];
  const firstAssistant = store.addMessage(project.id, parent.id, 'assistant', 'Earlier answer', undefined, citations);
  const target = store.addMessage(project.id, parent.id, 'user', 'Old question');
  const laterAssistant = store.addMessage(project.id, parent.id, 'assistant', 'Later answer to omit');
  for (const [index, message] of [firstUser, firstAssistant, target, laterAssistant].entries()) {
    store.db.prepare('UPDATE messages SET created_at=? WHERE id=?').run(`2026-12-05T00:00:0${index}.000Z`, message.id);
  }
  const parentHistoryBefore = store.listMessages(project.id, parent.id)!.map(message => ({ ...message }));
  const foreignProject = store.createProject('Beta');
  const foreignConversation = store.createConversation(foreignProject.id, 'Foreign');
  const foreignMessage = store.addMessage(foreignProject.id, foreignConversation.id, 'user', 'Foreign content');
  const url = (conversationId = parent.id, messageId = target.id) => `/v1/projects/${project.id}/conversations/${conversationId}/messages/${messageId}/edit`;
  const key = { 'idempotency-key': 'edit-request-1' };
  const post = (path: string, body: unknown, requestHeaders = key) => app.request(path, { method: 'POST', headers: { ...headers, ...requestHeaders }, body: JSON.stringify(body) });
  const memoryJobs = () => Number((store.db.prepare('SELECT COUNT(*) AS count FROM memory_capture_jobs WHERE project_id=?').get(project.id) as { count: number }).count);
  const eventsBefore = store.events(project.id).length;
  const jobsBefore = memoryJobs();

  const first = await post(url(), { content: 'Revised question' });
  assert.equal(first.status, 201);
  const result = await first.json() as { conversation: { id: string; parentId: string | null }; message: { id: string; role: string; content: string; conversationId: string } };
  assert.equal(result.conversation.parentId, parent.id);
  assert.equal(result.message.role, 'user');
  assert.equal(result.message.content, 'Revised question');
  assert.equal(result.message.conversationId, result.conversation.id);
  const childHistory = store.listMessages(project.id, result.conversation.id)!;
  assert.deepEqual(childHistory.map(({ role, content }) => ({ role, content })), [
    { role: 'user', content: 'Earlier question' },
    { role: 'assistant', content: 'Earlier answer' },
    { role: 'user', content: 'Revised question' }
  ]);
  assert.deepEqual(childHistory[1]?.citations, citations);
  assert.equal(childHistory.at(-1)?.id, result.message.id);
  assert.deepEqual(store.listMessages(project.id, parent.id)!.map(message => ({ ...message })), parentHistoryBefore.map(message => ({ ...message })));
  assert.equal(memoryJobs(), jobsBefore + 1);
  assert.equal(Number((store.db.prepare('SELECT COUNT(*) AS count FROM memory_capture_jobs WHERE project_id=? AND conversation_id=? AND message_id=?').get(project.id, result.conversation.id, result.message.id) as { count: number }).count), 1);
  assert.equal(store.events(project.id).length, eventsBefore + 4);

  const retry = await post(url(), { content: 'Revised question' });
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), result);
  assert.equal(memoryJobs(), jobsBefore + 1);
  assert.equal(store.events(project.id).length, eventsBefore + 4);
  assert.equal(Number((store.db.prepare('SELECT COUNT(*) AS count FROM conversations WHERE project_id=?').get(project.id) as { count: number }).count), 2);

  assert.equal((await post(url(), { content: 'Changed with same key' })).status, 409);
  assert.equal((await post(url(parent.id, firstUser.id), { content: 'Different target with same key' })).status, 409);
  assert.equal((await post(url(parent.id, firstAssistant.id), { content: 'Assistant target' }, { 'idempotency-key': 'assistant-target-key' })).status, 400);
  assert.equal((await post(url(parent.id, foreignMessage.id), { content: 'Foreign target' }, { 'idempotency-key': 'foreign-message-key' })).status, 404);
  assert.equal((await post(url(foreignConversation.id, foreignMessage.id), { content: 'Foreign source' }, { 'idempotency-key': 'foreign-source-key' })).status, 404);
  assert.equal((await post(url(parent.id, 'missing-message'), { content: 'Missing target' }, { 'idempotency-key': 'missing-target-key' })).status, 404);
  assert.equal((await post(url('missing-conversation', target.id), { content: 'Missing source' }, { 'idempotency-key': 'missing-source-key' })).status, 404);
  assert.equal((await post(url(), { content: '   ' }, { 'idempotency-key': 'blank-content-key' })).status, 400);
  assert.equal((await post(url(), { content: 'x'.repeat(100_001) }, { 'idempotency-key': 'oversize-content-key' })).status, 400);
  assert.equal((await post(url(), { content: 'Valid text' }, {})).status, 400);
});

test('edit transaction rolls back child, prefix, events and capture job if edited-message insert fails', () => {
  const { store } = fixture();
  const project = store.createProject('Alpha');
  store.setMemorySettings(project.id, { autoCaptureEnabled: true, retentionDays: 365 });
  const parent = store.createConversation(project.id, 'Conversation');
  store.addMessage(project.id, parent.id, 'user', 'Copied prefix');
  const target = store.addMessage(project.id, parent.id, 'user', 'Original target');
  const parentHistoryBefore = store.listMessages(project.id, parent.id)!.map(message => ({ ...message }));
  const conversationCount = Number((store.db.prepare('SELECT COUNT(*) AS count FROM conversations WHERE project_id=?').get(project.id) as { count: number }).count);
  const messageCount = Number((store.db.prepare(`SELECT COUNT(*) AS count FROM messages m JOIN conversations c ON c.id=m.conversation_id
    WHERE c.project_id=?`).get(project.id) as { count: number }).count);
  const memoryJobCount = Number((store.db.prepare('SELECT COUNT(*) AS count FROM memory_capture_jobs WHERE project_id=?').get(project.id) as { count: number }).count);
  const eventCount = store.events(project.id).length;
  store.db.exec(`CREATE TRIGGER fail_edit_target BEFORE INSERT ON messages
    WHEN NEW.idempotency_key='rollback-edit-key' BEGIN SELECT RAISE(ABORT, 'edit target insert failed'); END`);
  try {
    assert.throws(
      () => store.editUserMessage(project.id, parent.id, target.id, 'Edited target', 'rollback-edit-key'),
      /edit target insert failed/
    );
  } finally {
    store.db.exec('DROP TRIGGER fail_edit_target');
  }
  assert.equal(Number((store.db.prepare('SELECT COUNT(*) AS count FROM conversations WHERE project_id=?').get(project.id) as { count: number }).count), conversationCount);
  assert.equal(Number((store.db.prepare(`SELECT COUNT(*) AS count FROM messages m JOIN conversations c ON c.id=m.conversation_id
    WHERE c.project_id=?`).get(project.id) as { count: number }).count), messageCount);
  assert.equal(Number((store.db.prepare('SELECT COUNT(*) AS count FROM memory_capture_jobs WHERE project_id=?').get(project.id) as { count: number }).count), memoryJobCount);
  assert.equal(store.events(project.id).length, eventCount);
  assert.equal(Number((store.db.prepare(`SELECT COUNT(*) AS count FROM events WHERE scope_id=? AND type='conversation.message-edited'`).get(project.id) as { count: number }).count), 0);
  assert.deepEqual(store.listMessages(project.id, parent.id)!.map(message => ({ ...message })), parentHistoryBefore);
});

test('editing a second-generation branch keeps one identifiable edit suffix', () => {
  const { store } = fixture();
  const project = store.createProject('Alpha');
  const parent = store.createConversation(project.id, 'Quarterly review');
  const target = store.addMessage(project.id, parent.id, 'user', 'First request');
  const firstEdit = store.editUserMessage(project.id, parent.id, target.id, 'Revised request', 'edit-generation-one');
  const secondEdit = store.editUserMessage(project.id, firstEdit.conversation.id, firstEdit.message.id, 'Second revision', 'edit-generation-two');

  assert.equal(firstEdit.conversation.title, 'Quarterly review · edit');
  assert.equal(secondEdit.conversation.parentId, firstEdit.conversation.id);
  assert.equal(secondEdit.conversation.title, 'Quarterly review · edit');
  assert.equal(secondEdit.conversation.title.endsWith(' · edit · edit'), false);
  assert.deepEqual(store.listMessages(project.id, secondEdit.conversation.id)?.map(message => message.content), ['Second revision']);
});

test('conversation rename and archive/restore are scoped, reversible, idempotent and filter search', async () => {
  const { store, app, headers } = fixture();
  const project = store.createProject('Alpha');
  const other = store.createProject('Beta');
  const parent = store.createConversation(project.id, 'Conversation');
  const child = store.createConversation(project.id, 'Child branch', parent.id);
  const parentMessage = store.addMessage(project.id, parent.id, 'user', 'archived-only-marker');
  store.addMessage(project.id, child.id, 'user', 'active-only-marker');
  const conversations = (path = `/v1/projects/${project.id}/conversations`) => app.request(path, { headers });
  const route = (conversationId: string) => `/v1/projects/${project.id}/conversations/${conversationId}`;
  const search = (query: string, archived?: string) => conversations(`/v1/projects/${project.id}/conversations/search?${new URLSearchParams({ q: query, ...(archived ? { archived } : {}) })}`);

  const renamed = await app.request(route(parent.id), { method: 'PATCH', headers, body: JSON.stringify({ title: 'Renamed conversation' }) });
  assert.equal(renamed.status, 200);
  assert.equal((await renamed.json() as { title: string; archivedAt: string | null }).title, 'Renamed conversation');
  const renameEvent = store.events(project.id).at(-1)!;
  assert.equal(renameEvent.type, 'conversation.renamed');
  assert.deepEqual(renameEvent.payload, { id: parent.id });
  const renameEventCount = store.events(project.id).length;
  assert.equal((await app.request(route(parent.id), { method: 'PATCH', headers, body: JSON.stringify({ title: 'Renamed conversation' }) })).status, 200);
  assert.equal(store.events(project.id).length, renameEventCount);
  assert.equal((await app.request(route(parent.id), { method: 'PATCH', headers, body: JSON.stringify({ title: `   ${'x'.repeat(200)}   ` }) })).status, 400);
  const maximumTitle = await app.request(route(parent.id), { method: 'PATCH', headers, body: JSON.stringify({ title: 'x'.repeat(200) }) });
  assert.equal(maximumTitle.status, 200);
  assert.equal((await maximumTitle.json() as { title: string }).title, 'x'.repeat(200));
  assert.equal((await app.request(route(parent.id), { method: 'PATCH', headers, body: JSON.stringify({ title: '   ' }) })).status, 400);
  assert.equal((await app.request(route(parent.id), { method: 'PATCH', headers, body: JSON.stringify({ title: 'x'.repeat(201) }) })).status, 400);
  assert.equal((await app.request(route(parent.id), { method: 'PATCH', headers, body: JSON.stringify({ title: 'Valid', unexpected: true }) })).status, 400);
  assert.equal((await app.request(`/v1/projects/${other.id}/conversations/${parent.id}`, { method: 'PATCH', headers, body: JSON.stringify({ title: 'Foreign rename' }) })).status, 404);

  const archiveRoute = `${route(parent.id)}/archive`;
  const restoreRoute = `${route(parent.id)}/restore`;
  assert.equal((await app.request(`/v1/projects/${other.id}/conversations/${parent.id}/archive`, { method: 'POST', headers })).status, 404);
  assert.equal((await app.request(`/v1/projects/${other.id}/conversations/${parent.id}/restore`, { method: 'POST', headers })).status, 404);
  const eventCountBeforeArchive = store.events(project.id).length;
  const archivedResponse = await app.request(archiveRoute, { method: 'POST', headers });
  assert.equal(archivedResponse.status, 200);
  const archivedAt = (await archivedResponse.json() as { archivedAt: string | null }).archivedAt;
  assert.ok(archivedAt);
  assert.deepEqual(store.events(project.id).at(-1)?.payload, { id: parent.id });
  const repeatedArchive = await app.request(archiveRoute, { method: 'POST', headers });
  assert.equal((await repeatedArchive.json() as { archivedAt: string | null }).archivedAt, archivedAt);
  assert.equal(store.events(project.id).length, eventCountBeforeArchive + 1);

  const active = await conversations();
  assert.deepEqual((await active.json() as { conversations: Array<{ id: string }> }).conversations.map(item => item.id), [child.id]);
  const archivedList = await conversations(`/v1/projects/${project.id}/conversations?archived=true`);
  assert.deepEqual((await archivedList.json() as { conversations: Array<{ id: string }> }).conversations.map(item => item.id), [parent.id]);
  assert.equal((await conversations(`/v1/projects/${project.id}/conversations?archived=invalid`)).status, 400);
  assert.equal((await (await search('archived-only-marker')).json() as { matches: unknown[] }).matches.length, 0);
  assert.equal((await (await search('archived-only-marker', 'true')).json() as { matches: Array<{ conversationId: string }> }).matches[0]?.conversationId, parent.id);
  assert.equal((await (await search('active-only-marker')).json() as { matches: Array<{ conversationId: string }> }).matches[0]?.conversationId, child.id);
  assert.equal((await search('active-only-marker', 'true')).status, 200);
  assert.equal((await (await search('active-only-marker', 'true')).json() as { matches: unknown[] }).matches.length, 0);
  assert.equal((await search('active-only-marker', 'invalid')).status, 400);

  assert.equal((await app.request(`/v1/projects/${project.id}/conversations`, { method: 'POST', headers, body: JSON.stringify({ title: 'Blocked branch', parentId: parent.id }) })).status, 409);
  assert.equal((await app.request(`${route(parent.id)}/messages`, { method: 'POST', headers: { ...headers, 'idempotency-key': 'archived-message-key' }, body: JSON.stringify({ role: 'user', content: 'Should be blocked' }) })).status, 409);
  assert.equal((await app.request(`${route(parent.id)}/messages/${parentMessage.id}/edit`, { method: 'POST', headers: { ...headers, 'idempotency-key': 'archived-edit-key' }, body: JSON.stringify({ content: 'Should be blocked' }) })).status, 409);
  assert.equal((await app.request(`${route(parent.id)}/messages`, { headers })).status, 200);
  assert.equal(store.getConversation(project.id, child.id)?.archivedAt, null);

  const restoredResponse = await app.request(restoreRoute, { method: 'POST', headers });
  assert.equal(restoredResponse.status, 200);
  assert.equal((await restoredResponse.json() as { archivedAt: string | null }).archivedAt, null);
  const eventCountAfterRestore = store.events(project.id).length;
  assert.equal(store.events(project.id).at(-1)?.type, 'conversation.restored');
  assert.deepEqual(store.events(project.id).at(-1)?.payload, { id: parent.id });
  assert.equal((await app.request(restoreRoute, { method: 'POST', headers })).status, 200);
  assert.equal(store.events(project.id).length, eventCountAfterRestore);
  assert.equal((await conversations()).status, 200);
  assert.equal((await app.request(`${route(parent.id)}/archive`, { method: 'POST', headers: { ...headers, authorization: 'Bearer wrong' } })).status, 401);
});

test('archived search filter is applied before the recent-message cap', () => {
  const { store } = fixture();
  const project = store.createProject('Archive search cap');
  const archived = store.createConversation(project.id, 'Archived result');
  const archivedMessage = store.addMessage(project.id, archived.id, 'user', 'cap-marker');
  store.db.prepare('UPDATE messages SET created_at=? WHERE id=?').run('2020-01-01T00:00:00.000Z', archivedMessage.id);
  store.setConversationArchived(project.id, archived.id, true);
  const active = store.createConversation(project.id, 'Active volume');
  const insert = store.db.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?)');
  store.db.exec('BEGIN IMMEDIATE');
  try {
    for (let index = 0; index < 2_000; index += 1) {
      insert.run(randomUUID(), active.id, 'user', `active-${index}`, null, '2021-01-01T00:00:00.000Z');
    }
    store.db.exec('COMMIT');
  } catch (error) {
    store.db.exec('ROLLBACK');
    throw error;
  }
  assert.deepEqual(store.searchConversationMessages(project.id, 'cap-marker')?.matches, []);
  assert.equal(store.searchConversationMessages(project.id, 'cap-marker', true)?.matches[0]?.conversationId, archived.id);
});

test('API rejects unauthenticated calls and malformed input', async () => {
  const { app, headers } = fixture();
  assert.equal((await app.request('/v1/projects')).status, 401);
  assert.equal((await app.request('/v1/projects', { headers: { authorization: 'Bearer wrong' } })).status, 401);
  assert.equal((await app.request('/v1/projects', { method: 'POST', headers, body: '{}' })).status, 400);
  assert.equal((await app.request('/v1/projects', { method: 'POST', headers, body: 'x'.repeat(1_048_577) })).status, 413);
  const response = await app.request('/v1/projects', { method: 'POST', headers, body: '{"name":"Alpha"}' });
  assert.equal(response.status, 201);
  const project = await response.json() as { id: string };
  assert.equal((await app.request(`/v1/projects/${project.id}/events?after=-1`, { headers })).status, 400);
});

test('loopback HTTP server serves authenticated project API', async () => {
  const { app } = fixture();
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  if (!server.listening) await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}`;
    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json() as { schemaVersion: number }).schemaVersion, DATABASE_SCHEMA_VERSION);
    assert.equal((await fetch(`${base}/v1/projects`)).status, 401);
    const response = await fetch(`${base}/v1/projects`, {
      method: 'POST',
      headers: { authorization: `Bearer ${testAccess}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'HTTP smoke' })
    });
    assert.equal(response.status, 201);
    assert.equal((await response.json() as { name: string }).name, 'HTTP smoke');
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('production UI assets are same-origin and cannot expose dotfiles', async () => {
  const { store } = fixture();
  const directory = mkdtempSync(join(tmpdir(), 'echa-static-'));
  try {
    mkdirSync(join(directory, 'assets'));
    writeFileSync(join(directory, 'index.html'), '<h1>ECHA</h1>');
    writeFileSync(join(directory, 'assets', 'app.js'), 'window.ready=true');
    writeFileSync(join(directory, 'assets', 'speech.wasm'), Buffer.from([0, 97, 115, 109]));
    writeFileSync(join(directory, 'local-speech-vad.worklet.js'), 'registerProcessor("echa-local-speech-vad", Processor);');
    writeFileSync(join(directory, 'theme-init.js'), 'document.documentElement.dataset.theme="dark";');
    writeFileSync(join(directory, 'private.js'), 'private build content');
    writeFileSync(join(directory, '.env'), 'secret');
    const app = createApi(store, testAccess, undefined, directory);
    const index = await app.request('/');
    assert.equal(index.status, 200);
    assert.match(await index.text(), /ECHA/);
    const policy = index.headers.get('content-security-policy') ?? '';
    assert.match(policy, /script-src 'self' 'wasm-unsafe-eval'/);
    assert.match(policy, /media-src 'self' blob:/, 'Generated browser-local audio may play from its in-memory object URL.');
    assert.match(policy, /connect-src 'self'/, 'The application still blocks cross-origin browser connections.');
    assert.ok(!policy.includes("'unsafe-eval'"), 'WASM compilation is enabled without general JavaScript eval.');
    assert.equal((await app.request('/assets/app.js')).status, 200);
    const worklet = await app.request('/local-speech-vad.worklet.js');
    assert.equal(worklet.status, 200, 'The same-origin AudioWorklet module is served by the production UI host.');
    assert.match(worklet.headers.get('content-type') ?? '', /^text\/javascript/);
    assert.match(await worklet.text(), /echa-local-speech-vad/);
    const theme = await app.request('/theme-init.js');
    assert.equal(theme.status, 200, 'The pre-paint theme script is available in production.');
    assert.match(theme.headers.get('content-type') ?? '', /^text\/javascript/);
    assert.equal(theme.headers.get('x-content-type-options'), 'nosniff');
    assert.match(await theme.text(), /dataset\.theme/);
    const wasm = await app.request('/assets/speech.wasm');
    assert.equal(wasm.status, 200);
    assert.equal(wasm.headers.get('content-type'), 'application/wasm');
    assert.equal((await app.request('/.env')).status, 404);
    assert.equal((await app.request('/private.js')).status, 404);
    assert.equal((await app.request('/assets/missing')).status, 404);
    assert.equal((await app.request('/v1/nonexistent', { headers: { authorization: `Bearer ${testAccess}` } })).status, 404);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('production UI enables only the realtime signaling endpoint when cloud voice is configured', async () => {
  const store = new Store(':memory:');
  const previousKey = process.env.ECHA_OPENAI_API_KEY, previousModel = process.env.ECHA_OPENAI_REALTIME_MODEL;
  const directory = mkdtempSync(join(tmpdir(), 'echa-csp-'));
  try {
    writeFileSync(join(directory, 'index.html'), '<h1>ECHA</h1>');
    delete process.env.ECHA_OPENAI_API_KEY; delete process.env.ECHA_OPENAI_REALTIME_MODEL;
    const app = createApi(store, testAccess, undefined, directory);
    const disabled = (await app.request('/')).headers.get('content-security-policy') ?? '';
    assert.ok(disabled.includes("connect-src 'self';"));
    const syntheticKey = randomUUID();
    process.env.ECHA_OPENAI_API_KEY = syntheticKey;
    process.env.ECHA_OPENAI_REALTIME_MODEL = 'gpt-realtime';
    const enabled = (await app.request('/')).headers.get('content-security-policy') ?? '';
    assert.ok(enabled.includes("connect-src 'self' https://api.openai.com/v1/realtime/calls;"));
    assert.ok(!enabled.includes(syntheticKey));
  } finally {
    if (previousKey === undefined) delete process.env.ECHA_OPENAI_API_KEY; else process.env.ECHA_OPENAI_API_KEY = previousKey;
    if (previousModel === undefined) delete process.env.ECHA_OPENAI_REALTIME_MODEL; else process.env.ECHA_OPENAI_REALTIME_MODEL = previousModel;
    store.close(); rmSync(directory, { recursive: true, force: true });
  }
});

test('event SSE replays project events from cursor and rejects bad cursor', async () => {
  const { store, app, headers } = fixture();
  const project = store.createProject('Stream project');
  store.createConversation(project.id, 'One');
  assert.equal((await app.request(`/v1/projects/${project.id}/events/stream?after=-1`, { headers })).status, 400);
  const controller = new AbortController();
  const response = await app.request(`/v1/projects/${project.id}/events/stream?after=1`, { headers, signal: controller.signal });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/);
  const reader = response.body!.getReader();
  try {
    const first = await reader.read();
    const chunk = new TextDecoder().decode(first.value);
    assert.match(chunk, /conversation.created/);
    assert.match(chunk, /id: 2/);
  } finally {
    controller.abort();
    await reader.cancel();
  }
});
