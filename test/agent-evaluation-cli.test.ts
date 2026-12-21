import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { runLocalEvaluation } from '../src/agent-evaluation-cli.js';

test('local evaluation checks only the selected Ollama model and reaches inference', async () => {
  const checked: string[] = [];
  let calls = 0;
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown> : {};
    response.setHeader('content-type', 'application/json');
    if (request.url === '/api/show' && request.method === 'POST') {
      checked.push(String(body.model));
      response.end(JSON.stringify({ capabilities: ['completion', 'tools'] }));
    } else if (request.url === '/api/tags' && request.method === 'GET') {
      response.end(JSON.stringify({ models: [{ name: 'fixture', digest: 'a'.repeat(64) }] }));
    } else if (request.url === '/v1/models' && request.method === 'GET') {
      response.end(JSON.stringify({ data: [{ id: 'fixture' }, { id: 'unrelated' }] }));
    } else if (request.url === '/v1/chat/completions' && request.method === 'POST') {
      calls++;
      response.end(JSON.stringify({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
        name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'ORBIT' })
      } }] } }], usage: { prompt_tokens: 7, completion_tokens: 3 } }));
    } else {
      response.statusCode = 404;
      response.end('{}');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const report = await runLocalEvaluation({ model: 'fixture', endpoint: `http://127.0.0.1:${address.port}`,
      cases: ['instruction-exact'], timeoutMs: 15000 });
    assert.equal(report.results[0]?.correct, true, JSON.stringify(report.results[0]));
    assert.equal(report.localIdentity.modelId, 'fixture');
    assert.equal(report.localIdentity.modelDigest, 'a'.repeat(64));
    assert.equal(report.localIdentity.endpointOrigin, `http://127.0.0.1:${address.port}`);
    assert.ok(calls > 0);
    assert.equal(report.results[0]?.modelCalls, calls);
    assert.equal(report.results[0]?.inputTokens, 7 * calls);
    assert.ok(checked.length >= 2);
    assert.deepEqual([...new Set(checked)], ['fixture']);
  } finally {
    server.close();
    await once(server, 'close');
  }
});

test('local evaluation refuses to attest a tag reassigned during inference', async () => {
  let tags = 0;
  const server = createServer(async (request, response) => {
    for await (const _chunk of request) { /* Consume request body. */ }
    response.setHeader('content-type', 'application/json');
    if (request.url === '/api/tags') {
      response.end(JSON.stringify({ models: [{ name: 'fixture', digest: (++tags === 1 ? 'a' : 'b').repeat(64) }] }));
    } else if (request.url === '/api/show') response.end(JSON.stringify({ capabilities: ['completion', 'tools'] }));
    else if (request.url === '/v1/models') response.end(JSON.stringify({ data: [{ id: 'fixture' }] }));
    else if (request.url === '/v1/chat/completions') response.end(JSON.stringify({ choices: [{ message: { tool_calls: [{
      type: 'function', function: { name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'ORBIT' }) }
    }] } }] }));
    else { response.statusCode = 404; response.end('{}'); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    await assert.rejects(runLocalEvaluation({ model: 'fixture', endpoint: `http://127.0.0.1:${address.port}`,
      cases: ['instruction-exact'], timeoutMs: 15000 }), /EVALUATION_MODEL_IDENTITY_CHANGED/u);
  } finally { server.close(); await once(server, 'close'); }
});
