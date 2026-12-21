import assert from 'node:assert/strict';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { MemoryPipeline } from '../src/memory-pipeline.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

test('memory source navigation is authenticated, project scoped and lifecycle aware', async () => {
  const store = new Store(':memory:');
  const pipeline = new MemoryPipeline(store);
  const app = createApi(store, 'a'.repeat(32), new ModelRegistry([]));
  try {
    const project = store.createProject('Source project'), other = store.createProject('Other project');
    const conversation = store.createConversation(project.id, 'Preferences');
    store.setMemorySettings(project.id, { autoCaptureEnabled: true, retentionDays: 365 });
    const message = store.addMessage(project.id, conversation.id, 'user', 'I prefer concise answers.');
    await pipeline.flush();
    const memory = store.listMemories(project.id)![0]!;
    const path = (projectId: string, id: string) => `/v1/projects/${projectId}/memories/${id}/source`;
    const request = (projectId: string, id: string) => app.request(path(projectId, id), { headers: { authorization: `Bearer ${'a'.repeat(32)}` } });
    assert.equal((await app.request(path(project.id, memory.id))).status, 401);
    assert.equal((await request(other.id, memory.id)).status, 404);
    assert.deepEqual(await (await request(project.id, memory.id)).json(), { conversationId: conversation.id, messageId: message.id, view: 'active' });
    store.setConversationArchived(project.id, conversation.id, true);
    assert.deepEqual(await (await request(project.id, memory.id)).json(), { conversationId: conversation.id, messageId: message.id, view: 'archived' });
    const manual = store.createMemory(project.id, 'Manual note', 'manual');
    assert.equal((await request(project.id, manual.id)).status, 404);
    store.deleteConversation(project.id, conversation.id);
    assert.equal((await request(project.id, memory.id)).status, 404);
  } finally { await app.dispose(); pipeline.dispose(); store.close(); }
});
