import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Hono } from 'hono';
import { Store } from '../src/storage.js';
import { exportProjectWorkspace } from '../src/project-workspace-export.js';
import { addPersonalAgentMemory, deletePersonalAgentMemory } from '../src/personal-agent-memory.js';

test('agent note exports preserve scope and metadata never includes note text', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Export notes'), other = store.createProject('Other notes');
    const agent = store.createPersonalAgent(project.id, { name: 'Agent', goal: 'Review' });
    const foreign = store.createPersonalAgent(other.id, { name: 'Foreign', goal: 'Review' });
    const note = addPersonalAgentMemory(store.db, project.id, agent.id, { content: 'Private agent note', cloudAllowed: false })!;
    addPersonalAgentMemory(store.db, other.id, foreign.id, { content: 'Foreign private note', cloudAllowed: true });
    const full = store.exportProject(project.id)!;
    assert.equal(full.personalAgentMemory.length, 1);
    assert.equal(full.personalAgentMemory[0]?.content, 'Private agent note');
    assert.equal(full.personalAgentMemory[0]?.cloudAllowed, false);
    assert.doesNotMatch(JSON.stringify(full), /Foreign private note/u);
    const metadata = exportProjectWorkspace(store, project.id, { sections: ['personalAgentMemory'] })!;
    assert.deepEqual(metadata.personalAgentMemory?.[0], { id: note.id, agentId: agent.id, cloudAllowed: false, createdAt: note.createdAt });
    assert.doesNotMatch(JSON.stringify(metadata), /Private agent note|Foreign private note/u);
    assert.equal(exportProjectWorkspace(store, other.id, { sections: ['personalAgents'] })?.personalAgentMemory, undefined);
    assert.equal(deletePersonalAgentMemory(store.db, other.id, agent.id, note.id), false);
    assert.equal(deletePersonalAgentMemory(store.db, project.id, agent.id, note.id), true);
    assert.equal(store.exportProject(project.id)?.personalAgentMemory.length, 0);
    assert.equal(exportProjectWorkspace(store, project.id, { sections: ['personalAgentMemory'] })?.personalAgentMemory?.length, 0);
    assert.equal(store.exportProject(other.id)?.personalAgentMemory.length, 1);
  } finally { store.close(); }
});

test('workspace task metadata follows conversation trash and restore without leaking other projects', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Task privacy'), other = store.createProject('Other workspace');
    const conversation = store.createConversation(project.id, 'Engineering', null, false, 'engineering');
    const message = store.addMessage(project.id, conversation.id, 'user', 'Private engineering request');
    const linked = store.createConversationTask(project.id, conversation.id, message.id, 'private-task');
    const independent = store.createTask(project.id, 'Independent task');
    const foreign = store.createTask(other.id, 'Foreign task');
    const ids = () => exportProjectWorkspace(store, project.id, { sections: ['tasks'] })!.tasks!.map(task => task.id);
    assert.deepEqual(new Set(ids()), new Set([linked.id, independent.id]));
    assert.ok(!ids().includes(foreign.id));
    store.deleteConversation(project.id, conversation.id);
    assert.deepEqual(ids(), [independent.id]);
    assert.ok(!store.exportProject(project.id)!.tasks.some(task => task.id === linked.id));
    store.undeleteConversation(project.id, conversation.id);
    assert.deepEqual(new Set(ids()), new Set([linked.id, independent.id]));
  } finally { store.close(); }
});
import { createProjectWorkspaceExportApi } from '../src/project-workspace-export-api.js';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Value } from 'typebox/value';

test('workspace metadata export selects scope without message, artifact or profile bodies', () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-workspace-export-'));
  const store = new Store(join(dir, 'test.db'));
  try {
    const project = store.createProject('Project'), other = store.createProject('Other');
    store.setProjectInstructions(project.id, 0, 'PRIVATE INSTRUCTION BODY');
    const chat = store.createConversation(project.id, 'Public title');
    const temp = store.createConversation(project.id, 'Temporary title', undefined, true);
    const foreign = store.createConversation(other.id, 'Foreign title');
    const message = store.addMessage(project.id, chat.id, 'assistant', 'PRIVATE ARTIFACT BODY', 'source');
    store.addMessage(project.id, temp.id, 'user', 'PRIVATE TEMP BODY');
    store.addMessage(other.id, foreign.id, 'user', 'PRIVATE FOREIGN BODY');
    store.createProjectArtifactFromMessage(project.id, chat.id, message.id, 'save');
    store.createPersonalAgent(project.id, { name: 'Helper', goal: 'PRIVATE GOAL', personality: 'PRIVATE PERSONALITY', instructions: 'PRIVATE AGENT BODY' });
    store.createPersonalAgent(other.id, { name: 'Foreign agent', goal: 'Foreign goal' });
    const result = exportProjectWorkspace(store, project.id, { sections: ['instructions', 'conversations', 'artifacts', 'personalAgents'] })!;
    assert.deepEqual(result.instructions, { configured: true, revision: 1, updatedAt: result.instructions?.updatedAt });
    assert.equal(result.conversations?.length, 1);
    assert.equal(result.conversations?.[0]?.messageCount, 1);
    assert.equal(result.artifacts?.length, 1);
    assert.equal(result.personalAgents?.length, 1);
    assert.equal(result.personalAgents?.[0]?.hasInstructions, true);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE|Temporary title|Foreign title|Foreign agent/u);
    const selection = exportProjectWorkspace(store, project.id, { sections: ['conversations'] })!;
    assert.equal(selection.instructions, undefined);
    assert.equal(selection.artifacts, undefined);
    assert.equal(selection.personalAgents, undefined);
    assert.equal(exportProjectWorkspace(store, 'missing', { sections: ['instructions'] }), undefined);
    assert.throws(() => exportProjectWorkspace(store, project.id, { sections: ['conversations', 'conversations'] }), /INVALID_WORKSPACE_EXPORT_SCOPE/u);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('workspace export endpoint is bounded, strict, redacts known secrets and mounts behind authentication', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-workspace-export-api-'));
  const store = new Store(join(dir, 'test.db'));
  try {
    const secret = randomUUID();
    const project = store.createProject(`Project ${secret}`);
    store.createConversation(project.id, `Title ${secret}`);
    const app = new Hono();
    app.use('/v1/*', async (c, next) => { if (c.req.header('authorization') !== 'Bearer test') return c.json({}, 401); await next(); });
    app.route('/', createProjectWorkspaceExportApi(store, [secret]));
    const path = `/v1/projects/${project.id}/workspace/export`;
    const post = (body: string, authorized = true) => ({ method: 'POST', headers: { 'content-type': 'application/json', ...(authorized ? { authorization: 'Bearer test' } : {}) }, body });
    assert.equal((await app.request(path, post('{}', false))).status, 401);
    assert.equal((await app.request(path, post('{'))).status, 400);
    assert.equal((await app.request(path, post(JSON.stringify({ sections: ['messages'] })))).status, 400);
    assert.equal((await app.request(path, post('x'.repeat(4097)))).status, 413);
    assert.equal((await app.request(path + '?all=true', post('{}'))).status, 400);
    assert.equal((await app.request(path.replace(project.id, 'missing'), post('{"sections":["instructions"]}'))).status, 404);
    const response = await app.request(path, post('{"sections":["conversations"]}'));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const json = await response.text();
    assert.ok(!json.includes(secret)); assert.match(json, /\[REDACTED\]/u);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('workspace export reports truncation instead of silently omitting older conversations', () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-workspace-export-limit-'));
  const store = new Store(join(dir, 'test.db'));
  try {
    const project = store.createProject('Bounded project');
    const insert = store.db.prepare('INSERT INTO conversations(id,project_id,title,created_at) VALUES(?,?,?,?)');
    for (let i = 0; i < 501; i++) insert.run(`conversation-${String(i).padStart(4, '0')}`, project.id, `Chat ${i}`, '2026-01-01T00:00:00.000Z');
    const result = exportProjectWorkspace(store, project.id, { sections: ['conversations'] })!;
    assert.equal(result.conversations?.length, 500);
    assert.equal(result.truncated.conversations, true);
    assert.equal(result.truncated.artifacts, undefined);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('gateway publishes and enforces the authenticated workspace export contract', async () => {
  const store = new Store(':memory:');
  const token = randomUUID();
  const models = new ModelRegistry([]);
  const app = createApi(store, token, models, undefined, new Harness(store, models));
  const project = store.createProject('Workspace');
  const conversation = store.createConversation(project.id, 'Conversation');
  const message = store.addMessage(project.id, conversation.id, 'assistant', '# Saved artifact', 'source');
  store.createProjectArtifactFromMessage(project.id, conversation.id, message.id, 'save');
  store.createPersonalAgent(project.id, { name: 'Helper', goal: 'Private goal', personality: 'Private personality', instructions: 'Private instructions' });
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const path = `/v1/projects/${project.id}/workspace/export`;
  const request = { method: 'POST', headers, body: JSON.stringify({ sections: ['instructions', 'conversations', 'artifacts', 'personalAgents'] }) };
  try {
    assert.equal((await app.request(path, { ...request, headers: { 'content-type': 'application/json' } })).status, 401);
    const doc = await (await app.request('/v1/openapi.json', { headers })).json() as any;
    const operation = doc.paths['/v1/projects/{projectId}/workspace/export'].post;
    const response = await app.request(path, request);
    assert.equal(response.status, 200);
    assert.equal(Value.Check(operation.requestBody.content['application/json'].schema, JSON.parse(request.body)), true);
    const exported = await response.json();
    assert.equal(Value.Check(operation.responses[200].content['application/json'].schema, exported), true);
    assert.equal(exported.artifacts.length, 1);
    assert.equal(exported.personalAgents.length, 1);
    assert.equal(exported.conversations[0].messageCount, 1);
    assert.equal((await app.request(path, { ...request, body: 'x'.repeat(4097) })).status, 413);
  } finally { app.dispose(); store.close(); }
});
