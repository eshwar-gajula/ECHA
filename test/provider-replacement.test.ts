import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

test('the same chat API contract works after replacing a local provider', async () => {
  for (const provider of [
    { id: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1' },
    { id: 'local-gateway', baseUrl: 'http://127.0.0.1:11435/v1' }
  ]) {
    const calls: string[] = [];
    const registry = new ModelRegistry([{ ...provider, kind: 'local' }], (async input => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/api/show')) return Response.json({ capabilities: ['completion'] });
      return url.endsWith('/models')
        ? Response.json({ data: [{ id: 'test-model' }] })
        : Response.json({ choices: [{ message: { role: 'assistant', content: 'Completed' } }] });
    }) as typeof fetch);
    const store = new Store(':memory:');
    const token = 'provider-replacement-fixture-token-at-least-32';
    const app = createApi(store, token, registry);
    try {
      const response = await app.request('/v1/chat', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ privacy: 'local-only', messages: [{ role: 'user', content: 'Hello' }] })
      });
      assert.equal(response.status, 200);
      const body = await response.json() as { choices: Array<{ message: { content: string } }>; citations: unknown[] };
      assert.equal(body.choices[0]?.message.content, 'Completed');
      assert.deepEqual(body.citations, []);
      assert.deepEqual(calls, [`${provider.baseUrl}/models`, ...(provider.id === 'ollama' ? [new URL('/api/show', provider.baseUrl).href, new URL('/api/show', provider.baseUrl).href] : []), `${provider.baseUrl}/chat/completions`]);
    } finally { app.dispose(); store.close(); }
  }
});
