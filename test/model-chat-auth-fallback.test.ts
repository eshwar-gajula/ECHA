import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModelRegistry, type ProviderConfig } from '../src/models.js';

const providers: ProviderConfig[] = [
  { id: 'local-a', kind: 'local', baseUrl: 'http://127.0.0.1:11441/v1' },
  { id: 'local-b', kind: 'local', baseUrl: 'http://127.0.0.1:11442/v1' },
  { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://gateway.example/v1', apiKey: 'fixture-only' }
];
const messages = [{ role: 'user', content: 'Test request' }];
const schema = { type: 'object', properties: { result: { type: 'string' } }, required: ['result'], additionalProperties: false };

for (const status of [401, 403]) {
  for (const structured of [false, true]) {
    test(`chat ${structured ? 'structured output' : 'text'} falls back after HTTP ${status} within local-only scope`, async () => {
      const attempts: string[] = [];
      const registry = new ModelRegistry(providers, (async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        const provider = providers.find(candidate => new URL(candidate.baseUrl).origin === url.origin)!;
        if (url.pathname.endsWith('/models')) return Response.json({ data: [
          { id: provider.id + '-model', capabilities: ['chat', 'structured-output'] }
        ] });
        attempts.push(provider.id);
        if (provider.id === 'local-a') return new Response('denied', { status });
        if (provider.id === 'cloud') throw new Error('local-only request reached cloud');
        const body = JSON.parse(String(init?.body));
        assert.equal(Boolean(body.response_format), structured);
        return Response.json({ choices: [{ message: { content: structured ? '{"result":"ok"}' : 'ok' } }] });
      }) as typeof fetch);
      try {
        const result = await registry.chat('local-only', messages, undefined, undefined, undefined,
          structured ? { name: 'test', schema } : undefined);
        assert.ok(result);
        assert.deepEqual(attempts, ['local-a', 'local-b']);
        attempts.length = 0;
        await assert.rejects(registry.chat('local-only', messages, undefined, 'local-a'), new RegExp(`PROVIDER_HTTP_${status}`));
        assert.deepEqual(attempts, ['local-a'], 'explicit provider selection stays pinned');
      } finally { registry.dispose(); }
    });
  }
}
