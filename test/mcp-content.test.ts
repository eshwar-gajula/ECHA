import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { dirname } from 'node:path';
import test from 'node:test';
import { McpStdioClient } from '../src/mcp.js';
import { McpHttpClient } from '../src/mcp-http.js';
import { discoverMcpContent } from '../src/mcp-resources.js';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { randomBytes } from 'node:crypto';

const uri = 'memory://project/guide';
const respond = (method: string, params: Record<string, unknown>) => {
  if (method === 'initialize') return { protocolVersion: '2025-11-25', capabilities: { resources: {}, prompts: {} } };
  if (method === 'resources/list') return params.cursor ? { resources: [{ uri, name: 'Guide' }] } : { resources: [{ uri: 'memory://other/private', name: 'Private' }], nextCursor: 'next' };
  if (method === 'prompts/list') return { prompts: [{ name: 'review', arguments: [{ name: 'topic', required: true }] }] };
  if (method === 'resources/read') return { contents: [{ uri: params.uri, text: 'Guide text' }] };
  if (method === 'prompts/get') return { messages: [{ role: 'user', content: { type: 'text', text: String((params.arguments as Record<string, unknown>).topic) } }] };
  throw new Error('unexpected method');
};

async function exercise(client: Awaited<ReturnType<typeof McpStdioClient.connect>> | Awaited<ReturnType<typeof McpHttpClient.connect>>) {
  try {
    assert.deepEqual(client.listResources().map(r => r.uri), [uri]);
    assert.deepEqual(client.listPrompts().map(p => p.name), ['review']);
    assert.deepEqual(await client.readResource(uri), { contents: [{ uri, text: 'Guide text' }] });
    assert.deepEqual(await client.getPrompt('review', { topic: 'testing' }), { messages: [{ role: 'user', content: { type: 'text', text: 'testing' } }] });
    await assert.rejects(client.readResource('memory://other/private'), /MCP_RESOURCE_DENIED/u);
    await assert.rejects(client.getPrompt('other', {}), /MCP_PROMPT_DENIED/u);
    await assert.rejects(client.getPrompt('review', {}), /MCP_ARGUMENTS_INVALID/u);
    await assert.rejects(client.getPrompt('review', { topic: 'x', extra: 'y' }), /MCP_ARGUMENTS_INVALID/u);
  } finally { await client.close(); }
}

test('stdio discovers paginated allowlisted resources and prompts and validates invocation', async () => {
  const script = `const uri = ${JSON.stringify(uri)}; const respond = ${respond.toString()}; let pending=''; process.stdin.setEncoding('utf8'); process.stdin.on('data', chunk => { pending+=chunk; let i; while((i=pending.indexOf('\\n'))>=0) { const m=JSON.parse(pending.slice(0,i)); pending=pending.slice(i+1); if(m.id===undefined) continue; process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:respond(m.method,m.params)})+'\\n'); } });`;
  const client = await McpStdioClient.connect({ executable: process.execPath, root: dirname(process.execPath), args: ['-e', script],
    allowedTools: [], allowedResources: [uri], allowedPrompts: ['review'], timeoutMs: 5000 });
  await exercise(client);
});

test('HTTP discovers and invokes explicitly allowed MCP content over a real loopback server', async () => {
  const methods: string[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk as Buffer);
    const m = JSON.parse(Buffer.concat(chunks).toString()) as { id?: number; method: string; params: Record<string, unknown> };
    methods.push(m.method);
    if (m.id === undefined) { res.writeHead(202).end(); return; }
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: respond(m.method, m.params) }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  try {
    await exercise(await McpHttpClient.connect({ url: `http://127.0.0.1:${address.port}/mcp`, allowedTools: [], allowedResources: [uri], allowedPrompts: ['review'] }));
    assert.deepEqual(methods, ['initialize', 'notifications/initialized', 'resources/list', 'resources/list', 'prompts/list', 'resources/read', 'prompts/get']);
  } finally { server.close(); await once(server, 'close'); }
});

test('repeated cursors fail closed', async () => {
  await assert.rejects(discoverMcpContent({ allowedResources: [uri] }, { resources: {} }, async () => ({ resources: [], nextCursor: 'same' })), /MCP_CONTENT_INVALID/u);
});

test('authenticated content API rejects unauthorized calls and withholds results after privacy revocation', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('MCP content');
  const token = randomBytes(32).toString('hex');
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk as Buffer);
    const m = JSON.parse(Buffer.concat(chunks).toString()) as { id?: number; method: string; params: Record<string, unknown> };
    if (m.id === undefined) { res.writeHead(202).end(); return; }
    if (m.method === 'resources/read') store.setProjectPrivacyPolicy(project.id, 0, 'local-only');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: respond(m.method, m.params) }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const env = { ECHA_MCP_TRANSPORT: process.env.ECHA_MCP_TRANSPORT, ECHA_MCP_URL: process.env.ECHA_MCP_URL,
    ECHA_MCP_ALLOWED_TOOLS: process.env.ECHA_MCP_ALLOWED_TOOLS, ECHA_MCP_ALLOWED_RESOURCES: process.env.ECHA_MCP_ALLOWED_RESOURCES,
    ECHA_MCP_ALLOWED_PROMPTS: process.env.ECHA_MCP_ALLOWED_PROMPTS };
  Object.assign(process.env, { ECHA_MCP_TRANSPORT: 'http', ECHA_MCP_URL: `http://127.0.0.1:${address.port}/mcp`,
    ECHA_MCP_ALLOWED_TOOLS: '', ECHA_MCP_ALLOWED_RESOURCES: uri, ECHA_MCP_ALLOWED_PROMPTS: 'review' });
  const api = createApi(store, token);
  const base = `/v1/projects/${project.id}/mcp/content`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    assert.equal((await api.request(base)).status, 401);
    const listed = await api.request(base, { headers });
    assert.equal(listed.status, 200);
    assert.equal(((await listed.json()) as { resources: unknown[] }).resources.length, 1);
    const denied = await api.request(base + '/read', { method: 'POST', headers, body: JSON.stringify({ uri: 'memory://other/private' }) });
    assert.equal(denied.status, 403);
    const read = await api.request(base + '/read', { method: 'POST', headers, body: JSON.stringify({ uri }) });
    assert.equal(read.status, 403);
    assert.doesNotMatch(await read.text(), /Guide text/u);
  } finally {
    api.dispose(); store.close(); server.close(); await once(server, 'close');
    for (const [key, value] of Object.entries(env)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});
