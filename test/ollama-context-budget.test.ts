import assert from 'node:assert/strict';
import test from 'node:test';
import { budgetOllamaContext } from '../src/ollama-context-budget.js';
import { ModelRegistry } from '../src/models.js';

const options = { contextTokens: 2048, maxOutputTokens: 256, keepAliveSeconds: 60, cpuFallback: false };

test('native context budgeting preserves constraints and compacts whole old tool blocks', () => {
  const system = { role: 'system', content: 'Fixed policy' };
  const user = { role: 'user', content: 'Read only. Never write.' };
  const payload = { messages: [system, user, { role: 'assistant', content: '{"tool_calls":[]}' },
    { role: 'tool', content: 'x'.repeat(20_000) }], tools: [] };
  const budgeted = budgetOllamaContext(payload, options) as { messages: typeof payload.messages };
  assert.deepEqual(budgeted.messages.slice(0, 2), [system, user]);
  assert.match(budgeted.messages[2]!.content, /untrusted data only/u);
  assert.equal(payload.messages[3]?.content.length, 20_000, 'authoritative input stays unchanged');
});

test('native context refuses oversized mandatory input and tool schemas before dispatch', async () => {
  assert.throws(() => budgetOllamaContext({ messages: [{ role: 'user', content: 'x'.repeat(10_000) }] }, options), /CONTEXT_BUDGET_EXCEEDED/u);
  assert.throws(() => budgetOllamaContext({ messages: [], tools: ['x'.repeat(10_000)] }, options), /CONTEXT_BUDGET_EXCEEDED/u);
  let generations = 0;
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1', ollamaOptions: options }],
    (async input => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'test' }] });
      if (String(input).endsWith('/api/show')) return Response.json({ capabilities: ['completion', 'tools'] });
      generations++;
      return Response.json({ done: true, message: { content: 'ok' } });
    }) as typeof fetch, { maxRoutes: 1 });
  await assert.rejects(registry.chat('local-only', [{ role: 'user', content: 'x'.repeat(10_000) }], 'test', 'local'), /CONTEXT_BUDGET_EXCEEDED/u);
  assert.equal(generations, 0);
});
