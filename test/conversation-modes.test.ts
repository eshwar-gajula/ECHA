import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { test } from 'node:test';
import { Store } from '../src/storage.js';

test('conversation modes persist, inherit to branches, scope updates, and keep temporary chats in chat mode', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Modes');
    const otherProject = store.createProject('Other project');
    const defaultChat = store.createConversation(project.id, 'Default');
    const engineering = store.createConversation(project.id, 'Engineering', null, false, 'engineering');
    const child = store.createConversation(project.id, 'Inherited branch', engineering.id);
    const temporary = store.createConversation(project.id, 'Sensitive', null, true, 'personal-agent');

    assert.equal(defaultChat.mode, 'chat');
    assert.equal(engineering.mode, 'engineering');
    assert.equal(child.mode, 'engineering');
    assert.equal(temporary.mode, 'chat');
    assert.equal(store.getConversation(project.id, engineering.id)?.mode, 'engineering');
    assert.equal(store.listConversations(project.id).find(item => item.id === child.id)?.mode, 'engineering');
    assert.equal(store.listConversations(project.id, 'temporary').find(item => item.id === temporary.id)?.mode, 'chat');

    const changed = store.setConversationMode(project.id, engineering.id, 'research');
    assert.equal(changed?.mode, 'research');
    assert.equal(store.getConversation(project.id, child.id)?.mode, 'engineering', 'branches inherit once and then keep their own mode');
    assert.equal(store.setConversationMode(otherProject.id, engineering.id, 'chat'), undefined, 'foreign project scope cannot mutate a conversation');
    assert.throws(() => store.setConversationMode(project.id, temporary.id, 'computer'), /TEMPORARY_MODE_UNAVAILABLE/);
    assert.throws(() => store.setConversationMode(project.id, temporary.id, 'chat'), /TEMPORARY_MODE_UNAVAILABLE/);
    assert.throws(() => store.setConversationMode(project.id, engineering.id, 'invalid' as never), /INVALID_CONVERSATION_MODE/);

    store.setConversationArchived(project.id, engineering.id, true);
    assert.throws(() => store.setConversationMode(project.id, engineering.id, 'chat'), /CONVERSATION_ARCHIVED/);
  } finally { store.close(); }
});

test('edited conversation branches keep the source mode', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Edited branch mode');
    const source = store.createConversation(project.id, 'Engineering source', null, false, 'engineering');
    const message = store.addMessage(project.id, source.id, 'user', 'Original request');
    const edited = store.editUserMessage(project.id, source.id, message.id, 'Updated request', 'edit-mode-1');
    assert.equal(edited.conversation.mode, 'engineering');
    assert.equal(store.getConversation(project.id, edited.conversation.id)?.mode, 'engineering');
  } finally { store.close(); }
});

test('Engineering tasks link idempotently to saved user messages and hydrate in task reads', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Engineering tasks');
    const otherProject = store.createProject('Private scope');
    const conversation = store.createConversation(project.id, 'Build request', null, false, 'engineering');
    const userMessage = store.addMessage(project.id, conversation.id, 'user', 'Implement the requested feature.');
    const assistantMessage = store.addMessage(project.id, conversation.id, 'assistant', 'I will start now.');

    const task = store.createConversationTask(project.id, conversation.id, userMessage.id, 'engineering-message-1');
    assert.equal(task.objective, userMessage.content);
    assert.equal(task.conversationId, conversation.id);
    assert.equal(task.sourceMessageId, userMessage.id);
    assert.deepEqual(store.createConversationTask(project.id, conversation.id, userMessage.id, 'engineering-message-1'), task);
    assert.deepEqual(store.getTask(project.id, task.id), task);
    assert.deepEqual(store.listTasks(project.id).find(item => item.id === task.id), task);
    assert.equal(store.getTask(otherProject.id, task.id), undefined);
    assert.throws(() => store.createConversationTask(project.id, conversation.id, userMessage.id, 'different-key'), /IDEMPOTENCY_CONFLICT/);
    assert.throws(() => store.createConversationTask(project.id, conversation.id, assistantMessage.id, 'assistant-message'), /MESSAGE_NOT_USER/);
    assert.throws(() => store.createConversationTask(project.id, 'wrong-conversation', userMessage.id, 'wrong-scope'), /CONVERSATION_NOT_FOUND/);

    store.setConversationMode(project.id, conversation.id, 'research');
    assert.deepEqual(store.createConversationTask(project.id, conversation.id, userMessage.id, 'engineering-message-1'), task,
      'an identical retry resolves the task that was created before the mode change');
  } finally { store.close(); }
});

test('Engineering task linking rejects messages with attachments and non-Engineering conversations', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Attachment rejection');
    const conversation = store.createConversation(project.id, 'Engineering', null, false, 'engineering');
    const bytes = Buffer.from('source document');
    const attachment = store.createConversationAttachment(project.id, conversation.id, bytes, {
      name: 'source.txt', format: 'text', byteLength: bytes.byteLength,
      chunks: [{ index: 0, text: 'source document', references: [{ kind: 'line', line: 1 }] }]
    }, 'source-attachment').attachment;
    const attachedMessage = store.addMessage(project.id, conversation.id, 'user', 'Use the attached file.', 'attached-message', undefined, [attachment.id]);
    assert.throws(() => store.createConversationTask(project.id, conversation.id, attachedMessage.id, 'attached-task'), /MESSAGE_HAS_ATTACHMENTS/);

    const chat = store.createConversation(project.id, 'Ordinary chat');
    const chatMessage = store.addMessage(project.id, chat.id, 'user', 'Please implement something.');
    assert.throws(() => store.createConversationTask(project.id, chat.id, chatMessage.id, 'chat-task'), /CONVERSATION_NOT_ENGINEERING/);
  } finally { store.close(); }
});

test('exact queued task leases do not claim an older unrelated queued task', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Exact task lease');
    const older = store.createTask(project.id, 'Older queued task');
    const conversation = store.createConversation(project.id, 'Engineering', null, false, 'engineering');
    const message = store.addMessage(project.id, conversation.id, 'user', 'Run exactly this task.');
    const requested = store.createConversationTask(project.id, conversation.id, message.id, 'requested-task');

    const claim = store.claimTaskRunLease(project.id, requested.id);
    assert.equal(claim?.task.id, requested.id);
    assert.equal(claim?.task.state, 'running');
    assert.equal(store.getTask(project.id, older.id)?.state, 'queued');
    assert.equal(store.claimTaskRunLease(project.id, requested.id), undefined);
    assert.equal(store.claimTaskRunLease(store.createProject('Other scope').id, requested.id), undefined);
  } finally { store.close(); }
});

test('schema 25 migration adds the mode and task-link schema without losing conversations', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-conversation-mode-migration-'));
  const path = join(directory, 'store.sqlite');
  let current: Store | undefined;
  try {
    current = new Store(path);
    const project = current.createProject('Pre-mode project');
    const conversation = current.createConversation(project.id, 'Pre-mode conversation');
    current.addMessage(project.id, conversation.id, 'user', 'Preserved source message.');
    current.close(); current = undefined;

    const legacy = new DatabaseSync(path);
    try {
      legacy.exec('DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP INDEX codex_runs_single_active_task; DROP INDEX codex_runs_project_task_attempt; DROP TABLE codex_runs; DROP INDEX tasks_id_project; DROP TABLE conversation_tasks; DROP TRIGGER IF EXISTS active_message_search_message_insert; DROP TRIGGER IF EXISTS active_message_search_message_update; DROP TRIGGER IF EXISTS active_message_search_conversation_update; DROP TRIGGER IF EXISTS active_message_search_insert; DROP TRIGGER IF EXISTS active_message_search_delete; DROP TABLE IF EXISTS active_message_search_fts; DROP TABLE IF EXISTS active_message_search_documents; ALTER TABLE conversations DROP COLUMN mode; DROP INDEX IF EXISTS agent_assignment_conflict_reviews_current; DROP TABLE IF EXISTS agent_assignment_conflict_reviews; DROP TABLE IF EXISTS agent_supervisor_child_retries; DROP TABLE IF EXISTS agent_supervisor_run_child_snapshots; DROP TABLE IF EXISTS agent_assignment_attempt_counters; ALTER TABLE agent_supervisor_run_children DROP COLUMN plan_revision; DROP INDEX IF EXISTS agent_supervisor_syntheses_one_active; DROP INDEX IF EXISTS agent_supervisor_syntheses_source; DROP TABLE IF EXISTS agent_supervisor_syntheses; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_one_approved; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_source; DROP TABLE IF EXISTS agent_supervisor_parent_recoveries; DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=25;');
    } finally { legacy.close(); }

    current = new Store(path);
    assert.equal((current.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, DATABASE_SCHEMA_VERSION);
    assert.equal(current.getConversation(project.id, conversation.id)?.mode, 'chat');
    assert.equal(current.listMessages(project.id, conversation.id)?.[0]?.content, 'Preserved source message.');
    assert.ok(current.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='conversation_tasks'").get());
    assert.deepEqual(current.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { current?.close(); rmSync(directory, { recursive: true, force: true }); }
});
