import assert from 'node:assert/strict';
import test from 'node:test';
import { LocalDiagnostics } from '../src/local-diagnostics.js';
import { ModelRegistry } from '../src/models.js';

const config = { id: 'private-provider', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' } as const;
const messages = [{ role: 'user', content: 'private prompt' }];

test('provider discovery and chat emit correlated bounded usage without content or identities', async () => {
  const diagnostics = new LocalDiagnostics();
  diagnostics.setEnabled(true);
  let requests = 0;
  const fetcher = (async (url: string | URL | Request) => {
    requests++;
    return String(url).endsWith('/models') ? Response.json({ data: [{ id: 'private-model' }] }) :
      Response.json({ choices: [{ message: { content: 'private output' } }], usage: { prompt_tokens: 4, completion_tokens: 6, secret: 'private secret' } });
  }) as typeof fetch;
  const registry = new ModelRegistry([config], fetcher, { diagnostics });
  await diagnostics.withTrace(() => registry.chat('local-only', messages));
  const events = diagnostics.snapshot().events;
  assert.equal(requests, 2);
  assert.deepEqual(events.map(event => event.operation), ['provider.discover', 'model.chat']);
  assert.equal(events[0]!.traceId, events[1]!.traceId);
  assert.equal(events[1]!.inputTokens, 4);
  assert.equal(events[1]!.outputTokens, 6);
  assert.doesNotMatch(JSON.stringify(events), /private|127\.0\.0/);
});

test('failed route attempts are recorded before fallback without additional requests', async () => {
  const diagnostics = new LocalDiagnostics();
  diagnostics.setEnabled(true);
  let requests = 0;
  const fetcher = (async (url: string | URL | Request) => {
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'model' }] });
    requests++;
    return String(url).includes('11434') ? new Response(null, { status: 401 }) : Response.json({ choices: [] });
  }) as typeof fetch;
  const registry = new ModelRegistry([config, { ...config, id: 'second', baseUrl: 'http://127.0.0.1:11435/v1' }], fetcher, { diagnostics });
  await diagnostics.withTrace(() => registry.chat('local-only', messages));
  assert.equal(requests, 2);
  assert.deepEqual(diagnostics.snapshot().events.filter(event => event.operation === 'model.chat').map(event => event.outcome), ['failed', 'ok']);
});

test('stream spans finish on consumption and cancellation', async () => {
  const diagnostics = new LocalDiagnostics();
  diagnostics.setEnabled(true);
  const fetcher = (async (url: string | URL | Request) => String(url).endsWith('/models') ?
    Response.json({ data: [{ id: 'model' }] }) : new Response('data: hello\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })) as typeof fetch;
  const registry = new ModelRegistry([config], fetcher, { diagnostics });
  const response = await diagnostics.withTrace(() => registry.streamChat('local-only', messages));
  await response.text();
  const cancelled = await diagnostics.withTrace(() => registry.streamChat('local-only', messages));
  await cancelled.body!.cancel();
  assert.deepEqual(diagnostics.snapshot().events.filter(event => event.operation === 'model.stream').map(event => event.outcome), ['ok', 'cancelled']);
});

test('disabled diagnostics produce no events and malformed usage cannot enter the buffer', async () => {
  const diagnostics = new LocalDiagnostics();
  const fetcher = (async (url: string | URL | Request) => String(url).endsWith('/models') ?
    Response.json({ data: [{ id: 'model' }] }) : Response.json({ choices: [], usage: { prompt_tokens: 'private', completion_tokens: -10 } })) as typeof fetch;
  const registry = new ModelRegistry([config], fetcher, { diagnostics });
  await registry.chat('local-only', messages);
  assert.deepEqual(diagnostics.snapshot().events, []);
  diagnostics.setEnabled(true);
  await registry.chat('local-only', messages);
  const event = diagnostics.snapshot().events.find(item => item.operation === 'model.chat')!;
  assert.equal(event.inputTokens, undefined);
  assert.equal(event.outputTokens, undefined);
});

test('Responses completion usage reaches chat and streaming diagnostic spans', async () => {
  const diagnostics = new LocalDiagnostics();
  diagnostics.setEnabled(true);
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const request = url instanceof Request ? url : new Request(url, init);
    if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'model' }] });
    const body = await request.json() as { stream?: boolean };
    if (body.stream) return new Response([
      'data: {"type":"response.output_text.delta","delta":"private output"}', '',
      'data: {"type":"response.completed","response":{"usage":{"input_tokens":8,"output_tokens":3,"secret":"private"}}}', '', ''
    ].join('\n'), { headers: { 'content-type': 'text/event-stream' } });
    return Response.json({ status: 'completed', output_text: 'private output', output: [], usage: { input_tokens: 5, output_tokens: 2 } });
  }) as typeof fetch;
  const registry = new ModelRegistry([{ ...config, apiKey: 'test-only-key', protocol: 'openai-responses', modelCapabilities: {
    model: { capabilities: ['chat'] }
  } }], fetcher, { diagnostics });
  await registry.chat('local-only', messages);
  const response = await registry.streamChat('local-only', messages);
  await response.text();
  const events = diagnostics.snapshot().events.filter(event => event.operation === 'model.chat' || event.operation === 'model.stream');
  assert.deepEqual(events.map(({ operation, inputTokens, outputTokens }) => ({ operation, inputTokens, outputTokens })), [
    { operation: 'model.chat', inputTokens: 5, outputTokens: 2 },
    { operation: 'model.stream', inputTokens: 8, outputTokens: 3 }
  ]);
  assert.doesNotMatch(JSON.stringify(events), /private/);
});
