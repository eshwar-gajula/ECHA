import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { MAX_PROJECT_EXPORT_BYTES, Store } from '../src/storage.js';
import { Value } from 'typebox/value';
import { projectExportSchema } from '../src/privacy-contracts.js';

const token = 'project-export-test-token-00000000000000000000';
const headers = { authorization: `Bearer ${token}` };

test('project export is authenticated, scoped and excludes private lifecycle and operational data', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, token);
  try {
    const a = store.createProject('Alpha'), b = store.createProject('Beta');
    const active = store.createConversation(a.id, 'Active');
    const archived = store.createConversation(a.id, 'Archived');
    const trashed = store.createConversation(a.id, 'Trash marker');
    const temporary = store.createConversation(a.id, 'Temporary', null, true);
    const other = store.createConversation(b.id, 'Foreign marker');
    store.addMessage(a.id, active.id, 'user', 'Visible message');
    const answer = store.addMessage(a.id, active.id, 'assistant', '# Saved artifact');
    store.createProjectArtifactFromMessage(a.id, active.id, answer.id, 'export-artifact');
    store.addMessage(a.id, archived.id, 'assistant', 'Archived message');
    store.addMessage(a.id, trashed.id, 'user', 'Trash message marker');
    store.addMessage(a.id, temporary.id, 'user', 'Temporary message marker');
    store.addMessage(b.id, other.id, 'user', 'Foreign message marker');
    store.setConversationArchived(a.id, archived.id, true);
    store.deleteConversation(a.id, trashed.id);
    store.createMemory(a.id, 'Visible memory', 'private-source-path-marker');
    store.createMemory(b.id, 'Foreign memory marker', 'manual');
    store.createTask(a.id, 'Visible task');
    store.createTask(b.id, 'Foreign task marker');
    store.setProjectInstructions(a.id, 0, 'Project instructions');
    const agent = store.createPersonalAgent(a.id, { name: 'Project agent', goal: 'Review project', instructions: 'Summarize changes' });
    const foreignAgent = store.createPersonalAgent(b.id, { name: 'Foreign agent marker', goal: 'Foreign goal marker' });
    const agentTask = store.createPersonalAgentTask(a.id, agent.id, 'Agent task');
    store.createPersonalAgentTask(b.id, foreignAgent.id, 'Foreign agent task marker');
    const bytes = Buffer.from('Private attachment body');
    const attachment = store.createConversationAttachment(a.id, active.id, bytes, { name: 'notes.txt', format: 'text', byteLength: bytes.length,
      chunks: [{ index: 0, text: bytes.toString(), references: [{ kind: 'line', line: 1 }] }] }, 'upload').attachment;
    const source = store.addMessage(a.id, active.id, 'user', 'Read attachment', 'with-attachment', undefined, [attachment.id]);
    const taskSource = store.addMessage(a.id, active.id, 'user', 'Create engineering task', 'task-source');
    store.setConversationMode(a.id, active.id, 'engineering');
    const linkedTask = store.createConversationTask(a.id, active.id, taskSource.id, 'export-linked-task');
    const path = `/v1/projects/${a.id}/export`;
    assert.equal((await app.request(path)).status, 401);
    assert.equal((await app.request('/v1/projects/missing/export', { headers })).status, 404);
    const response = await app.request(path, { headers });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const data = await response.json();
    assert.equal(Value.Check(projectExportSchema, data), true, JSON.stringify([...Value.Errors(projectExportSchema, data)]));
    assert.equal(data.schemaVersion, 1);
    assert.equal(data.project.id, a.id);
    assert.equal(data.instructions.instructions, 'Project instructions');
    assert.equal(data.conversations.length, 2);
    assert.equal(data.messages.length, 5);
    assert.equal(data.artifacts.length, 1);
    assert.equal(data.artifacts[0].content, '# Saved artifact');
    assert.equal(data.artifactVersions[0].artifactId, data.artifacts[0].id);
    assert.equal(data.artifactVersions[0].content, '# Saved artifact');
    assert.equal(data.memories.length, 1);
    assert.equal(data.tasks.length, 3);
    assert.equal(data.taskLinks[0].taskId, linkedTask.id);
    assert.equal(data.taskLinks[0].messageId, taskSource.id);
    assert.equal(data.personalAgents[0].id, agent.id);
    assert.equal(data.personalAgents[0].instructions, 'Summarize changes');
    assert.equal(data.agentTaskLinks[0].taskId, agentTask.id);
    assert.equal(data.attachments[0].id, attachment.id);
    assert.equal(data.attachments[0].messageId, source.id);
    assert.equal(data.settings.repository.configured, false);
    assert.ok(data.history.length);
    const json = JSON.stringify(data);
    for (const marker of ['Foreign marker', 'Foreign message marker', 'Foreign memory marker',
      'Foreign task marker', 'Foreign agent marker', 'Foreign goal marker', 'Foreign agent task marker', 'Private attachment body',
      'Trash message marker', 'Temporary message marker', 'private-source-path-marker', token]) {
      assert.ok(!json.includes(marker), marker);
    }
  } finally { app.dispose(); store.close(); }
});

test('oversize export fails explicitly without returning partial data', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, token);
  try {
    const project = store.createProject('Large');
    const conversation = store.createConversation(project.id, 'Large');
    store.addMessage(project.id, conversation.id, 'user', 'x'.repeat(MAX_PROJECT_EXPORT_BYTES + 1));
    const response = await app.request(`/v1/projects/${project.id}/export`, { headers });
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), { error: 'PROJECT_EXPORT_TOO_LARGE' });
  } finally { app.dispose(); store.close(); }
});

test('portable export refuses a pasted gateway credential', async () => {
  const store = new Store(':memory:'), app = createApi(store, token);
  try {
    const project = store.createProject('Private');
    store.createPersonalAgent(project.id, { name: 'Agent', goal: `Review ${token}` });
    const response = await app.request(`/v1/projects/${project.id}/export`, { headers });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: 'PROJECT_EXPORT_CONTAINS_GATEWAY_CREDENTIAL' });
  } finally { app.dispose(); store.close(); }
});
