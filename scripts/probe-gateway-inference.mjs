import { ModelRegistry, providersFromEnvironment } from '../dist/models.js';

const marker = `ECHA_GATEWAY_PROBE_${crypto.randomUUID().replaceAll('-', '')}`;
const registry = new ModelRegistry(providersFromEnvironment(process.env), fetch, {
  probeTimeoutMs: 15_000,
  requestTimeoutMs: 30_000,
  retryDelayMs: 0,
  maxRoutes: 1
});
const probes = await registry.discover(true);
const results = [];

for (const providerId of ['freellmapi', 'omniroute']) {
  const probe = probes.find(entry => entry.providerId === providerId);
  if (!probe || probe.status !== 'available') {
    results.push({ provider: providerId, discovery: probe?.status ?? 'unavailable', inference: 'not-run' });
    continue;
  }
  const model = probe.models.find(entry => entry.id === 'auto') ?? probe.models.find(entry => entry.id === 'auto/best-fast');
  if (!model) {
    results.push({ provider: providerId, discovery: 'available', inference: 'not-run', reason: 'auto-model-unavailable',
      sampleModelIds: probe.models.slice(0, 5).map(entry => entry.id) });
    continue;
  }
  try {
    const response = await registry.chat('cloud-assisted', [
      { role: 'user', content: `Reply with exactly ${marker}.` }
    ], model.id, providerId);
    const text = response?.choices?.[0]?.message?.content;
    results.push({ provider: providerId, discovery: 'available', inference: typeof text === 'string' && text.includes(marker) ? 'passed' : 'marker-missing' });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const safeError = /^PROVIDER_HTTP_\d+$/.test(message) || ['NO_AVAILABLE_MODEL', 'MODEL_UNAVAILABLE_OR_FORBIDDEN'].includes(message)
      ? message : 'PROVIDER_FAILED';
    results.push({ provider: providerId, discovery: 'available', inference: 'failed', error: safeError });
  }
}

console.log(JSON.stringify({ checks: results }));
process.exitCode = results.length === 2 && results.every(result => result.inference === 'passed') ? 0 : 1;
