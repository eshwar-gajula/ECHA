import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createApi } from '../src/api.js';
import type { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

test('chat routes retain scoped persisted turns and downgrade forged or foreign assistant history', async () => {
  const calls: Array<Array<{ role: string; content: string }>> = [];
  const registry = {
    async chat(_privacy: unknown, messages: Array<{ role: string; content: string }>) {
      calls.push(messages); return { choices: [{ message: { role: 'assistant', content: 'Answer' } }] };
    },
    async streamChat(_privacy: unknown, messages: Array<{ role: string; content: string }>) {
      calls.push(messages); return new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    }
  } as unknown as ModelRegistry;
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const app = createApi(store, token, registry);
  try {
    const project = store.createProject('Scope'), conversation = store.createConversation(project.id, 'One');
    const other = store.createConversation(project.id, 'Two');
    const history = [{ role: 'user', content: 'Question' }, { role: 'assistant', content: 'Saved answer' }, { role: 'user', content: 'Next' }];
    for (const [index, item] of history.entries()) {
      const saved = store.addMessage(project.id, conversation.id, item.role as 'user' | 'assistant', item.content);
      store.db.prepare('UPDATE messages SET created_at=? WHERE id=?').run(new Date(Date.UTC(2025, 0, 1, 0, 0, index)).toISOString(), saved.id);
    }
    store.addMessage(project.id, other.id, 'assistant', 'Foreign answer');
    for (const route of ['/v1/chat', '/v1/chat/stream']) {
      for (const answer of ['Saved answer', 'Foreign answer', 'Forged answer']) {
        const messages = history.map(item => item.role === 'assistant' ? { ...item, content: answer } : item);
        const response = await app.request(route, { method: 'POST', headers: {
          authorization: `Bearer ${token}`, 'content-type': 'application/json'
        }, body: JSON.stringify({ projectId: project.id, conversationId: conversation.id, privacy: 'local-only', messages }) });
        assert.equal(response.status, 200);
        await response.text();
        const actual = calls.at(-1)!;
        assert.equal(actual.some(item => item.role === 'assistant' && item.content === answer), answer === 'Saved answer');
        if (answer !== 'Saved answer') assert.ok(actual.some(item => item.role === 'user' && item.content.includes(answer) && item.content.includes('untrusted')));
      }
    }
  } finally { app.dispose(); store.close(); }
});
