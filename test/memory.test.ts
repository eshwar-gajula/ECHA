import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';

test('project memory persists across restart, searches literally, isolates projects and deletes', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-memory-'));
  const path = join(directory, 'memory.db');
  let store: Store | undefined;
  let app: ReturnType<typeof createApi> | undefined;
  try {
    store = new Store(path);
    const a = store.createProject('A'); const b = store.createProject('B');
    const item = store.createMemory(a.id, 'Prefer 100% local inference', 'user-note');
    store.createMemory(a.id, 'Project uses React and TypeScript', 'user-note');
    assert.equal(store.listMemories(a.id, '100%')?.[0]?.id, item.id);
    assert.equal(store.listMemories(a.id, '100_')?.length, 0);
    assert.equal(store.listMemories(b.id)?.length, 0);
    assert.equal(store.retrieveMemories(a.id, 'TypeScript project')?.[0]?.content, 'Project uses React and TypeScript');
    assert.equal(store.retrieveMemories(b.id, 'TypeScript project')?.length, 0);
    store.close(); store = new Store(path);
    assert.equal(store.listMemories(a.id)?.some(memory => memory.id === item.id && memory.content === item.content), true);
    app = createApi(store, 'x'.repeat(32)); const headers = { authorization: `Bearer ${'x'.repeat(32)}`, 'content-type': 'application/json' };
    assert.equal((await app.request(`/v1/projects/${a.id}/memories`)).status, 401);
    const retrieved = await app.request(`/v1/projects/${a.id}/memories/retrieve?q=TypeScript`, { headers });
    assert.equal(((await retrieved.json()) as { memories: Array<{ content: string }> }).memories[0]?.content, 'Project uses React and TypeScript');
    const defaultSettings = await app.request(`/v1/projects/${a.id}/memories/settings`, { headers });
    assert.deepEqual((await defaultSettings.json() as { settings: { autoCaptureEnabled: boolean; retentionDays: number } }).settings, { autoCaptureEnabled: false, retentionDays: 365 });
    const enabled = await app.request(`/v1/projects/${a.id}/memories/settings`, { method: 'PUT', headers, body: JSON.stringify({ autoCaptureEnabled: true, retentionDays: 90 }) });
    assert.equal(enabled.status, 200);
    const conversation = store.createConversation(a.id, 'Automatic memory');
    const capturedMessage = await app.request(`/v1/projects/${a.id}/conversations/${conversation.id}/messages`, {
      method: 'POST', headers, body: JSON.stringify({ role: 'user', content: 'I prefer concise answers.' })
    });
    assert.equal(capturedMessage.status, 201);
    for (let attempt = 0; attempt < 20 && !store.listMemories(a.id)?.some(memory => memory.memoryType === 'preference'); attempt++)
      await new Promise(resolve => setTimeout(resolve, 10));
    const automatic = store.listMemories(a.id)?.find(memory => memory.memoryType === 'preference');
    assert.equal(automatic?.content, 'concise answers');
    assert.ok(automatic?.sourceMessageId);
    assert.equal(store.listMemories(b.id)?.some(memory => memory.memoryType === 'preference'), false);
    assert.equal((await app.request(`/v1/projects/${a.id}/memories/pipeline`, { headers })).status, 200);
    const created = await app.request(`/v1/projects/${a.id}/memories`, { method: 'POST', headers, body: JSON.stringify({ content: 'Design decision' }) });
    assert.equal(created.status, 201);
    assert.equal((await app.request(`/v1/projects/${b.id}/memories/${item.id}`, { method: 'DELETE', headers })).status, 404);
    assert.equal((await app.request(`/v1/projects/${a.id}/memories/${item.id}`, { method: 'DELETE', headers })).status, 200);
    assert.equal(store.listMemories(a.id)?.some(memory => memory.id === item.id), false);
    assert.equal(store.events(a.id).some(event => event.type === 'memory.deleted'), true);
  } finally { app?.dispose(); store?.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('memory settings route validates its strict TypeBox contract after authentication', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Strict memory settings');
  const app = createApi(store, 's'.repeat(32));
  const path = `/v1/projects/${project.id}/memories/settings`;
  const headers = { authorization: `Bearer ${'s'.repeat(32)}`, 'content-type': 'application/json' };
  try {
    const valid = await app.request(path, { method: 'PUT', headers, body: JSON.stringify({ autoCaptureEnabled: true, retentionDays: 90 }) });
    assert.equal(valid.status, 200);
    assert.deepEqual((await valid.json() as { settings: { autoCaptureEnabled: boolean; retentionDays: number } }).settings,
      { autoCaptureEnabled: true, retentionDays: 90 });

    for (const body of ['{malformed', JSON.stringify({ autoCaptureEnabled: 'yes', retentionDays: 90 }),
      JSON.stringify({ autoCaptureEnabled: true, retentionDays: 45 }),
      JSON.stringify({ autoCaptureEnabled: true, retentionDays: 90, unexpected: true })]) {
      const response = await app.request(path, { method: 'PUT', headers, body });
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { error: 'INVALID_MEMORY_SETTINGS' });
    }

    const unauthenticated = await app.request(path, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ autoCaptureEnabled: false, retentionDays: 30 })
    });
    assert.equal(unauthenticated.status, 401);
    assert.deepEqual(store.getMemorySettings(project.id), { autoCaptureEnabled: true, retentionDays: 90 });
  } finally { app.dispose(); store.close(); }
});
