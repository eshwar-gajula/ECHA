import { parseEvaluationArgs } from './agent-evaluation-cli.js';

/** Restrict evaluation traffic to the explicitly selected literal-loopback model. */
export function qualityLocalFetch(endpoint: string, model: string, transport: typeof fetch = fetch): typeof fetch {
  const options = parseEvaluationArgs(['--endpoint', endpoint, '--model', model]);
  const origin = new URL(options.endpoint).origin;
  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== origin || url.search || url.hash || url.username || url.password ||
        !['/v1/models', '/v1/chat/completions', '/api/show'].includes(url.pathname)) throw new Error('QUALITY_NETWORK_DENIED');
    if (url.pathname === '/v1/models') {
      if (request.method !== 'GET') throw new Error('QUALITY_REQUEST_INVALID');
    } else if (request.method !== 'POST') throw new Error('QUALITY_REQUEST_INVALID');
    if (url.pathname === '/api/show') {
      const metadata: unknown = await request.clone().json().catch(() => null);
      if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata) || Object.keys(metadata).length !== 1 ||
          !('model' in metadata) || metadata.model !== model) throw new Error('QUALITY_REQUEST_INVALID');
    }
    if (url.pathname === '/v1/chat/completions') {
      const payload: unknown = await request.clone().json().catch(() => null);
      if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !('model' in payload) || payload.model !== model) {
        throw new Error('QUALITY_REQUEST_INVALID');
      }
      return transport(new Request(request, { body: JSON.stringify({ ...payload, temperature: 0, seed: 42, max_tokens: 256 }) }), { redirect: 'error' });
    }
    return transport(request, { redirect: 'error' });
  };
}
