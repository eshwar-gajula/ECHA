import { randomUUID } from 'node:crypto';
import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import type { ModelRegistry } from '../src/models.js';

const token = randomUUID();
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

function setup() {
  const store = new Store(':memory:');
  const app = createApi(store, token);
  return { store, app, close: () => { app.dispose(); store.close(); } };
}

test('temporary conversations are isolated, never capture or retrieve saved memories, and purge on delete', async () => {
  const { store, app, close } = setup();
  try {
    const project = store.createProject('Temporary privacy');
    store.setMemorySettings(project.id, { autoCaptureEnabled: true, retentionDays: 90 });
    store.createMemory(project.id, 'The private marker is ALPHA-SECRET.', 'user-note');
    const response = await app.request(`/v1/projects/${project.id}/conversations`, {
      method: 'POST', headers, body: JSON.stringify({ title: 'Sensitive title', parentId: null, temporary: true })
    });
    assert.equal(response.status, 201);
    const conversation = await response.json() as { id: string; title: string; isTemporary: boolean; expiresAt: string | null };
    assert.equal(conversation.title, 'Temporary chat');
    assert.equal(conversation.isTemporary, true);
    assert.ok(conversation.expiresAt && Date.parse(conversation.expiresAt) > Date.now());
    assert.ok(Date.parse(conversation.expiresAt!) <= Date.now() + 24 * 60 * 60_000 + 1000);
    assert.equal(JSON.stringify(store.events(project.id)).includes('Sensitive title'), false);

    const messageResponse = await app.request(`/v1/projects/${project.id}/conversations/${conversation.id}/messages`, {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'temporary-user-turn' },
      body: JSON.stringify({ role: 'user', content: 'Ask using ALPHA-SECRET.' })
    });
    assert.equal(messageResponse.status, 201);
    assert.equal(Number((store.db.prepare('SELECT COUNT(*) AS count FROM memory_capture_jobs WHERE conversation_id=?').get(conversation.id) as { count: number }).count), 0);
    assert.equal(store.listConversations(project.id).some(item => item.id === conversation.id), false);
    assert.equal(store.listConversations(project.id, 'temporary').some(item => item.id === conversation.id), true);
    assert.equal(store.searchConversationMessages(project.id, 'ALPHA-SECRET')?.matches.length, 0);
    assert.equal(store.searchConversationMessages(project.id, 'ALPHA-SECRET', 'temporary')?.matches.length, 1);
    assert.equal(store.listMessages(project.id, conversation.id)?.length, 1);

    let captured: Array<{ role: string; content: string }>[] = [];
    const registry = {
      chat: async (_privacy: unknown, messages: Array<{ role: string; content: string }>) => {
        captured.push(messages);
        return { choices: [{ message: { role: 'assistant', content: 'ok' } }] };
      },
      streamChat: async (_privacy: unknown, messages: Array<{ role: string; content: string }>) => {
        captured.push(messages);
        return new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
      }
    } as unknown as ModelRegistry;
    app.dispose();
    const chatApp = createApi(store, token, registry);
    try {
      const chat = await chatApp.request('/v1/chat', { method: 'POST', headers, body: JSON.stringify({
        projectId: project.id, conversationId: conversation.id,
        messages: [{ role: 'user', content: 'Tell me what marker is saved.' }]
      }) });
      assert.equal(chat.status, 200);
      assert.equal(captured.at(-1)?.some(message => message.content.includes('ALPHA-SECRET')), false);
      assert.equal(captured.at(-1)?.some(message => message.content.includes('untrusted reference material')), true);
      const persistent = store.createConversation(project.id, 'Persistent chat');
      const persistentChat = await chatApp.request('/v1/chat', { method: 'POST', headers, body: JSON.stringify({
        projectId: project.id, conversationId: persistent.id,
        messages: [{ role: 'user', content: 'What marker is saved?' }]
      }) });
      assert.equal(persistentChat.status, 200);
      assert.equal(captured.at(-1)?.some(message => message.role === 'user' && message.content.includes('ALPHA-SECRET')), true,
        'eligible persistent chats receive server-retrieved project memories');
      const stream = await chatApp.request('/v1/chat/stream', { method: 'POST', headers, body: JSON.stringify({
        projectId: project.id, conversationId: conversation.id,
        messages: [{ role: 'user', content: 'Ask streaming.' }]
      }) });
      assert.equal(stream.status, 200);
      assert.equal(captured.at(-1)?.some(message => message.content.includes('ALPHA-SECRET')), false);
      assert.equal((await chatApp.request('/v1/chat', { method: 'POST', headers, body: JSON.stringify({
        projectId: project.id, messages: [{ role: 'user', content: 'Missing scope pair.' }]
      }) })).status, 400);
      assert.equal((await chatApp.request('/v1/chat', { method: 'POST', headers, body: JSON.stringify({
        projectId: project.id, conversationId: 'foreign-id', messages: [{ role: 'user', content: 'Foreign.' }]
      }) })).status, 404);
    } finally { chatApp.dispose(); }

    const deleteResponse = await app.request(`/v1/projects/${project.id}/conversations/${conversation.id}`, { method: 'DELETE', headers });
    assert.equal(deleteResponse.status, 204);
    assert.equal(store.getConversation(project.id, conversation.id), undefined);
    assert.equal((await app.request(`/v1/projects/${project.id}/conversations/${conversation.id}/undelete`, { method: 'POST', headers })).status, 404);
    assert.equal(store.listMemories(project.id)?.some(memory => memory.content.includes('ALPHA-SECRET')), true, 'manual project note is independent from the temporary chat');
  } finally { close(); }
});

test('trash removes only source-derived automatic memories, preserves independent branches and unrelated event IDs', async () => {
  const { store, app, close } = setup();
  try {
    const project = store.createProject('Trash semantics');
    const parent = store.createConversation(project.id, 'Source secret title');
    const source = store.addMessage(project.id, parent.id, 'user', 'Source private transcript');
    const child = store.createConversation(project.id, 'Independent branch', parent.id);
    store.addMessage(project.id, child.id, 'user', 'Copied independent branch transcript');
    store.createMemory(project.id, 'Manual note survives source cleanup.', 'user-note');
    store.db.prepare(`INSERT INTO memories(id,project_id,content,source,created_at,updated_at,memory_type,confidence,source_message_id,normalized_key,supersedes_id,superseded_by,expires_at)
      VALUES(?,?,?,?,?,?,'fact',0.9,?,'source-fact',NULL,NULL,NULL)`).run(
      'auto-memory-id', project.id, 'Auto source-derived secret', 'automatic:fact', new Date().toISOString(), new Date().toISOString(), source.id
    );
    store.db.prepare('INSERT INTO events(id,scope_id,type,payload,created_at) VALUES(?,?,?,?,?)')
      .run('unrelated-event-id', project.id, 'task.created', JSON.stringify({ id: parent.id, objective: 'Preserve even on UUID collision' }), new Date().toISOString());

    const route = `/v1/projects/${project.id}/conversations/${parent.id}`;
    const trashed = await app.request(route, { method: 'DELETE', headers });
    assert.equal(trashed.status, 200);
    const deletedAt = (await trashed.json() as { deletedAt: string | null }).deletedAt;
    assert.ok(deletedAt);
    assert.equal((await app.request(`/v1/projects/${project.id}/conversations` , { headers })).status, 200);
    assert.equal(store.listConversations(project.id).some(item => item.id === parent.id), false);
    assert.equal(store.listConversations(project.id, 'trash').some(item => item.id === parent.id), true);
    assert.equal(store.listMessages(project.id, parent.id), undefined);
    assert.deepEqual(store.searchConversationMessages(project.id, 'Source private transcript')?.matches.map(match => match.conversationId), [child.id],
      'the independent child copy remains searchable in active history');
    assert.deepEqual(store.searchConversationMessages(project.id, 'Source private transcript', 'trash')?.matches.map(match => match.conversationId), [parent.id]);
    assert.equal(store.listMemories(project.id)?.some(memory => memory.id === 'auto-memory-id'), false);
    assert.equal(store.listMemories(project.id)?.some(memory => memory.source === 'user-note' && memory.content.includes('survives')), true);
    assert.equal(store.listMessages(project.id, child.id)?.some(message => message.content === 'Copied independent branch transcript'), true);
    assert.equal(store.listMessages(project.id, child.id)?.some(message => message.content === 'Source private transcript'), true,
      'the child keeps its independent copy of the source turn');
    const survivingTask = store.db.prepare("SELECT payload FROM events WHERE id='unrelated-event-id' AND type='task.created'").get() as { payload: string } | undefined;
    assert.ok(survivingTask);
    assert.match(survivingTask.payload, /Preserve even on UUID collision/);
    const lifecycleEvents = store.events(project.id).filter(event => event.type.startsWith('conversation.') || event.type === 'message.created');
    assert.equal(JSON.stringify(lifecycleEvents).includes('Source private transcript'), false);
    assert.equal(JSON.stringify(lifecycleEvents).includes('Source secret title'), false);

    const restored = await app.request(`${route}/undelete`, { method: 'POST', headers });
    assert.equal(restored.status, 200);
    assert.equal((await restored.json() as { deletedAt: string | null }).deletedAt, null);
    assert.equal(store.listMessages(project.id, parent.id)?.length, 1);
    assert.equal(store.listMemories(project.id)?.some(memory => memory.id === 'auto-memory-id'), false, 'source memory must not reappear after restore');
    assert.equal((await app.request(`${route}/permanent`, { method: 'DELETE', headers, body: JSON.stringify({ confirmId: parent.id }) })).status, 409);
    assert.equal((await app.request(`/v1/projects/${project.id}/conversations/${parent.id}/messages`, { method: 'POST', headers, body: JSON.stringify({ role: 'user', content: 'works after restore' }) })).status, 201);
  } finally { close(); }
});

test('linked engineering conversations remain in trash without orphaning task data during explicit or scheduled purge', async () => {
  const { store, app, close } = setup();
  try {
    const project = store.createProject('Linked retention'), other = store.createProject('Other');
    const linked = store.createConversation(project.id, 'Engineering', null, false, 'engineering');
    const message = store.addMessage(project.id, linked.id, 'user', 'Private task objective');
    const task = store.createConversationTask(project.id, linked.id, message.id, 'linked');
    const unlinked = store.createConversation(project.id, 'Unlinked');
    store.addMessage(project.id, unlinked.id, 'user', 'Independent message');
    store.deleteConversation(project.id, linked.id);
    store.deleteConversation(project.id, unlinked.id);
    const path = `/v1/projects/${project.id}/conversations/${linked.id}/permanent`;
    const request = { method: 'DELETE', headers, body: JSON.stringify({ confirmId: linked.id }) };
    assert.equal((await app.request(path.replace(project.id, other.id), request)).status, 404);
    const response = await app.request(path, request);
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: 'CONVERSATION_HAS_LINKED_TASKS' });
    store.db.prepare('UPDATE conversations SET deleted_at=? WHERE id IN (?,?)').run('2000-01-01T00:00:00.000Z', linked.id, unlinked.id);
    assert.equal(store.cleanupConversationRetention(10), 1);
    assert.equal(store.getConversation(project.id, unlinked.id), undefined);
    assert.ok(store.getConversation(project.id, linked.id)?.deletedAt);
    assert.equal(store.getTask(project.id, task.id)?.sourceMessageId, message.id);
    assert.equal(store.exportProject(project.id)?.tasks.some(item => item.id === task.id), false);
    assert.equal(store.cleanupConversationRetention(10), 0);
    store.undeleteConversation(project.id, linked.id);
    assert.equal(store.getTask(project.id, task.id)?.conversationId, linked.id);
  } finally { close(); }
});

test('reviewed purge deletes only a never-run cancelled task and its source, with scoped revision checks', async () => {
  const { store, app, close } = setup();
  try {
    const project = store.createProject('Reviewed purge'), other = store.createProject('Other');
    const conversation = store.createConversation(project.id, 'Engineering', null, false, 'engineering');
    const message = store.addMessage(project.id, conversation.id, 'user', 'Private task objective');
    const task = store.createConversationTask(project.id, conversation.id, message.id, 'reviewed');
    const independent = store.createTask(project.id, 'Independent user task');
    store.deleteConversation(project.id, conversation.id);
    const route = `/v1/projects/${project.id}/conversations/${conversation.id}`;
    const review = () => app.request(`${route}/purge-review`, { headers });
    assert.equal((await app.request(`${route.replace(project.id, other.id)}/purge-review`, { headers })).status, 404);
    assert.equal((await app.request(`${route}/purge-review`)).status, 401);
    assert.equal((await (await review()).json() as { reason: string }).reason, 'cancel-first');
    const cancelled = store.transitionTask(project.id, task.id, task.revision, 'cancelled');
    const eligible = await (await review()).json() as { eligible: boolean; task: { id: string; revision: number } };
    assert.equal(eligible.eligible, true);
    assert.equal(eligible.task.id, task.id);
    const purge = (revision: number) => app.request(`${route}/permanent`, { method: 'DELETE', headers,
      body: JSON.stringify({ confirmId: conversation.id, linkedTask: { id: task.id, revision } }) });
    assert.equal((await purge(cancelled.revision + 1)).status, 409);
    assert.ok(store.getTask(project.id, task.id));
    assert.equal((await purge(cancelled.revision)).status, 204);
    assert.equal(store.getTask(project.id, task.id), undefined);
    assert.equal(store.getConversation(project.id, conversation.id), undefined);
    assert.ok(store.getTask(project.id, independent.id));
    assert.equal(JSON.stringify(store.events(project.id)).includes(task.id), false);
    assert.equal((await purge(cancelled.revision)).status, 204, 'retry remains idempotent');
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { close(); }
});

test('reviewed purge rejects execution evidence and rolls back task removal if conversation purge fails', () => {
  const { store, close } = setup();
  try {
    const project = store.createProject('Purge safety');
    const make = (key: string) => {
      const conversation = store.createConversation(project.id, key, null, false, 'engineering');
      const message = store.addMessage(project.id, conversation.id, 'user', key);
      const task = store.createConversationTask(project.id, conversation.id, message.id, key);
      store.transitionTask(project.id, task.id, task.revision, 'cancelled');
      store.deleteConversation(project.id, conversation.id);
      return { conversation, task };
    };
    const first = make('evidence'), second = make('rollback');
    store.db.prepare(`INSERT INTO task_run_leases(task_id,project_id,owner_id,lease_id,expires_at,updated_at) VALUES(?,?,?,?,?,?)`)
      .run(first.task.id, project.id, 'owner', 'lease', '2099-01-01T00:00:00.000Z', new Date().toISOString());
    assert.equal(store.conversationPurgeReview(project.id, first.conversation.id)?.reason, 'dependent-records');
    assert.equal(store.permanentlyDeleteConversation(project.id, first.conversation.id, first.conversation.id, { id: first.task.id, revision: 1 }), 'review-conflict');
    store.db.exec(`CREATE TRIGGER fail_reviewed_purge BEFORE DELETE ON conversations BEGIN SELECT RAISE(ABORT,'purge failure'); END`);
    assert.throws(() => store.permanentlyDeleteConversation(project.id, second.conversation.id, second.conversation.id, { id: second.task.id, revision: 1 }), /purge failure/u);
    assert.ok(store.getTask(project.id, second.task.id));
    assert.ok(store.getConversation(project.id, second.conversation.id));
    assert.ok(store.events(project.id).some(event => event.type === 'task.created' && JSON.stringify(event.payload).includes(second.task.id)));
  } finally { close(); }
});

test('reviewed purge accepts terminal lifecycle-only tasks and rejects missing or foreign history', () => {
  const { store, close } = setup();
  try {
    const project = store.createProject('Terminal retention');
    const make = (key: string) => {
      const conversation = store.createConversation(project.id, key, null, false, 'engineering');
      const message = store.addMessage(project.id, conversation.id, 'user', key);
      const task = store.createConversationTask(project.id, conversation.id, message.id, key);
      const running = store.transitionTask(project.id, task.id, 0, 'running');
      store.deleteConversation(project.id, conversation.id);
      return { conversation, task: running };
    };
    const first = make('failed task');
    const failed = store.transitionTask(project.id, first.task.id, first.task.revision, 'failed', 'Failure evidence');
    const review = store.conversationPurgeReview(project.id, first.conversation.id)!;
    assert.equal(review.eligible, true);
    assert.equal(review.task?.evidence, 'Failure evidence');
    assert.equal(store.permanentlyDeleteConversation(project.id, first.conversation.id, first.conversation.id, { id: failed.id, revision: failed.revision }), 'purged');
    assert.equal(store.getTask(project.id, failed.id), undefined);
    const second = make('cancelled task');
    const cancelled = store.transitionTask(project.id, second.task.id, second.task.revision, 'cancelled');
    store.db.prepare('INSERT INTO events(id,scope_id,type,payload,created_at) VALUES(?,?,?,?,?)').run(
      'unexpected-event', project.id, 'tool.executed', JSON.stringify({ taskId: cancelled.id }), new Date().toISOString());
    assert.equal(store.conversationPurgeReview(project.id, second.conversation.id)?.reason, 'unexpected-history');
    store.db.prepare("DELETE FROM events WHERE id='unexpected-event'").run();
    store.db.prepare("DELETE FROM events WHERE scope_id=? AND type='task.transitioned' AND json_extract(payload,'$.id')=? AND json_extract(payload,'$.revision')=1")
      .run(project.id, cancelled.id);
    assert.equal(store.conversationPurgeReview(project.id, second.conversation.id)?.reason, 'unexpected-history');
    assert.equal(store.permanentlyDeleteConversation(project.id, second.conversation.id, second.conversation.id, { id: cancelled.id, revision: cancelled.revision }), 'review-conflict');
    assert.ok(store.getTask(project.id, cancelled.id));
  } finally { close(); }
});

test('scheduled conversation purge rolls back the entire batch if a deletion fails', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Atomic retention');
    const first = store.createConversation(project.id, 'First');
    const second = store.createConversation(project.id, 'Fail retention');
    store.addMessage(project.id, first.id, 'user', 'First private message');
    store.deleteConversation(project.id, first.id);
    store.deleteConversation(project.id, second.id);
    store.db.prepare('UPDATE conversations SET deleted_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z', first.id);
    store.db.prepare('UPDATE conversations SET deleted_at=? WHERE id=?').run('2000-01-02T00:00:00.000Z', second.id);
    store.db.exec(`CREATE TRIGGER fail_retention BEFORE DELETE ON conversations WHEN OLD.title='Fail retention'
      BEGIN SELECT RAISE(ABORT,'retention test failure'); END`);
    assert.throws(() => store.cleanupConversationRetention(10), /retention test failure/u);
    assert.ok(store.getConversation(project.id, first.id));
    assert.ok(store.getConversation(project.id, second.id));
    assert.equal(store.db.prepare('SELECT COUNT(*) AS count FROM messages WHERE conversation_id=?').get(first.id)?.count, 1);
    assert.equal(store.events(project.id).some(event => event.type === 'conversation.purged'), false);
    store.db.exec('DROP TRIGGER fail_retention');
    assert.equal(store.cleanupConversationRetention(10), 2);
  } finally { store.close(); }
});

test('confirmed permanent purge is scoped, idempotent, and preserves independent branch transcripts', async () => {
  const { store, app, close } = setup();
  try {
    const project = store.createProject('Purge scope');
    const foreignProject = store.createProject('Foreign project');
    const parent = store.createConversation(project.id, 'Parent secret title');
    const sourceMessage = store.addMessage(project.id, parent.id, 'user', 'Parent transcript secret');
    const child = store.createConversation(project.id, 'Child copy', parent.id);
    store.addMessage(project.id, child.id, 'user', 'Independent child copy');
    const route = `/v1/projects/${project.id}/conversations/${parent.id}`;
    const foreignRoute = `/v1/projects/${foreignProject.id}/conversations/${parent.id}`;
    assert.equal((await app.request(route, { method: 'DELETE', headers })).status, 200);
    assert.equal((await app.request(`${route}/permanent`, { method: 'DELETE', headers, body: JSON.stringify({ confirmId: 'wrong' }) })).status, 400);
    assert.equal((await app.request(`${foreignRoute}/permanent`, { method: 'DELETE', headers, body: JSON.stringify({ confirmId: parent.id }) })).status, 404);
    const purged = await app.request(`${route}/permanent`, { method: 'DELETE', headers, body: JSON.stringify({ confirmId: parent.id }) });
    assert.equal(purged.status, 204);
    assert.equal((await app.request(`${route}/permanent`, { method: 'DELETE', headers, body: JSON.stringify({ confirmId: parent.id }) })).status, 204);
    assert.equal(store.getConversation(project.id, parent.id), undefined);
    assert.equal(store.listMessages(project.id, parent.id), undefined);
    assert.equal(store.listMessages(project.id, child.id)?.some(message => message.content === 'Independent child copy'), true);
    assert.equal(store.listMessages(project.id, child.id)?.some(message => message.content === 'Parent transcript secret'), true,
      'independent child history retains its own copy after source purge');
    const events = store.events(project.id);
    assert.equal(events.filter(event => event.type === 'conversation.purged' && JSON.stringify(event.payload) === JSON.stringify({ id: parent.id })).length, 1);
    assert.equal(JSON.stringify(events).includes('Parent transcript secret'), false);
    assert.equal(JSON.stringify(events).includes('Parent secret title'), false);
    assert.equal((store.db.prepare("SELECT 1 FROM messages WHERE id=?").get(sourceMessage.id)), undefined);
  } finally { close(); }
});

test('restoring a trashed archived conversation returns it to the Archived view', async () => {
  const { store, app, close } = setup();
  try {
    const project = store.createProject('Archived trash restore');
    const conversation = store.createConversation(project.id, 'Archived before Trash');
    store.addMessage(project.id, conversation.id, 'user', 'Keep the archived state');
    const route = `/v1/projects/${project.id}/conversations/${conversation.id}`;
    const archived = await app.request(`${route}/archive`, { method: 'POST', headers });
    assert.equal(archived.status, 200);
    const archivedAt = (await archived.json() as { archivedAt: string | null }).archivedAt;
    assert.ok(archivedAt);

    const trashed = await app.request(route, { method: 'DELETE', headers });
    assert.equal(trashed.status, 200);
    assert.equal(store.listConversations(project.id, 'trash').some(item => item.id === conversation.id), true);
    assert.equal(store.listConversations(project.id, 'archived').some(item => item.id === conversation.id), false);

    const restored = await app.request(`${route}/undelete`, { method: 'POST', headers });
    assert.equal(restored.status, 200);
    const restoredConversation = await restored.json() as { archivedAt: string | null; deletedAt: string | null };
    assert.equal(restoredConversation.archivedAt, archivedAt);
    assert.equal(restoredConversation.deletedAt, null);
    assert.equal(store.listConversations(project.id, 'active').some(item => item.id === conversation.id), false);
    assert.equal(store.listConversations(project.id, 'archived').some(item => item.id === conversation.id), true);
  } finally { close(); }
});

test('expired temporary rows are bounded, cleaned and no longer readable or searchable', () => {
  const { store, close } = setup();
  try {
    const project = store.createProject('Retention');
    const temporary = store.createConversation(project.id, 'ignored title', null, true);
    store.addMessage(project.id, temporary.id, 'user', 'expired marker');
    store.db.prepare('UPDATE conversations SET expires_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z', temporary.id);
    assert.equal(store.searchConversationMessages(project.id, 'expired marker', 'temporary')?.matches.length, 0);
    assert.equal(store.listMessages(project.id, temporary.id), undefined);
    assert.equal(store.getConversation(project.id, temporary.id), undefined);
    assert.equal(store.cleanupConversationRetention(1000), 0, 'the preceding read already runs bounded expiry cleanup');
  } finally { close(); }
});

test('schema 21 to 27 migration preserves populated conversations and related rows across restart', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-conversation-v22-'));
  const path = join(directory, 'state.sqlite');
  let store: Store | undefined;
  try {
    store = new Store(path);
    const project = store.createProject('Migrated project');
    store.setMemorySettings(project.id, { autoCaptureEnabled: true, retentionDays: 90 });
    const parent = store.createConversation(project.id, 'Parent');
    const message = store.addMessage(project.id, parent.id, 'user', 'Preserved transcript');
    const child = store.createConversation(project.id, 'Child', parent.id);
    store.addMessage(project.id, child.id, 'assistant', 'Preserved branch reply');
    store.createMemory(project.id, 'Preserved manual memory', 'user-note');
    store.close(); store = undefined;

    const raw = new Store(path);
    try {
      raw.db.exec(`DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP INDEX codex_runs_single_active_task;
        DROP INDEX codex_runs_project_task_attempt;
        DROP TABLE codex_runs;
        DROP INDEX tasks_id_project;
        DROP TABLE message_feedback_operations;
        DROP TABLE message_feedback;
        DROP TABLE message_attachments;
        DROP TABLE conversation_attachments;
        DROP INDEX conversations_temporary_expiry;
        DROP TABLE message_citations;
        DROP INDEX conversations_project_lifecycle;
        DROP TRIGGER IF EXISTS active_message_search_message_insert; DROP TRIGGER IF EXISTS active_message_search_message_update; DROP TRIGGER IF EXISTS active_message_search_conversation_update; DROP TRIGGER IF EXISTS active_message_search_insert; DROP TRIGGER IF EXISTS active_message_search_delete; DROP TABLE IF EXISTS active_message_search_fts; DROP TABLE IF EXISTS active_message_search_documents; ALTER TABLE conversations DROP COLUMN expires_at;
        ALTER TABLE conversations DROP COLUMN is_temporary;
        ALTER TABLE conversations DROP COLUMN deleted_at;
        DROP INDEX IF EXISTS agent_assignment_conflict_reviews_current; DROP TABLE IF EXISTS agent_assignment_conflict_reviews; DROP TABLE IF EXISTS agent_supervisor_child_retries; DROP TABLE IF EXISTS agent_supervisor_run_child_snapshots; DROP TABLE IF EXISTS agent_assignment_attempt_counters; ALTER TABLE agent_supervisor_run_children DROP COLUMN plan_revision; DROP INDEX IF EXISTS agent_supervisor_syntheses_one_active; DROP INDEX IF EXISTS agent_supervisor_syntheses_source; DROP TABLE IF EXISTS agent_supervisor_syntheses; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_one_approved; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_source; DROP TABLE IF EXISTS agent_supervisor_parent_recoveries; DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=21;`);
    } finally { raw.close(); }

    store = new Store(path);
    assert.equal((store.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, DATABASE_SCHEMA_VERSION);
    assert.deepEqual(store.listMessages(project.id, parent.id)?.map(row => row.content), ['Preserved transcript']);
    assert.equal(store.getConversation(project.id, child.id)?.parentId, parent.id);
    assert.equal(store.getConversation(project.id, parent.id)?.isTemporary, false);
    assert.equal(store.getConversation(project.id, parent.id)?.deletedAt, null);
    assert.equal(store.listMemories(project.id)?.some(item => item.source === 'user-note'), true);
    assert.equal(store.events(project.id).some(event => event.type === 'message.created' && (event.payload as { id?: string }).id === message.id), true);
    store.close(); store = new Store(path);
    assert.equal(store.listMessages(project.id, child.id)?.some(row => row.content === 'Preserved branch reply'), true);
  } finally { store?.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('schema 22 to 27 migration adds citation, attachment, feedback and mode storage without changing message history', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-citations-v23-'));
  const path = join(directory, 'state.sqlite');
  let store: Store | undefined;
  try {
    store = new Store(path);
    const project = store.createProject('Migration');
    const conversation = store.createConversation(project.id, 'Existing transcript');
    const message = store.addMessage(project.id, conversation.id, 'assistant', 'Existing answer');
    store.close(); store = undefined;

    const raw = new Store(path);
    try {
      raw.db.exec('DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP INDEX codex_runs_single_active_task; DROP INDEX codex_runs_project_task_attempt; DROP TABLE codex_runs; DROP INDEX tasks_id_project; DROP TABLE message_feedback_operations; DROP TABLE message_feedback; DROP TABLE message_attachments; DROP TABLE conversation_attachments; DROP TABLE message_citations; DROP INDEX IF EXISTS agent_assignment_conflict_reviews_current; DROP TABLE IF EXISTS agent_assignment_conflict_reviews; DROP TABLE IF EXISTS agent_supervisor_child_retries; DROP TABLE IF EXISTS agent_supervisor_run_child_snapshots; DROP TABLE IF EXISTS agent_assignment_attempt_counters; ALTER TABLE agent_supervisor_run_children DROP COLUMN plan_revision; DROP INDEX IF EXISTS agent_supervisor_syntheses_one_active; DROP INDEX IF EXISTS agent_supervisor_syntheses_source; DROP TABLE IF EXISTS agent_supervisor_syntheses; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_one_approved; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_source; DROP TABLE IF EXISTS agent_supervisor_parent_recoveries; DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=22;');
    } finally { raw.close(); }

    store = new Store(path);
    assert.equal((store.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, DATABASE_SCHEMA_VERSION);
    assert.deepEqual(store.listMessages(project.id, conversation.id), [{ ...message, citations: [] }]);
    store.close(); store = new Store(path);
    assert.deepEqual(store.listMessages(project.id, conversation.id), [{ ...message, citations: [] }]);
  } finally { store?.close(); rmSync(directory, { recursive: true, force: true }); }
});
