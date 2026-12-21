import { createApi } from '../dist/api.js';
import { ModelRegistry } from '../dist/models.js';
import { Store } from '../dist/storage.js';

const token = `structured-output-probe-${crypto.randomUUID()}-local-only`;
const store = new Store(':memory:');
const registry = new ModelRegistry([{
  id: 'ollama-local-probe',
  kind: 'local',
  baseUrl: 'http://127.0.0.1:11411/v1'
}], fetch, { requestTimeoutMs: 120_000, retryDelayMs: 0, maxRoutes: 1 });
const api = createApi(store, token, registry);

try {
  const response = await api.request('/v1/chat', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      privacy: 'local-only',
      model: 'qwen2.5:1.5b',
      providerId: 'ollama-local-probe',
      messages: [
        { role: 'system', content: 'Return exactly the requested value using the supplied JSON schema.' },
        { role: 'user', content: 'Set result to structured-output-ok.' }
      ],
      responseFormat: {
        name: 'local_probe',
        schema: {
          type: 'object',
          properties: { result: { type: 'string' } },
          required: ['result'],
          additionalProperties: false
        }
      }
    })
  });
  if (!response.ok) throw new Error(`ECHA_STRUCTURED_PROBE_HTTP_${response.status}`);
  const completion = await response.json();
  const content = completion?.choices?.[0]?.message?.content;
  const parsed = typeof content === 'string' ? JSON.parse(content) : null;
  if (parsed?.result !== 'structured-output-ok') throw new Error('ECHA_STRUCTURED_PROBE_INVALID_RESULT');
  console.log('Authenticated Hono -> ModelRegistry -> loopback Ollama JSON Schema inference passed.');
} catch (error) {
  const code = error instanceof Error && /^ECHA_STRUCTURED_PROBE_(?:HTTP_\d+|INVALID_RESULT)$/.test(error.message)
    ? error.message : 'ECHA_STRUCTURED_PROBE_FAILED';
  console.error(code);
  process.exitCode = 1;
} finally {
  api.dispose();
  store.close();
}
