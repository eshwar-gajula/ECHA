import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { McpHttpClient } from '../src/mcp-http.js';
import type { McpProgress } from '../src/mcp-progress.js';

test('HTTP MCP receives bounded numeric progress incrementally and closes the stream on matching result', async () => {
  let streamClosed = false;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk as Buffer);
    const call = JSON.parse(Buffer.concat(chunks).toString()) as {
      id?: number; method: string; params?: { _meta?: { progressToken?: string } }
    };
    if (call.id === undefined) { res.writeHead(202).end(); return; }
    const schema = { type: 'object', properties: {}, additionalProperties: false };
    if (call.method !== 'tools/call') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ jsonrpc: '2.0', id: call.id, result: call.method === 'initialize'
        ? { protocolVersion: '2025-11-25', capabilities: { tools: {} } } : { tools: [{ name: 'run', inputSchema: schema }] } }));
      return;
    }
    const token = call.params?._meta?.progressToken;
    assert.match(token ?? '', /^[0-9a-f-]{36}$/u);
    res.setHeader('content-type', 'text/event-stream');
    res.on('close', () => { streamClosed = true; });
    const frame = (value: unknown) => 'data: ' + JSON.stringify(value) + '\r\n\r\n';
    const progress = (progressToken: unknown, value: number) => frame({ jsonrpc: '2.0', method: 'notifications/progress',
      params: { progressToken, progress: value, total: 4, message: 'private server text' } });
    const first = ': heartbeat\r\n\r\n' + progress('wrong', 1) + progress(token, 1);
    res.write(first.slice(0, 11)); res.write(first.slice(11));
    setTimeout(() => {
      res.write(progress(token, 1) + progress(token, 3) + frame({ jsonrpc: '2.0', id: 999, result: {} }));
      res.write(frame({ jsonrpc: '2.0', id: call.id, result: { content: [{ type: 'text', text: 'done' }] } }));
      // Keep the connection open to prove the client does not wait for EOF.
    }, 10);
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('NO_PORT');
  const client = await McpHttpClient.connect({ url: 'http://127.0.0.1:' + address.port, allowedTools: ['run'], timeoutMs: 3000 });
  try {
    const updates: McpProgress[] = [];
    const result = await client.callTool('run', {}, undefined, update => { updates.push(update); if (update.progress === 1) throw new Error('listener failed'); });
    assert.equal(result.content[0]?.text, 'done');
    assert.deepEqual(updates, [{ progress: 1, total: 4 }, { progress: 3, total: 4 }]);
    for (let i = 0; i < 50 && !streamClosed; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(streamClosed, true);
  } finally { await client.close(); server.close(); await once(server, 'close'); }
});

test('HTTP MCP cancels a stalled stream and rejects oversized streams', async () => {
  let mode: 'cancel' | 'large' = 'cancel';
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk as Buffer);
    const call = JSON.parse(Buffer.concat(chunks).toString()) as { id?: number; method: string };
    if (call.id === undefined) { res.writeHead(202).end(); return; }
    if (call.method === 'tools/call') {
      res.setHeader('content-type', 'text/event-stream');
      res.write(mode === 'large' ? 'data: ' + 'x'.repeat(2000) : ': waiting\n\n');
      return;
    }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ jsonrpc: '2.0', id: call.id, result: call.method === 'initialize'
      ? { protocolVersion: '2025-11-25', capabilities: { tools: {} } }
      : { tools: [{ name: 'run', inputSchema: { type: 'object', properties: {}, additionalProperties: false } }] } }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('NO_PORT');
  const client = await McpHttpClient.connect({ url: 'http://127.0.0.1:' + address.port, allowedTools: ['run'], maxResponseBytes: 1024 });
  try {
    const controller = new AbortController();
    const pending = client.callTool('run', {}, controller.signal);
    const timer = setTimeout(() => controller.abort(), 50);
    try { await assert.rejects(pending, error => error instanceof Error && error.name === 'AbortError'); }
    finally { clearTimeout(timer); }
    mode = 'large';
    await assert.rejects(client.callTool('run', {}), /MCP_RESPONSE_TOO_LARGE/u);
  } finally { await client.close(); server.close(); await once(server, 'close'); }
});
