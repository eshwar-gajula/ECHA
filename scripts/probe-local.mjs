import { ModelRegistry, providersFromEnvironment } from '../dist/models.js';

const registry = new ModelRegistry(providersFromEnvironment(process.env));
const probes = await registry.discover(true);
const local = probes.filter(probe => probe.providerId.startsWith('ollama'));
console.log(JSON.stringify({ providers: local.map(probe => ({ id: probe.providerId, status: probe.status, models: probe.models.map(model => model.id) })) }));
const model = local.flatMap(probe => probe.models).find(entry => entry.id === 'qwen2.5:1.5b');
if (!model) throw new Error('qwen2.5:1.5b is not available on a discovered local Ollama endpoint');
const start = performance.now();
const result = await registry.chat('local-only', [{ role: 'user', content: 'Reply with exactly READY.' }], model.id);
const elapsedMs = Math.round(performance.now() - start);
const text = result?.choices?.[0]?.message?.content;
if (typeof text !== 'string' || !text.includes('READY')) throw new Error('Local response did not satisfy probe');
console.log(JSON.stringify({ model: model.id, provider: model.providerId, elapsedMs, validatedResponse: true }));
