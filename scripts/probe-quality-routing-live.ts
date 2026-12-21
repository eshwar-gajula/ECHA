import { readEvaluationReportFile } from '../src/evaluation-report-file.js';
import { ModelRegistry } from '../src/models.js';
import { isJsonObject } from '../src/json-schema.js';

// Explicit operator-selected reports only. This probe sends synthetic text to
// the exact loopback Ollama origin bound into both reports.
try {
  const paths = process.argv.slice(2);
  if (paths.length !== 2) throw new Error('TWO_REPORTS_REQUIRED');
  const reports = await Promise.all(paths.map(readEvaluationReportFile));
  const identities = reports.map(report => {
    if (!isJsonObject(report) || !isJsonObject(report.localIdentity) || !Array.isArray(report.results) ||
        typeof report.localIdentity.modelId !== 'string' || typeof report.localIdentity.modelDigest !== 'string' ||
        typeof report.localIdentity.endpointOrigin !== 'string') throw new Error('REPORT_IDENTITY_UNAVAILABLE');
    return { model: report.localIdentity.modelId, digest: report.localIdentity.modelDigest,
      origin: report.localIdentity.endpointOrigin, correct: report.results.filter(result => isJsonObject(result) && result.correct === true).length };
  }).sort((a, b) => a.correct - b.correct);
  const [lower, higher] = identities;
  if (!lower || !higher || lower.model === higher.model || lower.origin !== higher.origin || lower.correct >= higher.correct) {
    throw new Error('DISTINCT_COMPARABLE_REPORTS_REQUIRED');
  }
  const origin = new URL(lower.origin);
  if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || !origin.port || origin.origin !== lower.origin) throw new Error('LOOPBACK_REQUIRED');
  const invoked: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? new Request(input, init) : new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== origin.origin || !['/v1/models', '/api/tags', '/api/show', '/v1/chat/completions'].includes(url.pathname) || url.search || url.hash) {
      throw new Error('PROBE_NETWORK_DENIED');
    }
    if (url.pathname === '/v1/chat/completions') {
      const body: unknown = await request.clone().json();
      if (!isJsonObject(body) || typeof body.model !== 'string' || !identities.some(item => item.model === body.model)) throw new Error('PROBE_MODEL_DENIED');
      invoked.push(body.model);
    }
    const response = await fetch(request, { redirect: 'error' });
    if (url.pathname === '/v1/models' && response.ok) {
      const catalog: unknown = await response.json();
      if (!isJsonObject(catalog) || !Array.isArray(catalog.data)) throw new Error('CATALOG_UNAVAILABLE');
      // Keep the lower-scored candidate first, so a successful selection
      // demonstrates that quality routing changed the catalog ordering.
      return Response.json({ ...catalog, data: identities.flatMap(item => catalog.data.filter((entry: unknown) => isJsonObject(entry) && entry.id === item.model)) });
    }
    return response;
  };
  const registry = new ModelRegistry([{ id: 'ollama', kind: 'local', baseUrl: `${origin.origin}/v1` }], fetcher,
    { maxRoutes: 1, probeTimeoutMs: 5000, requestTimeoutMs: 60_000 });
  try {
    registry.setLocalAgentQualityReports(reports);
    const catalog = await registry.discoverForPrivacy('local-only');
    const models = catalog.flatMap(probe => probe.models);
    for (const identity of identities) {
      if (!models.some(model => model.id === identity.model && model.localModelDigest === identity.digest && model.capabilities?.includes('tools'))) {
        throw new Error('INSTALLED_IDENTITY_OR_CAPABILITY_MISMATCH');
      }
    }
    const tools = [{ type: 'function' as const, function: { name: 'record_result', description: 'Record the sum as an integer.',
      parameters: { type: 'object', required: ['sum'], properties: { sum: { type: 'integer' } }, additionalProperties: false } } }];
    const messages = [{ role: 'user', content: 'Add 2 and 3. Call record_result with the sum.' }];
    const automatic = await registry.chatWithTools('local-only', messages, tools);
    const explicit = await registry.chatWithTools('local-only', messages, tools, lower.model, 'ollama');
    if (invoked.length !== 2 || invoked[0] !== higher.model || invoked[1] !== lower.model) throw new Error('ROUTING_SELECTION_MISMATCH');
    const hasCall = (response: unknown): boolean => isJsonObject(response) && Array.isArray(response.choices) &&
      isJsonObject(response.choices[0]) && isJsonObject(response.choices[0].message) &&
      Array.isArray(response.choices[0].message.tool_calls) && response.choices[0].message.tool_calls.length > 0;
    if (!hasCall(automatic) || !hasCall(explicit)) throw new Error('TOOL_CALL_NOT_RETURNED');
    process.stdout.write(JSON.stringify({ evidence: 'live-local-inference', automaticModel: invoked[0], explicitModel: invoked[1],
      automaticToolCallReturned: hasCall(automatic), explicitToolCallReturned: hasCall(explicit),
      scores: identities.map(({ model, correct }) => ({ model, correct })), identityMatched: true }, null, 2) + '\n');
  } finally { registry.dispose(); }
} catch (error) {
  const message = error instanceof Error && /^[A-Z_]+$/u.test(error.message) ? error.message : 'QUALITY_ROUTING_PROBE_FAILED';
  process.stderr.write(message + '\n');
  process.exitCode = 1;
}
