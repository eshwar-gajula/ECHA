import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { McpStdioClient } from '../src/mcp.js';
import { McpHttpClient } from '../src/mcp-http.js';
import { discoverMcpTools } from '../src/mcp-tools.js';

function respond(method: string, params: Record<string, unknown>) {
  if (method === 'initialize') return { protocolVersion: '2025-11-25', capabilities: { tools: {} } };
  const schema = { type: 'object', additionalProperties: false, properties: {} };
  if (method === 'tools/list') return params.cursor === 'page-2'
    ? { tools: [{ name: 'second', inputSchema: schema }, { name: 'unsupported', inputSchema: { type: 'object', oneOf: [] } }] }
    : { tools: [{ name: 'first', inputSchema: schema }, { name: 'private', inputSchema: schema }], nextCursor: 'page-2' };
  if (method === 'tools/call') return { content: [{ type: 'text', text: String(params.name) }] };
  throw new Error('unexpected method');
}

async function verify(client: Awaited<ReturnType<typeof McpStdioClient.connect>> | Awaited<ReturnType<typeof McpHttpClient.connect>>) {
  try {
    assert.deepEqual(client.listTools().map(tool => tool.name), ['first', 'second']);
    assert.equal((await client.callTool('second', {})).content[0]?.text, 'second');
    await assert.rejects(client.callTool('private', {}), /MCP_TOOL_DENIED/u);
    await assert.rejects(client.callTool('unsupported', {}), /MCP_TOOL_DENIED/u);
  } finally { await client.close(); }
}

test('stdio discovers and invokes allowed tools on subsequent pages', async () => {
  const script = `const respond=${respond.toString()}; let pending=''; process.stdin.setEncoding('utf8'); process.stdin.on('data', chunk=>{ pending+=chunk; let i; while((i=pending.indexOf('\\n'))>=0){ const m=JSON.parse(pending.slice(0,i)); pending=pending.slice(i+1); if(m.id===undefined)continue; process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:respond(m.method,m.params)})+'\\n'); } });`;
  await verify(await McpStdioClient.connect({ executable: process.execPath, root: dirname(process.execPath), args: ['-e', script],
    allowedTools: ['first', 'second', 'unsupported'], timeoutMs: 5000 }));
});

test('HTTP follows tool cursors in the same session and invokes a later-page tool', async () => {
  const cursors: unknown[] = [];
  const server = createServer(async (req, res) => {
    if (req.method === 'DELETE') { res.writeHead(204).end(); return; }
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk as Buffer);
    const message = JSON.parse(Buffer.concat(chunks).toString()) as { id?: number; method: string; params: Record<string, unknown> };
    if (message.method === 'initialize') res.setHeader('mcp-session-id', 'fixture');
    else assert.equal(req.headers['mcp-session-id'], 'fixture');
    if (message.id === undefined) { res.writeHead(202).end(); return; }
    if (message.method === 'tools/list') cursors.push(message.params.cursor);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: respond(message.method, message.params) }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  try {
    await verify(await McpHttpClient.connect({ url: `http://127.0.0.1:${address.port}/mcp`, allowedTools: ['first', 'second', 'unsupported'] }));
    assert.deepEqual(cursors, [undefined, 'page-2']);
  } finally { server.close(); await once(server, 'close'); }
});

test('invalid cursors, cycles, oversized pages and excessive pagination fail closed', async () => {
  for (const nextCursor of ['', 'bad\u0000cursor', 'x'.repeat(1001), null, 'repeated']) {
    await assert.rejects(discoverMcpTools(['first'], async () => ({ tools: [], nextCursor })), /MCP_TOOLS_INVALID/u);
  }
  await assert.rejects(discoverMcpTools(['first'], async () => ({ tools: Array(257).fill({}) })), /MCP_TOOLS_INVALID/u);
  let count = 0;
  await assert.rejects(discoverMcpTools(['first'], async () => ({ tools: [], nextCursor: `page-${++count}` })), /MCP_TOOLS_INVALID/u);
  assert.equal(count, 8);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(discoverMcpTools(['first'], async () => { throw new Error('unexpected request'); }, controller.signal), { name: 'AbortError' });
});
