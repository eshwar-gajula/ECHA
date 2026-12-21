import { parseEvaluationArgs } from '../src/agent-evaluation-cli.js';
import { ModelRegistry } from '../src/models.js';
import { modelQualityRegistryAdapter, runModelQualityEvaluation } from '../src/model-quality-evaluation.js';
import { qualityLocalFetch } from '../src/quality-local-fetch.js';
import { qualityRunIdentity } from '../src/quality-run-identity.js';

// Explicit consent is required even when a local model is already running.
try {
  const args = process.argv.slice(2);
  if (!args.includes('--run-local-evaluation') || args.filter(arg => arg === '--run-local-evaluation').length !== 1 || args.includes('--cases')) {
    throw new Error('QUALITY_CONSENT_REQUIRED');
  }
  const options = parseEvaluationArgs(args.filter(arg => arg !== '--run-local-evaluation'));
  const endpoint = new URL(options.endpoint);
  const metadata = await fetch(new URL('/api/show', endpoint), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: options.model }),
    redirect: 'error', signal: AbortSignal.timeout(Math.min(options.timeoutMs, 5000))
  });
  if (!metadata.ok || !metadata.body) { await metadata.body?.cancel(); throw new Error('QUALITY_MODEL_UNAVAILABLE'); }
  const reader = metadata.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 2_000_000) throw new Error('QUALITY_METADATA_LIMIT');
      chunks.push(chunk.value);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  const info: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!info || typeof info !== 'object' || Array.isArray(info) || 'remote_model' in info || 'remote_host' in info) {
    throw new Error('QUALITY_REMOTE_MODEL_DENIED');
  }
  // Restrict every registry request to the validated literal loopback origin.
  const localFetch = qualityLocalFetch(endpoint.origin, options.model);
  // The evaluation explicitly probes these capabilities for this model. The
  // declaration enables the test requests and does not certify their results.
  const registry = new ModelRegistry([{ id: 'ollama', kind: 'local', baseUrl: `${endpoint.origin}/v1`,
    modelCapabilities: { [options.model]: { capabilities: ['chat', 'structured-output', 'tools'] } } }], localFetch,
    { probeTimeoutMs: Math.min(options.timeoutMs, 5000), requestTimeoutMs: options.timeoutMs, maxRoutes: 1 });
  const report = await runModelQualityEvaluation(modelQualityRegistryAdapter(registry, options.model, 'live-local-ollama'), true, options.timeoutMs);
  process.stdout.write(JSON.stringify({ ...report, runIdentity: qualityRunIdentity(options.model, info) }, null, 2) + '\n');
  if (report.results.some(result => !result.correct)) process.exitCode = 1;
} catch {
  process.stderr.write('QUALITY_EVALUATION_FAILED. Supply --run-local-evaluation --model <local-ollama-model> and optionally --endpoint http://127.0.0.1:<port> --timeout-ms <1000-120000>.\n');
  process.exitCode = 2;
}
