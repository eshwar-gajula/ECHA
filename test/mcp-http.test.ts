import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Value } from 'typebox/value';
import { mcpToolListSchema, mcpToolResultSchema } from '../src/mcp-api-contracts.js';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { McpHttpClient } from '../src/mcp-http.js';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';

test('Streamable HTTP MCP uses authenticated session, filters tools and closes session', async () => {
  const methods: string[] = []; let closed = false;
  const server = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer fixture-secret');
    if (req.method === 'DELETE') { assert.equal(req.headers['mcp-session-id'], 'session-1'); closed = true; res.writeHead(204).end(); return; }
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk as Buffer);
    const call = JSON.parse(Buffer.concat(chunks).toString()) as { id?: number; method: string; params?: { name?: string; arguments?: { value?: string } } };
    methods.push(call.method);
    if (call.method !== 'initialize') assert.equal(req.headers['mcp-session-id'], 'session-1');
    res.setHeader('content-type', 'application/json');
    if (call.method === 'initialize') res.setHeader('mcp-session-id', 'session-1');
    if (call.id === undefined) { res.writeHead(202).end(); return; }
    const schema = { type: 'object', additionalProperties: false, required: ['value'], properties: { value: { type: 'string', maxLength: 100 } } };
    const result = call.method === 'initialize' ? { protocolVersion: '2025-11-25', capabilities: { tools: {} } }
      : call.method === 'tools/list' ? { tools: [{ name: 'echo', inputSchema: schema }, { name: 'denied', inputSchema: schema }, { name: 'unsupported', inputSchema: { type: 'object', oneOf: [{ type: 'object' }] } }] }
      : { content: [{ type: 'text', text: call.params?.arguments?.value }] };
    res.end(JSON.stringify({ jsonrpc: '2.0', id: call.id, result }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('NO_PORT');
  try {
    const client = await McpHttpClient.connect({ url: `http://127.0.0.1:${address.port}/mcp`, bearerToken: 'fixture-secret', allowedTools: ['echo', 'unsupported'] });
    assert.deepEqual(client.listTools().map(tool => tool.name), ['echo']);
    assert.equal((await client.callTool('echo', { value: 'hello' })).content[0]?.text, 'hello');
    await assert.rejects(client.callTool('echo', { value: 'hello', unexpected: true }), /MCP_ARGUMENTS_INVALID/);
    await assert.rejects(client.callTool('denied', {}), /MCP_TOOL_DENIED/);
    await assert.rejects(client.callTool('unsupported', {}), /MCP_TOOL_DENIED/);
    await client.close();
    assert.equal(closed, true);
    assert.deepEqual(methods, ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
  } finally { server.close(); await once(server, 'close'); }
});

test('Streamable HTTP MCP rejects insecure remote URLs before network access', async () => {
  await assert.rejects(McpHttpClient.connect({ url: 'http://example.com/mcp', allowedTools: [] }), /MCP_HTTP_URL_INVALID/);
});

test('authenticated project MCP API calls an explicitly allowed Streamable HTTP tool', async () => {
  const previous = [process.env.ECHA_MCP_TRANSPORT, process.env.ECHA_MCP_URL, process.env.ECHA_MCP_BEARER_TOKEN, process.env.ECHA_MCP_ALLOWED_TOOLS];
  const methods: string[] = [];
  const server = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer api-fixture');
    if (req.method === 'DELETE') { res.writeHead(204).end(); return; }
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk as Buffer);
    const call = JSON.parse(Buffer.concat(chunks).toString()) as { id?: number; method: string; params?: { arguments?: { value?: string } } };
    methods.push(call.method);
    if (call.method !== 'initialize') assert.equal(req.headers['mcp-session-id'], 'api-session');
    res.setHeader('content-type', 'application/json');
    if (call.method === 'initialize') res.setHeader('mcp-session-id', 'api-session');
    if (call.id === undefined) { res.writeHead(202).end(); return; }
    const result = call.method === 'initialize' ? { protocolVersion: '2025-11-25', capabilities: { tools: {} } }
      : call.method === 'tools/list' ? { tools: [{ name: 'echo', inputSchema: { type: 'object', additionalProperties: false, required: ['value'], properties: { value: { type: 'string', maxLength: 100 } } } }] }
      : { content: [{ type: 'text', text: call.params?.arguments?.value }] };
    res.end(JSON.stringify({ jsonrpc: '2.0', id: call.id, result }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('NO_PORT');
  process.env.ECHA_MCP_TRANSPORT = 'http'; process.env.ECHA_MCP_URL = `http://127.0.0.1:${address.port}/mcp`;
  process.env.ECHA_MCP_BEARER_TOKEN = 'api-fixture'; process.env.ECHA_MCP_ALLOWED_TOOLS = 'echo';
  const store = new Store(':memory:');
  try {
    const project = store.createProject('HTTP MCP');
    const app = createApi(store, 'p'.repeat(32));
    const headers = { authorization: `Bearer ${'p'.repeat(32)}`, 'content-type': 'application/json' };
    assert.equal((await app.request(`/v1/projects/${project.id}/mcp/tools`)).status, 401);
    const listed = await app.request(`/v1/projects/${project.id}/mcp/tools`, { headers });
    assert.equal(Value.Check(mcpToolListSchema, await listed.clone().json()), true);
    assert.deepEqual(((await listed.json()) as { tools: Array<{ name: string }> }).tools.map(tool => tool.name), ['echo']);
    const called = await app.request(`/v1/projects/${project.id}/mcp/tools/echo/call`, { method: 'POST', headers, body: JSON.stringify({ value: 'remote' }) });
    assert.equal(Value.Check(mcpToolResultSchema, await called.clone().json()), true);
    assert.equal(((await called.json()) as { content: Array<{ text: string }> }).content[0]?.text, 'remote');
    const invalid = await app.request(`/v1/projects/${project.id}/mcp/tools/echo/call`, { method: 'POST', headers, body: JSON.stringify({ value: 'remote', unexpected: true }) });
    assert.equal(invalid.status, 400);
    assert.equal(store.events(project.id).some(event => event.type === 'mcp.tool-call'), true);
    assert.deepEqual(methods, ['initialize', 'notifications/initialized', 'tools/list', 'initialize', 'notifications/initialized', 'tools/list', 'tools/call', 'initialize', 'notifications/initialized', 'tools/list']);
  } finally {
    store.close(); server.close(); await once(server, 'close');
    [process.env.ECHA_MCP_TRANSPORT, process.env.ECHA_MCP_URL, process.env.ECHA_MCP_BEARER_TOKEN, process.env.ECHA_MCP_ALLOWED_TOOLS] = previous;
  }
});
