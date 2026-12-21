import { AGENT_EVALUATION_DATASET, harnessEvaluationAdapter, runAgentEvaluation } from './agent-evaluation.js';
import { ModelRegistry } from './models.js';

export type EvaluationCliOptions = { model: string; endpoint: string; cases: string[]; timeoutMs: number };

async function boundedJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('EVALUATION_RESPONSE_EMPTY');
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 2_000_000) { void reader.cancel(); throw new Error('EVALUATION_RESPONSE_TOO_LARGE'); }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

export function parseEvaluationArgs(args: readonly string[]): EvaluationCliOptions {
  const values = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i]!, value = args[i + 1];
    if (!['--model', '--endpoint', '--cases', '--timeout-ms'].includes(flag) || !value || value.startsWith('--') || values.has(flag)) {
      throw new Error('INVALID_EVALUATION_ARGUMENTS');
    }
    values.set(flag, value);
  }
  const model = values.get('--model') ?? '';
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/u.test(model) || /(?:^|[:/-])cloud(?:$|[:/-])/iu.test(model)) {
    throw new Error('INVALID_EVALUATION_MODEL');
  }
  const rawEndpoint = values.get('--endpoint') ?? 'http://127.0.0.1:11434';
  let url: URL;
  try { url = new URL(rawEndpoint); } catch { throw new Error('INVALID_EVALUATION_ENDPOINT'); }
  // Literal loopback only. DNS names, credentials, paths, redirects and proxies
  // are excluded from the provider configuration.
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      rawEndpoint !== url.origin && rawEndpoint !== `${url.origin}/`) throw new Error('INVALID_EVALUATION_ENDPOINT');
  const timeoutMs = Number(values.get('--timeout-ms') ?? 60_000);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120_000) throw new Error('INVALID_EVALUATION_TIMEOUT');
  const ids = values.get('--cases')?.split(',') ?? AGENT_EVALUATION_DATASET.cases.map(item => item.id);
  const known = new Set(AGENT_EVALUATION_DATASET.cases.map(item => item.id));
  if (!ids.length || new Set(ids).size !== ids.length || ids.some(id => !known.has(id))) throw new Error('INVALID_EVALUATION_CASES');
  return { model, endpoint: url.origin, cases: ids, timeoutMs };
}

export async function runLocalEvaluation(options: EvaluationCliOptions) {
  options = parseEvaluationArgs(['--model', options.model, '--endpoint', options.endpoint,
    '--cases', options.cases.join(','), '--timeout-ms', String(options.timeoutMs)]);
  let modelCalls = 0;
  let inputTokens: number | null = 0, outputTokens: number | null = 0;
  const endpoint = new URL(options.endpoint);
  // Ollama can expose remote-backed models through its local API. Inspect the
  // selected model before submitting any task content.
  const metadataResponse = await fetch(new URL('/api/show', endpoint), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: options.model }), redirect: 'error',
    signal: AbortSignal.timeout(Math.min(options.timeoutMs, 5000))
  });
  if (!metadataResponse.ok) throw new Error('EVALUATION_MODEL_UNAVAILABLE');
  const metadata = await boundedJson(metadataResponse);
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata) ||
      'remote_model' in metadata || 'remote_host' in metadata) throw new Error('EVALUATION_REMOTE_MODEL_DENIED');
  const installedDigest = async (): Promise<string> => {
    const response = await fetch(new URL('/api/tags', endpoint), { redirect: 'error', signal: AbortSignal.timeout(Math.min(options.timeoutMs, 5000)) });
    if (!response.ok) throw new Error('EVALUATION_MODEL_IDENTITY_UNAVAILABLE');
    const catalog = await boundedJson(response);
    if (!catalog || typeof catalog !== 'object' || !('models' in catalog) || !Array.isArray(catalog.models)) throw new Error('EVALUATION_MODEL_IDENTITY_UNAVAILABLE');
    const matches = catalog.models.filter((entry: unknown) => entry && typeof entry === 'object' && 'name' in entry && entry.name === options.model);
    if (matches.length !== 1 || typeof matches[0].digest !== 'string' || !/^[a-f0-9]{64}$/iu.test(matches[0].digest)) throw new Error('EVALUATION_MODEL_IDENTITY_UNAVAILABLE');
    return matches[0].digest.toLowerCase();
  };
  const modelDigest = await installedDigest();
  const localFetch: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? new Request(input, init) : new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== endpoint.origin || !['/v1/models', '/v1/chat/completions', '/api/show'].includes(url.pathname) ||
        url.search || url.username || url.password) throw new Error('EVALUATION_NETWORK_DENIED');
    if (url.pathname === '/api/show') {
      // Registry discovery rechecks locality for each catalog entry. Permit only
      // the model already inspected above, and never forward arbitrary payloads.
      if (request.method !== 'POST') throw new Error('EVALUATION_NETWORK_DENIED');
      const body: unknown = await request.clone().json();
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1 ||
          !('model' in body) || body.model !== options.model) throw new Error('EVALUATION_NETWORK_DENIED');
    } else if (request.method !== (url.pathname === '/v1/models' ? 'GET' : 'POST')) {
      throw new Error('EVALUATION_NETWORK_DENIED');
    }
    if (url.pathname === '/v1/chat/completions') modelCalls++;
    const response = await fetch(request, { redirect: 'error' });
    if (url.pathname === '/v1/models' && response.ok) {
      // The evaluation is pinned to one local model. Restrict discovery before
      // the registry performs metadata checks on the catalog.
      const catalog = await boundedJson(response);
      if (!catalog || typeof catalog !== 'object' || !('data' in catalog) || !Array.isArray(catalog.data)) {
        throw new Error('EVALUATION_MODEL_UNAVAILABLE');
      }
      return Response.json({ data: catalog.data.filter((item: unknown) => item !== null && typeof item === 'object' &&
        'id' in item && item.id === options.model) });
    }
    if (url.pathname === '/v1/chat/completions') {
      // Usage is optional in Ollama responses. Unknown usage stays unknown.
      let usage: { prompt_tokens?: unknown; completion_tokens?: unknown } | undefined;
      try { usage = (await boundedJson(response.clone()) as { usage?: typeof usage }).usage; }
      catch { /* unavailable */ }
      const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000_000 ? n : null;
      const prompt = count(usage?.prompt_tokens), completion = count(usage?.completion_tokens);
      inputTokens = inputTokens === null || prompt === null ? null : inputTokens + prompt;
      outputTokens = outputTokens === null || completion === null ? null : outputTokens + completion;
    }
    return response;
  };
  const adapter = harnessEvaluationAdapter({ evidence: 'live', identity: `ollama:${options.model}`, model: options.model, providerId: 'ollama',
    registry: () => new ModelRegistry([{ id: 'ollama', kind: 'local', baseUrl: `${options.endpoint}/v1` }], localFetch,
      { probeTimeoutMs: Math.min(options.timeoutMs, 5000), requestTimeoutMs: options.timeoutMs, maxRoutes: 1 }),
    usage: () => ({ modelCalls, inputTokens, outputTokens }) });
  const dataset = { ...AGENT_EVALUATION_DATASET, cases: AGENT_EVALUATION_DATASET.cases
    .filter(item => options.cases.includes(item.id)).map(item => ({ ...item, timeoutMs: options.timeoutMs })) };
  const report = await runAgentEvaluation(dataset, adapter);
  if (await installedDigest() !== modelDigest) throw new Error('EVALUATION_MODEL_IDENTITY_CHANGED');
  return { ...report, localIdentity: { modelId: options.model, modelDigest, endpointOrigin: endpoint.origin, evaluatedAt: new Date().toISOString() } };
}
