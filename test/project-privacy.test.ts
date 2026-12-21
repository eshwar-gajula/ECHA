import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { synchronizeProjectKnowledge } from '../src/knowledge-index.js';
import { mkdirSync, writeFileSync } from 'node:fs';

const token = 'project-privacy-test-token-long-enough-123456';
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

test('project privacy is authenticated, revisioned, isolated and durable', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-project-privacy-'));
  const path = join(directory, 'echa.db');
  let store = new Store(path);
  let app = createApi(store, token);
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    const endpoint = (id: string) => `/v1/projects/${id}/privacy`;
    const put = (id: string, input: unknown) => app.request(endpoint(id), {
      method: 'PUT', headers, body: JSON.stringify(input)
    });
    assert.equal((await app.request(endpoint(a.id))).status, 401);
    assert.equal((await app.request(endpoint(a.id), { method: 'PUT', body: '{}' })).status, 401);
    assert.deepEqual(await (await app.request(endpoint(a.id), { headers })).json(),
      { privacy: 'cloud-assisted', revision: 0, updatedAt: null });
    assert.equal((await put(a.id, { privacy: 'other', revision: 0 })).status, 400);
    assert.equal((await put(a.id, { privacy: 'local-only', revision: 0, extra: true })).status, 400);
    assert.equal((await put('missing', { privacy: 'local-only', revision: 0 })).status, 404);
    const saved = await (await put(a.id, { privacy: 'local-only', revision: 0 })).json();
    assert.equal(saved.revision, 1);
    assert.deepEqual(await (await put(a.id, { privacy: 'local-only', revision: 1 })).json(), saved);
    assert.equal((await put(a.id, { privacy: 'cloud-assisted', revision: 0 })).status, 409);
    assert.equal(store.getProjectPrivacyPolicy(b.id)?.privacy, 'cloud-assisted');
    app.dispose(); store.close();
    store = new Store(path); app = createApi(store, token);
    assert.deepEqual(store.getProjectPrivacyPolicy(a.id), saved);
  } finally { app.dispose(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('local-only project rejects cloud chat and task dispatch before reaching a provider', async () => {
  const store = new Store(':memory:');
  let calls = 0;
  const registry = {
    chat: async () => { calls++; throw new Error('unexpected'); },
    streamChat: async () => { calls++; throw new Error('unexpected'); },
    chatWithTools: async () => { calls++; throw new Error('unexpected'); }
  } as unknown as ModelRegistry;
  const harness = new Harness(store, registry);
  const app = createApi(store, token, registry);
  try {
    const project = store.createProject('Private');
    const conversation = store.createConversation(project.id, 'Private conversation');
    store.setProjectPrivacyPolicy(project.id, 0, 'local-only');
    for (const path of ['/v1/chat', '/v1/chat/stream']) {
      const response = await app.request(path, { method: 'POST', headers, body: JSON.stringify({
        projectId: project.id, conversationId: conversation.id, privacy: 'cloud-assisted',
        messages: [{ role: 'user', content: 'Hello' }]
      }) });
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), { error: 'PROJECT_PRIVACY_RESTRICTED' });
    }
    const task = store.createTask(project.id, 'Private task');
    const result = await harness.runNext(project.id, { privacy: 'cloud-assisted', taskId: task.id }, () => {});
    assert.equal(result?.state, 'blocked');
    assert.equal(calls, 0);
  } finally { app.dispose(); store.close(); }
});

test('switching a project to local-only aborts its active cloud stream', async () => {
  const store = new Store(':memory:');
  let upstreamSignal: AbortSignal | undefined;
  const registry = {
    streamChat: async (_privacy: unknown, _messages: unknown, _model: unknown, signal: AbortSignal) => {
      upstreamSignal = signal;
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
        }
      }));
    }
  } as unknown as ModelRegistry;
  const app = createApi(store, token, registry);
  try {
    const project = store.createProject('Private');
    const other = store.createProject('Other');
    const conversation = store.createConversation(project.id, 'Conversation');
    const response = await app.request('/v1/chat/stream', { method: 'POST', headers, body: JSON.stringify({
      projectId: project.id, conversationId: conversation.id, privacy: 'cloud-assisted',
      messages: [{ role: 'user', content: 'Hello' }]
    }) });
    assert.equal(response.status, 200);
    assert.ok(upstreamSignal);
    const update = (id: string) => app.request(`/v1/projects/${id}/privacy`, {
      method: 'PUT', headers, body: JSON.stringify({ privacy: 'local-only', revision: 0 })
    });
    assert.equal((await update(other.id)).status, 200);
    assert.equal(upstreamSignal.aborted, false);
    assert.equal((await update(project.id)).status, 200);
    assert.equal(upstreamSignal.aborted, true);
    await assert.rejects(response.text());
  } finally { app.dispose(); store.close(); }
});

test('deletion removes memory source labels and indexed content without affecting another project', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-privacy-deletion-'));
  const root = join(directory, 'workspace');
  mkdirSync(root);
  writeFileSync(join(root, 'notes.txt'), 'privateindexmarker unique content');
  const store = new Store(join(directory, 'echa.db'));
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    const memory = store.createMemory(a.id, 'Private memory content', 'private-source-marker');
    store.createMemory(b.id, 'Other project', 'other-source');
    await synchronizeProjectKnowledge(store, a.id, root);
    await synchronizeProjectKnowledge(store, b.id, root);
    assert.equal(store.deleteMemory(a.id, memory.id), true);
    assert.equal(store.clearKnowledgeIndex(a.id), true);
    assert.deepEqual(store.listMemories(a.id), []);
    assert.equal(store.listMemories(b.id)?.length, 1);
    const events = store.db.prepare("SELECT payload FROM events WHERE scope_id=? AND type LIKE 'memory.%'").all(a.id);
    assert.equal(JSON.stringify(events).includes('private-source-marker'), false);
    const indexed = store.db.prepare('SELECT count(*) AS n FROM knowledge_fts WHERE project_id=? AND knowledge_fts MATCH ?');
    assert.equal(Number(indexed.get(a.id, 'privateindexmarker')?.n), 0);
    assert.equal(Number(indexed.get(b.id, 'privateindexmarker')?.n), 1);
    assert.deepEqual(store.searchKnowledgeDocuments(a.id, 'privateindexmarker'), []);
    store.close();
    const reopened = new Store(join(directory, 'echa.db'));
    try {
      assert.deepEqual(reopened.listMemories(a.id), []);
      assert.deepEqual(reopened.searchKnowledgeDocuments(a.id, 'privateindexmarker'), []);
    } finally { reopened.close(); }
  } finally { try { store.close(); } catch { /* already closed */ } rmSync(directory, { recursive: true, force: true }); }
});
