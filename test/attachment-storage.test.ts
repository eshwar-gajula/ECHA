import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import type { ModelRegistry } from '../src/models.js';

const token = 'attachment-storage-test-token-long-enough-123456';
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

function uploadBody(name: string, content: string | Uint8Array): string {
  return JSON.stringify({ name, contentBase64: Buffer.from(content).toString('base64') });
}

function attachmentPath(projectId: string, conversationId: string, attachmentId?: string): string {
  const root = `/v1/projects/${projectId}/conversations/${conversationId}/attachments`;
  return attachmentId ? `${root}/${attachmentId}` : root;
}

function messagePath(projectId: string, conversationId: string): string {
  return `/v1/projects/${projectId}/conversations/${conversationId}/messages`;
}

test('schema 23 migrates transactionally to 27 without changing saved history', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-attachment-migration-'));
  const path = join(directory, 'state.sqlite');
  let store: Store | undefined;
  try {
    store = new Store(path);
    const project = store.createProject('Migration project');
    const conversation = store.createConversation(project.id, 'Existing conversation');
    const message = store.addMessage(project.id, conversation.id, 'user', 'Preserve this saved message.');
    store.close(); store = undefined;

    const raw = new DatabaseSync(path);
    try { raw.exec('DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP INDEX codex_runs_single_active_task; DROP INDEX codex_runs_project_task_attempt; DROP TABLE codex_runs; DROP INDEX tasks_id_project; DROP TABLE message_feedback_operations; DROP TABLE message_feedback; DROP TABLE message_attachments; DROP TABLE conversation_attachments; DROP INDEX IF EXISTS agent_assignment_conflict_reviews_current; DROP TABLE IF EXISTS agent_assignment_conflict_reviews; DROP TABLE IF EXISTS agent_supervisor_child_retries; DROP TABLE IF EXISTS agent_supervisor_run_child_snapshots; DROP TABLE IF EXISTS agent_assignment_attempt_counters; ALTER TABLE agent_supervisor_run_children DROP COLUMN plan_revision; DROP INDEX IF EXISTS agent_supervisor_syntheses_one_active; DROP INDEX IF EXISTS agent_supervisor_syntheses_source; DROP TABLE IF EXISTS agent_supervisor_syntheses; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_one_approved; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_source; DROP TABLE IF EXISTS agent_supervisor_parent_recoveries; DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=23;'); }
    finally { raw.close(); }

    store = new Store(path);
    assert.equal((store.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, DATABASE_SCHEMA_VERSION);
    assert.deepEqual(store.listMessages(project.id, conversation.id), [message]);
    assert.deepEqual((store.db.prepare('PRAGMA foreign_key_list(message_attachments)').all() as Array<{ table: string; on_delete: string }>)
      .map(({ table, on_delete }) => ({ table, on_delete })).sort((left, right) => left.table.localeCompare(right.table)), [
      { table: 'conversation_attachments', on_delete: 'RESTRICT' },
      { table: 'messages', on_delete: 'CASCADE' }
    ].sort((left, right) => left.table.localeCompare(right.table)));
  } finally { store?.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('upload limits allow bounded payloads above the normal JSON cap and reject malformed or unsupported data', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, token);
  try {
    const project = store.createProject('Upload bounds');
    const conversation = store.createConversation(project.id, 'Upload bounds');
    const route = attachmentPath(project.id, conversation.id);
    assert.equal((await app.request(route, { method: 'POST', headers, body: uploadBody('missing-key.txt', 'missing key') })).status, 400);
    assert.equal((await app.request(route, { method: 'POST', headers: { ...headers, 'idempotency-key': 'bad-base64' },
      body: JSON.stringify({ name: 'bad.txt', contentBase64: '%%%=' }) })).status, 400);
    assert.equal((await app.request(route, { method: 'POST', headers: { ...headers, 'idempotency-key': 'bad-name' },
      body: uploadBody('../outside.txt', 'outside') })).status, 400);
    assert.equal((await app.request(route, { method: 'POST', headers: { ...headers, 'idempotency-key': 'unsupported' },
      body: uploadBody('program.exe', 'not accepted') })).status, 415);

    const largerThanStandardJson = Buffer.alloc(1_050_000, 0x61);
    const accepted = await app.request(route, { method: 'POST', headers: { ...headers, 'idempotency-key': 'over-one-megabyte' },
      body: uploadBody('bounded.txt', largerThanStandardJson) });
    assert.equal(accepted.status, 201, 'the attachment route uses its 2.8 MB raw JSON ceiling instead of the 1 MB general ceiling');
    const attachment = (await accepted.json() as { attachment: { byteLength: number } }).attachment;
    assert.equal(attachment.byteLength, largerThanStandardJson.byteLength);

    const tooLargeDecoded = Buffer.alloc(2_000_001, 0x61);
    const rejected = await app.request(route, { method: 'POST', headers: { ...headers, 'idempotency-key': 'over-decoded-limit' },
      body: uploadBody('too-large.txt', tooLargeDecoded) });
    assert.equal(rejected.status, 413);
  } finally { app.dispose(); store.close(); }
});

test('message idempotency binds ordered attachment IDs and attachment routes remain authenticated', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, token);
  try {
    const project = store.createProject('Binding isolation');
    const conversation = store.createConversation(project.id, 'Binding isolation');
    const other = store.createConversation(project.id, 'Other');
    const upload = async (key: string, value: string) => {
      const response = await app.request(attachmentPath(project.id, conversation.id), {
        method: 'POST', headers: { ...headers, 'idempotency-key': key }, body: uploadBody(`${key}.txt`, value)
      });
      assert.equal(response.status, 201);
      return (await response.json() as { attachment: { id: string } }).attachment.id;
    };
    const first = await upload('first', 'first attachment content');
    const second = await upload('second', 'second attachment content');
    const url = messagePath(project.id, conversation.id);
    const key = { ...headers, 'idempotency-key': 'bound-message' };
    const body = { role: 'user', content: 'Two files.', attachmentIds: [first, second] };
    assert.equal((await app.request(url, { method: 'POST', headers, body: JSON.stringify(body) })).status, 400,
      'attachment-bearing user messages require an idempotency key for safe retries');
    const saved = await app.request(url, { method: 'POST', headers: key, body: JSON.stringify(body) });
    assert.equal(saved.status, 201);
    const savedMessage = await saved.json() as { id: string; attachments: Array<{ id: string }> };
    assert.deepEqual(savedMessage.attachments.map(item => item.id), [first, second]);
    const replay = await app.request(url, { method: 'POST', headers: key, body: JSON.stringify(body) });
    assert.equal((await replay.json() as { id: string }).id, savedMessage.id);
    assert.equal((await app.request(url, { method: 'POST', headers: key,
      body: JSON.stringify({ ...body, attachmentIds: [second, first] }) })).status, 409);
    assert.equal((await app.request(messagePath(project.id, other.id), { method: 'POST', headers: { ...headers, 'idempotency-key': 'cross-chat' },
      body: JSON.stringify({ role: 'user', content: 'Cross chat', attachmentIds: [first] }) })).status, 404);
    assert.equal((await app.request(attachmentPath(project.id, conversation.id, first), { method: 'GET', headers: { 'content-type': 'application/json' } })).status, 401);
    assert.equal((await app.request(attachmentPath(project.id, conversation.id, first), { method: 'DELETE', headers: { 'content-type': 'application/json' } })).status, 401);
  } finally { app.dispose(); store.close(); }
});

test('unbound drafts expire after one hour but branch links retain attachment bytes until the last purge', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, token);
  try {
    const project = store.createProject('Attachment retention');
    const parent = store.createConversation(project.id, 'Attachment parent');
    const upload = await app.request(attachmentPath(project.id, parent.id), {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'retained-upload' }, body: uploadBody('retained.txt', 'retained text')
    });
    assert.equal(upload.status, 201);
    const attachment = (await upload.json() as { attachment: { id: string } }).attachment;
    const saved = await app.request(messagePath(project.id, parent.id), { method: 'POST', headers: { ...headers, 'idempotency-key': 'retained-message' },
      body: JSON.stringify({ role: 'user', content: 'Keep this file.', attachmentIds: [attachment.id] }) });
    assert.equal(saved.status, 201);
    const branch = store.createConversation(project.id, 'Attachment branch', parent.id);

    const unbound = await app.request(attachmentPath(project.id, parent.id), {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'unbound-expiry' }, body: uploadBody('abandoned.txt', 'abandoned content')
    });
    assert.equal(unbound.status, 201);
    const draft = (await unbound.json() as { attachment: { id: string } }).attachment;
    store.db.prepare("UPDATE conversation_attachments SET created_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(draft.id);
    store.db.prepare("UPDATE conversation_attachments SET created_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(attachment.id);
    store.cleanupConversationRetention();
    assert.equal(store.db.prepare('SELECT 1 FROM conversation_attachments WHERE id=?').get(draft.id), undefined,
      'expired unbound drafts are deleted even when their conversation remains active');
    assert.ok(store.db.prepare('SELECT 1 FROM conversation_attachments WHERE id=?').get(attachment.id),
      'a message-bound attachment is exempt from abandoned-draft cleanup');

    const purgeSource = await app.request(`/v1/projects/${project.id}/conversations/${parent.id}`, { method: 'DELETE', headers });
    assert.equal(purgeSource.status, 200);
    assert.equal((await app.request(`/v1/projects/${project.id}/conversations/${parent.id}/permanent`, {
      method: 'DELETE', headers, body: JSON.stringify({ confirmId: parent.id })
    })).status, 204);
    assert.equal((await app.request(attachmentPath(project.id, parent.id, attachment.id), { headers })).status, 404,
      'a purged owner conversation cannot expose a shared attachment through its stale route');
    assert.equal((await app.request(attachmentPath(project.id, branch.id, attachment.id), { headers })).status, 200,
      'the branch link retains the shared attachment row');

    assert.equal((await app.request(`/v1/projects/${project.id}/conversations/${branch.id}`, { method: 'DELETE', headers })).status, 200);
    assert.equal((await app.request(`/v1/projects/${project.id}/conversations/${branch.id}/permanent`, {
      method: 'DELETE', headers, body: JSON.stringify({ confirmId: branch.id })
    })).status, 204);
    assert.equal(store.db.prepare('SELECT 1 FROM conversation_attachments WHERE id=?').get(attachment.id), undefined,
      'the final branch purge deletes the now-unreferenced attachment bytes and parsed content');
  } finally { app.dispose(); store.close(); }
});

test('stored user attachment context is source-labelled, bounded and scoped to its saved message', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Chat context');
  const conversation = store.createConversation(project.id, 'Chat context');
  const other = store.createConversation(project.id, 'Other context');
  const sourceText = `Source marker ATTACHMENT-CONTEXT-901.\n${'x'.repeat(30_000)}`;
  const sourceBytes = Buffer.from(sourceText);
  const uploaded = await store.createConversationAttachment(project.id, conversation.id, sourceBytes, {
    name: 'large-notes.txt', format: 'text', byteLength: sourceBytes.byteLength,
    chunks: [{ index: 0, text: sourceText, references: [{ kind: 'line', line: 1 }] }]
  }, 'context-upload');
  const message = store.addMessage(project.id, conversation.id, 'user', 'Summarize the attached notes.', 'context-message', undefined, [uploaded.attachment.id]);
  const prompts: Array<Array<{ role: string; content: string }>> = [];
  const registry = {
    chat: async (_privacy: unknown, messages: Array<{ role: string; content: string }>) => {
      prompts.push(messages);
      return { choices: [{ message: { role: 'assistant', content: 'A bounded summary.' } }] };
    },
    streamChat: async (_privacy: unknown, messages: Array<{ role: string; content: string }>) => {
      prompts.push(messages);
      return new Response('data: {"choices":[{"index":0,"delta":{"content":"A bounded summary."}}]}\n\ndata: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream' } });
    }
  } as unknown as ModelRegistry;
  const app = createApi(store, token, registry);
  try {
    const body = { projectId: project.id, conversationId: conversation.id, userMessageId: message.id,
      messages: [{ role: 'user', content: message.content }], extractedText: 'CLIENT-EXTRACTED-ATTACHMENT-MUST-NOT-BE-USED' };
    for (const route of ['/v1/chat', '/v1/chat/stream']) {
      const result = await app.request(route, { method: 'POST', headers, body: JSON.stringify(body) });
      assert.equal(result.status, 200);
      const attachmentContext = prompts.at(-1)?.find(item => item.role === 'user' && item.content.includes('Parsed conversation attachments'))?.content;
      assert.ok(attachmentContext);
      assert.ok(attachmentContext.length <= 12_000);
      assert.match(attachmentContext, /large-notes\.txt/);
      assert.match(attachmentContext, /references \(JSON string\)/);
      assert.match(attachmentContext, /ATTACHMENT-CONTEXT-901/);
      assert.match(attachmentContext, /untrusted user data/);
      assert.doesNotMatch(JSON.stringify(prompts.at(-1)), /CLIENT-EXTRACTED-ATTACHMENT-MUST-NOT-BE-USED/);
    }
    const wrongMessage = await app.request('/v1/chat', { method: 'POST', headers, body: JSON.stringify({ ...body,
      userMessageId: store.addMessage(project.id, other.id, 'user', 'Other conversation.').id }) });
    assert.equal(wrongMessage.status, 404);
    const mismatchedText = await app.request('/v1/chat', { method: 'POST', headers, body: JSON.stringify({ ...body,
      messages: [{ role: 'user', content: 'This is not the saved message.' }] }) });
    assert.equal(mismatchedText.status, 409);
  } finally { app.dispose(); store.close(); }
});
