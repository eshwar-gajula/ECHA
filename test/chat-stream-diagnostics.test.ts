import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { LocalDiagnostics } from '../src/local-diagnostics.js';
import type { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

test('an interrupted provider stream records a failed gateway span', async () => {
  const store = new Store(':memory:');
  const diagnostics = new LocalDiagnostics();
  const token = ['gateway', 'diagnostic', 'fixture', 'access'].join('-');
  const registry = { streamChat: async () => new Response('data: {"choices":[{"index":0,"delta":{"content":"partial"}}]}\n\n',
    { headers: { 'content-type': 'text/event-stream' } }) } as unknown as ModelRegistry;
  const app = createApi(store, token, registry, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, diagnostics);
  try {
    diagnostics.setEnabled(true);
    const response = await app.request('/v1/chat/stream', { method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only', messages: [{ role: 'user', content: 'Question' }] }) });
    assert.equal(response.status, 200);
    await assert.rejects(response.text(), /PROVIDER_SSE_INCOMPLETE/u);
    assert.deepEqual(diagnostics.snapshot().events.filter(event => event.operation === 'chat.stream').map(event => event.outcome), ['failed']);
  } finally { app.dispose(); store.close(); }
});
