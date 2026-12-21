import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { authoredArtifactMarkdown } from '../src/authored-artifact-content.js';
import { exportProjectWorkspace } from '../src/project-workspace-export.js';
import { Store } from '../src/storage.js';

const chart = { type: 'bar', title: 'Sales', labels: ['Jan', 'Feb'], series: [{ name: 'Revenue', values: [10, 20] }] };
const diagram = { title: 'Flow', nodes: [{ id: 'n1', label: 'Start' }, { id: 'n2', label: 'End' }],
  edges: [{ from: 'n1', to: 'n2' }] };

test('authored source validates and safely encodes Markdown fences', () => {
  const markdown = authoredArtifactMarkdown('chart', { ...chart, title: 'Example ```' });
  assert.match(markdown, /```echa-chart\+json/u);
  assert.equal(markdown.match(/```/gu)?.length, 2);
  const json = markdown.split('\n').slice(3, -2).join('\n');
  assert.equal(JSON.parse(json).title, 'Example ```');
  assert.throws(() => authoredArtifactMarkdown('chart', { ...chart, labels: [] }));
  assert.throws(() => authoredArtifactMarkdown('diagram', { ...diagram, edges: [{ from: 'n1', to: 'missing' }] }));
});

test('saved artifacts follow source trash and become independent copies on permanent purge', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Artifacts'), other = store.createProject('Other');
    const chat = store.createConversation(project.id, 'Private source');
    const message = store.addMessage(project.id, chat.id, 'assistant', '# Saved answer');
    const artifact = store.createProjectArtifactFromMessage(project.id, chat.id, message.id, 'save-source')!.artifact;
    const independent = store.createAuthoredProjectArtifact(project.id, 'chart', chart, 'authored')?.artifact;
    assert.ok(independent);
    const version = store.saveProjectArtifactVersion(project.id, artifact.id, { content: '# Revised', expectedVersion: 1, expectedSha256: artifact.sha256 }, 'edit')!;
    assert.equal(version.artifact.version, 2);
    store.deleteConversation(project.id, chat.id);
    assert.equal(store.getProjectArtifact(project.id, artifact.id), undefined);
    assert.equal(store.getProjectArtifactVersion(project.id, artifact.id, 1), undefined);
    assert.equal(store.listProjectArtifactVersions(project.id, artifact.id), undefined);
    assert.equal(store.verifyProjectArtifactVersion(project.id, artifact.id, 1), undefined);
    assert.equal(store.getProjectArtifact(project.id, independent.id)?.id, independent.id);
    assert.equal(store.exportProject(project.id)?.artifacts.some(item => item.id === artifact.id), false);
    assert.equal(exportProjectWorkspace(store, project.id, { sections: ['artifacts'] })?.artifacts?.some(item => item.id === artifact.id), false);
    store.undeleteConversation(project.id, chat.id);
    assert.equal(store.getProjectArtifact(project.id, artifact.id)?.version, 2);
    store.deleteConversation(project.id, chat.id);
    assert.equal(store.permanentlyDeleteConversation(project.id, chat.id, chat.id), 'purged');
    const detached = store.getProjectArtifact(project.id, artifact.id)!;
    assert.equal(detached.conversationId, null);
    assert.equal(detached.sourceMessageId, null);
    assert.equal(detached.content, '# Revised');
    assert.equal(store.getProjectArtifactVersion(project.id, artifact.id, 1)?.content, '# Saved answer');
    assert.equal(store.exportProject(project.id)?.artifacts.some(item => item.id === artifact.id), true);
    const event = store.events(project.id).find(item => item.type === 'artifact.created' && (item.payload as { id?: string }).id === artifact.id);
    assert.ok(event);
    assert.ok(!JSON.stringify(event.payload).includes(chat.id));
    assert.ok(!JSON.stringify(event.payload).includes(message.id));
    assert.equal(store.getProjectArtifact(other.id, artifact.id), undefined);
  } finally { store.close(); }
});

test('authored artifact API saves, replays, versions, verifies and exports within project scope', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-authored-artifact-'));
  const store = new Store(join(directory, 'store.db')), token = randomBytes(32).toString('hex');
  const api = createApi(store, token), headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': 'fixture-key' };
  try {
    const project = store.createProject('One'), other = store.createProject('Two');
    const path = `/v1/projects/${project.id}/artifacts/authored`;
    const post = (kind: string, data: unknown, key = 'fixture-key', url = path) =>
      api.request(url, { method: 'POST', headers: { ...headers, 'idempotency-key': key }, body: JSON.stringify({ kind, data }) });
    assert.equal((await api.request(path, { method: 'POST', body: JSON.stringify({ kind: 'chart', data: chart }) })).status, 401);
    const first = await post('chart', chart); assert.equal(first.status, 201);
    const artifact = (await first.json() as { artifact: { id: string; conversationId: null; sourceMessageId: null; content: string; version: number; sha256: string } }).artifact;
    assert.equal(artifact.conversationId, null); assert.equal(artifact.sourceMessageId, null);
    assert.match(artifact.content, /echa-chart\+json/u);
    assert.equal((await post('chart', chart)).status, 200);
    assert.equal((await post('diagram', diagram)).status, 409);
    assert.equal((await post('chart', { ...chart, labels: [] }, 'bad-data')).status, 400);
    assert.equal((await post('chart', chart, 'bad key')).status, 400);
    assert.equal((await post('diagram', diagram, 'diagram-key')).status, 201);
    assert.equal(store.getProjectArtifact(other.id, artifact.id), undefined);
    assert.equal(store.verifyProjectArtifactVersion(project.id, artifact.id, 1)?.outcome, 'passed');
    const next = store.saveProjectArtifactVersion(project.id, artifact.id, { content: artifact.content + '\nNotes', expectedVersion: 1,
      expectedSha256: artifact.sha256 }, 'version-key');
    assert.equal(next?.artifact.version, 2);
    assert.equal((await post('chart', chart)).status, 200);
    const exported = exportProjectWorkspace(store, project.id, { sections: ['artifacts'] });
    assert.equal(exported?.artifacts?.length, 2);
    assert.equal(exported?.artifacts?.[0]?.conversationId, null);
    assert.equal(store.deleteProjectArtifact(project.id, artifact.id)?.id, artifact.id);
    assert.equal(store.getProjectArtifactVersion(project.id, artifact.id, 1), undefined);
  } finally { await api.dispose(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('migration retains existing artifact versions and verification foreign keys', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-authored-migration-')), filename = join(directory, 'store.db');
  let store = new Store(filename);
  try {
    const project = store.createProject('Legacy'), conversation = store.createConversation(project.id, 'Chat');
    const message = store.addMessage(project.id, conversation.id, 'assistant', 'Original');
    const artifact = store.createProjectArtifactFromMessage(project.id, conversation.id, message.id, 'legacy-key')!.artifact;
    store.verifyProjectArtifactVersion(project.id, artifact.id, 1);
    store.saveProjectArtifactVersion(project.id, artifact.id, { content: 'Updated', expectedVersion: 1, expectedSha256: artifact.sha256 }, 'edit-key');
    // Restore the v86 table shape while retaining real version and verification rows.
    store.db.exec(`PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE;
      CREATE TABLE project_artifacts_v86 (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        conversation_id TEXT NOT NULL, source_message_id TEXT NOT NULL,
        name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
        format TEXT NOT NULL CHECK(format='markdown'), media_type TEXT NOT NULL CHECK(media_type='text/markdown'),
        byte_length INTEGER NOT NULL CHECK(byte_length BETWEEN 1 AND 262144),
        sha256 TEXT NOT NULL CHECK(length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
        content BLOB NOT NULL CHECK(length(content)=byte_length),
        idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 1 AND 128),
        created_at TEXT NOT NULL, current_version INTEGER NOT NULL CHECK(current_version BETWEEN 1 AND 1000000),
        updated_at TEXT NOT NULL, UNIQUE(project_id,idempotency_key), UNIQUE(project_id,source_message_id));
      INSERT INTO project_artifacts_v86 SELECT * FROM project_artifacts;
      DROP TABLE project_artifacts; ALTER TABLE project_artifacts_v86 RENAME TO project_artifacts;
      CREATE UNIQUE INDEX project_artifacts_project_identity ON project_artifacts(project_id,id);
      CREATE INDEX project_artifacts_project_created ON project_artifacts(project_id,created_at DESC,id);
      PRAGMA user_version=86; COMMIT; PRAGMA foreign_keys=ON;`);
    assert.equal(store.db.prepare('PRAGMA table_info(project_artifacts)').all().find(row => row.name === 'conversation_id')?.notnull, 1);
    store.close(); store = new Store(filename);
    assert.equal(store.getProjectArtifact(project.id, artifact.id)?.version, 2);
    assert.equal(store.getProjectArtifactVersion(project.id, artifact.id, 1)?.content, 'Original');
    assert.equal(store.verifyProjectArtifactVersion(project.id, artifact.id, 1)?.outcome, 'passed');
    assert.equal(store.db.prepare('PRAGMA foreign_key_check').all().length, 0);
    assert.equal(store.db.prepare('PRAGMA foreign_keys').get()?.foreign_keys, 1);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});
