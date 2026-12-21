import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { exportProjectWorkspace, WORKSPACE_EXPORT_SECTIONS, workspaceExportResponseSchema } from '../src/project-workspace-export.js';
import { getProjectExecutionSettings, setProjectExecutionSettings } from '../src/project-execution-settings.js';
import { getProjectModelPreference, setProjectModelPreference } from '../src/project-model-preferences.js';
import { getProjectPermissions, setProjectPermissions } from '../src/project-permissions.js';
import { Store } from '../src/storage.js';

test('reopened projects retain isolated content, policy and bounded metadata export', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-workspace-reopen-'));
  const path = join(directory, 'store.db');
  let store = new Store(path);
  let app: ReturnType<typeof createApi> | undefined;
  try {
    const a = store.createProject('Project A'), b = store.createProject('Project B');
    store.setProjectInstructions(a.id, 0, 'Private project instructions');
    store.setProjectPrivacyPolicy(a.id, 0, 'local-only');
    setProjectModelPreference(store.db, a.id, { route: { providerId: 'ollama', model: 'local-model' }, revision: 0 });
    setProjectPermissions(store.db, a.id, { workspaceWrites: 'disabled', terminal: 'disabled', revision: 0 });
    setProjectExecutionSettings(store.db, a.id, { maxSteps: 2, revision: 0 });
    const chat = store.createConversation(a.id, 'Project A chat');
    const answer = store.addMessage(a.id, chat.id, 'assistant', '# Private artifact body', 'answer');
    const artifact = store.createProjectArtifactFromMessage(a.id, chat.id, answer.id, 'artifact')!.artifact;
    const memory = store.createMemory(a.id, 'Private memory body', 'user-note');
    const agent = store.createPersonalAgent(a.id, { name: 'Helper A', goal: 'Private goal' });
    const task = store.createPersonalAgentTask(a.id, agent.id, 'Private task objective');
    store.createTask(b.id, 'Foreign task'); store.createMemory(b.id, 'Foreign memory', 'user-note');
    store.createConversation(b.id, 'Foreign conversation');
    const indexed = (path: string, content: string) => ({ path, content,
      sha256: createHash('sha256').update(content).digest('hex'), bytes: Buffer.byteLength(content), modifiedAt: new Date().toISOString() });
    store.syncKnowledgeDocuments(a.id, directory, [indexed('docs/project.md', 'Private indexed body')], null);
    store.syncKnowledgeDocuments(b.id, directory, [indexed('foreign.md', 'Foreign indexed body')], null);
    store.close(); store = new Store(path);
    assert.equal(store.getProjectInstructions(a.id)?.instructions, 'Private project instructions');
    assert.equal(store.getProjectPrivacyPolicy(a.id)?.privacy, 'local-only');
    assert.equal(getProjectModelPreference(store.db, a.id)?.route?.model, 'local-model');
    assert.equal(getProjectPermissions(store.db, a.id)?.terminal, 'disabled');
    assert.equal(getProjectExecutionSettings(store.db, a.id)?.maxSteps, 2);
    assert.equal(store.getConversation(a.id, chat.id)?.title, 'Project A chat');
    assert.equal(store.getProjectArtifact(a.id, artifact.id)?.content, '# Private artifact body');
    assert.equal(store.getMemory(a.id, memory.id)?.content, 'Private memory body');
    assert.equal(store.getPersonalAgent(a.id, agent.id)?.name, 'Helper A');
    assert.equal(store.getTask(a.id, task.id)?.state, 'queued');
    assert.equal(store.getProjectPrivacyPolicy(b.id)?.revision, 0);
    assert.equal(getProjectPermissions(store.db, b.id)?.revision, 0);
    const snapshot = exportProjectWorkspace(store, a.id, { sections: [...WORKSPACE_EXPORT_SECTIONS] })!;
    assert.equal(Value.Check(workspaceExportResponseSchema, snapshot), true);
    assert.deepEqual(snapshot.tasks?.map(row => row.id), [task.id]);
    assert.deepEqual(snapshot.memories?.map(row => row.id), [memory.id]);
    assert.deepEqual(snapshot.knowledge?.map(row => row.path), ['docs/project.md']);
    assert.equal(snapshot.knowledge?.[0].sha256, indexed('docs/project.md', 'Private indexed body').sha256);
    assert.doesNotMatch(JSON.stringify(snapshot), /Private indexed body|foreign\.md/u);
    assert.equal(snapshot.settings?.maxSteps, 2);
    assert.ok(snapshot.history?.length);
    assert.doesNotMatch(JSON.stringify(snapshot), /Private (?:project instructions|artifact body|memory body|goal|task objective)|Foreign/u);
    assert.equal(exportProjectWorkspace(store, 'missing', { sections: ['settings'] }), undefined);
    const token = 'reopen-project-test-token-000000000000';
    app = createApi(store, token);
    const request = await app.request(`/v1/projects/${a.id}/workspace/export`, { method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ sections: ['tasks', 'memories', 'knowledge', 'settings', 'history'] }) });
    assert.equal(request.status, 200);
    const exported = await request.json();
    assert.equal(Value.Check(workspaceExportResponseSchema, exported), true);
    assert.equal((await app.request(`/v1/projects/${b.id}/tasks/${task.id}`,
      { headers: { authorization: `Bearer ${token}` } })).status, 404);
  } finally { app?.dispose(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});
