import { ModelRegistry, providersFromEnvironment } from '../dist/models.js';
import { inspectProviderStream } from './provider-stream-probe.mjs';

// Explicit operator probe. Only synthetic prompts are sent to configured providers.
// No credentials, provider response bodies, or exception messages are printed.
const requested = process.argv.slice(2);
const supported = ['ollama', 'ollama-custom', 'freellmapi', 'omniroute'];
if (!requested.length || requested.some(id => !supported.includes(id)) || new Set(requested).size !== requested.length) {
  console.error('Usage: node scripts/probe-provider-capabilities.mjs <ollama|ollama-custom|freellmapi|omniroute> [...]');
  process.exitCode = 2;
} else {
  // The probe explicitly attempts capabilities whose support discovery cannot
  // establish. These declarations apply only to this process and model.
  const configs = providersFromEnvironment(process.env).filter(config => requested.includes(config.id)).map(config => ({
    ...config, modelCapabilities: { ...config.modelCapabilities,
      ...Object.fromEntries((config.id.startsWith('ollama') ? ['qwen2.5:1.5b'] : ['auto', 'auto/best-fast'])
        .map(id => [id, { capabilities: ['chat', 'tools', 'structured-output'] }])) }
  }));
  const registry = new ModelRegistry(configs, fetch, { probeTimeoutMs: 15_000, requestTimeoutMs: 60_000, retryDelayMs: 0, maxRoutes: 1 });
  const probes = await registry.discover(true);
  const results = [];
  for (const provider of requested) {
    const probe = probes.find(item => item.providerId === provider);
    const model = provider.startsWith('ollama') ? 'qwen2.5:1.5b' :
      (['auto', 'auto/best-fast'].find(id => probe?.models.some(item => item.id === id)) ?? 'auto');
    const checks = { discovery: probe?.status === 'available' ? (probe.models.some(item => item.id === model) ? 'passed' : 'model-unavailable') : (probe?.status ?? 'unavailable') };
    const privacy = provider.startsWith('ollama') ? 'local-only' : 'cloud-assisted';
    if (checks.discovery === 'passed') {
      async function check(name, work) {
        const started = performance.now();
        try { checks[name] = await work() ? 'passed' : 'invalid-result'; }
        catch (error) {
          const code = error instanceof Error ? error.message : '';
          checks[name] = /^(?:PROVIDER_HTTP_\d{3}|PROVIDER_CIRCUIT_OPEN|NO_AVAILABLE_MODEL|MODEL_UNAVAILABLE_OR_FORBIDDEN|STRUCTURED_OUTPUT_UNSUPPORTED|INVALID_STRUCTURED_OUTPUT|PROVIDER_FAILED)$/u.test(code) ? code : 'failed';
        }
        checks[name + 'Ms'] = Math.round(performance.now() - started);
      }
      await check('chat', async () => {
        const result = await registry.chat(privacy, [{ role: 'user', content: 'Reply with exactly READY.' }], model, provider);
        return result?.choices?.[0]?.message?.content?.includes('READY');
      });
      await check('stream', async () => {
        const response = await registry.streamChat(privacy, [{ role: 'user', content: 'Reply with exactly this text: STREAM one two three four five.' }], model, undefined, provider);
        const summary = await inspectProviderStream(response);
        checks.streamSummary = summary;
        return summary.status === 'passed';
      });
      await check('structured', async () => {
        const result = await registry.chat(privacy, [{ role: 'user', content: 'Set answer to 7.' }], model, provider, undefined,
          { name: 'probe_answer', schema: { type: 'object', properties: { answer: { type: 'integer' } }, required: ['answer'], additionalProperties: false } });
        return JSON.parse(result?.choices?.[0]?.message?.content)?.answer === 7;
      });
      await check('tools', async () => {
        const result = await registry.chatWithTools(privacy, [{ role: 'user', content: 'Call add_numbers with a=2 and b=3. Use the tool.' }], [{
          type: 'function', function: { name: 'add_numbers', description: 'Add two integers', parameters: { type: 'object',
            properties: { a: { type: 'integer' }, b: { type: 'integer' } }, required: ['a', 'b'], additionalProperties: false } }
        }], model, provider);
        const call = result?.choices?.[0]?.message?.tool_calls?.[0]?.function;
        const args = typeof call?.arguments === 'string' ? JSON.parse(call.arguments) : call?.arguments;
        return call?.name === 'add_numbers' && args?.a === 2 && args?.b === 3;
      });
    }
    results.push({ provider, checks });
  }
  console.log(JSON.stringify({ checks: results }));
  if (results.some(({ checks }) => ['discovery', 'chat', 'stream', 'structured', 'tools'].some(key => checks[key] !== 'passed'))) process.exitCode = 1;
}
