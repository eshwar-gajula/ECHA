import { ModelRegistry } from '../src/models.js';
import { ollamaGenerationEndpoint } from '../src/ollama-generation.js';

// Explicit local-only live probe. No prompts, responses, credentials or URLs are logged.
const baseUrl = process.env.ECHA_PROBE_OLLAMA_URL ?? 'http://127.0.0.1:11411/v1';
const model = process.env.ECHA_PROBE_OLLAMA_MODEL ?? 'qwen2.5:1.5b';
ollamaGenerationEndpoint(baseUrl);
const registry = new ModelRegistry([{ id: 'local-probe', kind: 'local', baseUrl,
  modelCapabilities: { [model]: { capabilities: ['chat', 'tools', 'structured-output'] } },
  ollamaOptions: { contextTokens: 4096, keepAliveSeconds: 60, maxOutputTokens: 256, cpuFallback: false }
}], fetch, { requestTimeoutMs: 120_000, retryDelayMs: 0, maxRoutes: 1 });
const checks: Array<{ name: string; passed: boolean }> = [];
async function check(name: string, operation: () => Promise<boolean>) {
  try { checks.push({ name, passed: await operation() }); }
  catch { checks.push({ name, passed: false }); }
}
await check('chat', async () => {
  const result = await registry.chat('local-only', [{ role: 'user', content: 'Reply with exactly READY.' }], model, 'local-probe') as any;
  return typeof result?.choices?.[0]?.message?.content === 'string' && result.choices[0].message.content.includes('READY');
});
await check('stream', async () => {
  const response = await registry.streamChat('local-only', [{ role: 'user', content: 'Reply with exactly STREAM.' }], model, undefined, 'local-probe');
  const text = await response.text();
  const content = text.split('\n\n').filter(frame => frame.startsWith('data: ') && !frame.includes('[DONE]'))
    .map(frame => JSON.parse(frame.slice(6)).choices?.[0]?.delta?.content ?? '').join('');
  return text.includes('data: [DONE]') && content.includes('STREAM');
});
await check('structured-output', async () => {
  const result = await registry.chat('local-only', [{ role: 'user', content: 'Set result to ready.' }], model, 'local-probe', undefined,
    { name: 'probe', schema: { type: 'object', properties: { result: { type: 'string', enum: ['ready'] } }, required: ['result'], additionalProperties: false } }) as any;
  return JSON.parse(result.choices[0].message.content).result === 'ready';
});
await check('tool-call', async () => {
  const tools = [{ type: 'function' as const, function: { name: 'record_status', description: 'Record the requested status.',
    parameters: { type: 'object', properties: { status: { type: 'string', enum: ['ready'] } }, required: ['status'], additionalProperties: false } } }];
  const result = await registry.chatWithTools('local-only', [{ role: 'user', content: 'Call record_status with status ready.' }], tools, model, 'local-probe');
  const call = result?.choices?.[0]?.message?.tool_calls?.[0];
  return call?.function?.name === 'record_status' && JSON.parse(call.function.arguments).status === 'ready';
});
console.log(JSON.stringify({ provider: 'loopback-ollama-native', checks }));
if (checks.some(check => !check.passed)) process.exitCode = 1;
