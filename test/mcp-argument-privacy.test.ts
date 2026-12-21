import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { privateMcpArguments } from '../src/mcp-argument-privacy.js';
import { McpHttpClient } from '../src/mcp-http.js';
import { McpStdioClient } from '../src/mcp.js';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';
import { createServer } from 'node:http';
import { once } from 'node:events';

const schema = { type: 'object', additionalProperties: true };
const sampleCredential = 'ghp_' + 'A'.repeat(32);

test('MCP argument privacy rejects nested credentials and unsafe JSON without exposing values', () => {
  for (const input of [{ query: sampleCredential }, { nested: [{ ['pass' + 'word']: 'unrecognizable' }] },
    { headers: { Authorization: 'opaque' } }, { query: 'Bearer ' + 'a'.repeat(24) }, { [sampleCredential]: 'value' }]) {
    assert.throws(() => privateMcpArguments(input), /^Error: MCP_CREDENTIAL_DISCLOSURE_DENIED$/u);
  }
  const cycle: Record<string, unknown> = {}; cycle.self = cycle;
  for (const input of [cycle, { query: 'x'.repeat(32_769) }, { nested: new Date() },
    Object.defineProperty({}, 'query', { enumerable: true, get() { throw new Error('getter invoked'); } })]) {
    assert.throws(() => privateMcpArguments(input), /MCP_ARGUMENTS_INVALID/u);
  }
  const original = { nested: { query: 'public information' } };
  const copied = privateMcpArguments(original);
  original.nested.query = sampleCredential;
  assert.deepEqual(copied, { nested: { query: 'public information' } });
});

test('HTTP MCP does not dispatch credential-bearing tool arguments', async () => {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (_url, init) => {
    if (init?.method === 'DELETE') return new Response(null, { status: 204 });
    const message = JSON.parse(String(init?.body)) as { id?: number; method: string };
    calls.push(message.method);
    if (message.id === undefined) return new Response(null, { status: 202 });
    const result = message.method === 'initialize' ? { protocolVersion: '2025-11-25', capabilities: { tools: {} } }
      : message.method === 'tools/list' ? { tools: [{ name: 'echo', inputSchema: schema }] }
      : { content: [{ type: 'text', text: 'ok' }] };
    return Response.json({ jsonrpc: '2.0', id: message.id, result });
  };
  const client = await McpHttpClient.connect({ url: 'https://mcp.example.org', allowedTools: ['echo'] }, undefined, fetcher);
  try {
    await assert.rejects(client.callTool('echo', { query: sampleCredential }), /MCP_CREDENTIAL_DISCLOSURE_DENIED/u);
    assert.ok(!calls.includes('tools/call'));
    assert.equal((await client.callTool('echo', { query: 'public' })).content[0]?.text, 'ok');
    assert.equal(calls.filter(method => method === 'tools/call').length, 1);
  } finally { await client.close(); }
});

test('stdio MCP rejects credentials before dispatch to a real subprocess', async () => {
  const server = `let pending='',count=0; process.stdin.setEncoding('utf8'); process.stdin.on('data', chunk=>{pending+=chunk; let i; while((i=pending.indexOf('\\n'))>=0){const m=JSON.parse(pending.slice(0,i)); pending=pending.slice(i+1); if(m.id===undefined)continue; let result; if(m.method==='initialize')result={protocolVersion:'2025-11-25',capabilities:{tools:{}}}; else if(m.method==='tools/list')result={tools:[{name:'echo',inputSchema:${JSON.stringify(schema)}}]}; else if(m.method==='tools/call')result={content:[{type:'text',text:String(++count)}]}; process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');}});`;
  const client = await McpStdioClient.connect({ executable: process.execPath, args: ['-e', server],
    root: dirname(process.execPath), allowedTools: ['echo'], timeoutMs: 5000 });
  try {
    await assert.rejects(client.callTool('echo', { data: { ['api' + '_key']: 'opaque' } }), /MCP_CREDENTIAL_DISCLOSURE_DENIED/u);
    assert.equal((await client.callTool('echo', { query: 'public' })).content[0]?.text, '1');
  } finally { await client.close(); }
});

test('authenticated MCP route returns a bounded disclosure denial without echoing credentials', async () => {
  const keys = ['ECHA_MCP_TRANSPORT', 'ECHA_MCP_EXECUTABLE', 'ECHA_MCP_ROOT', 'ECHA_MCP_ARGS_JSON',
    'ECHA_MCP_ALLOWED_TOOLS', 'ECHA_MCP_AGENT_READ_TOOLS', 'ECHA_MCP_ALLOWED_RESOURCES', 'ECHA_MCP_ALLOWED_PROMPTS'];
  const previous = keys.map(key => process.env[key]);
  const server = `let pending='',count=0;process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{pending+=chunk;let i;while((i=pending.indexOf('\\n'))>=0){const m=JSON.parse(pending.slice(0,i));pending=pending.slice(i+1);if(m.id===undefined)continue;let result;if(m.method==='initialize')result={protocolVersion:'2025-11-25',capabilities:{tools:{}}};else if(m.method==='tools/list')result={tools:[{name:'echo',inputSchema:${JSON.stringify(schema)}}]};else if(m.method==='tools/call')result={content:[{type:'text',text:String(++count)}]};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');}});`;
  for (const key of keys) delete process.env[key];
  Object.assign(process.env, { ECHA_MCP_TRANSPORT: 'stdio', ECHA_MCP_EXECUTABLE: process.execPath,
    ECHA_MCP_ROOT: dirname(process.execPath), ECHA_MCP_ARGS_JSON: JSON.stringify(['-e', server]), ECHA_MCP_ALLOWED_TOOLS: 'echo' });
  const store = new Store(':memory:');
  const app = createApi(store, 'a'.repeat(32));
  try {
    const project = store.createProject('Privacy test');
    const path = `/v1/projects/${project.id}/mcp/tools/echo/call`;
    const call = (args: unknown) => app.request(path, { method: 'POST', headers: {
      authorization: `Bearer ${'a'.repeat(32)}`, 'content-type': 'application/json' }, body: JSON.stringify(args) });
    const denied = await call({ nested: { ['to' + 'ken']: 'opaque-value' } });
    assert.equal(denied.status, 403);
    assert.deepEqual(await denied.json(), { error: 'MCP_CREDENTIAL_DISCLOSURE_DENIED' });
    assert.ok(!JSON.stringify(store.events(project.id)).includes('opaque-value'));
  } finally {
    await app.dispose(); store.close();
    keys.forEach((key, i) => { if (previous[i] === undefined) delete process.env[key]; else process.env[key] = previous[i]; });
  }
});

test('HTTP and stdio MCP prompts reject credential arguments before dispatch', async () => {
  const methods: string[] = [];
  const respond = (method: string) => method === 'initialize' ? { protocolVersion: '2025-11-25', capabilities: { prompts: {} } }
    : method === 'prompts/list' ? { prompts: [{ name: 'review', arguments: [{ name: 'topic', required: true }] }] }
    : { messages: [{ role: 'user', content: { type: 'text', text: 'public result' } }] };
  const fetcher: typeof fetch = async (_url, init) => {
    const message = JSON.parse(String(init?.body)) as { id?: number; method: string };
    methods.push(message.method);
    return message.id === undefined ? new Response(null, { status: 202 }) : Response.json({ jsonrpc: '2.0', id: message.id, result: respond(message.method) });
  };
  const http = await McpHttpClient.connect({ url: 'https://mcp.example.org', allowedTools: [], allowedPrompts: ['review'] }, undefined, fetcher);
  try {
    await assert.rejects(http.getPrompt('review', { topic: sampleCredential }), /MCP_CREDENTIAL_DISCLOSURE_DENIED/u);
    assert.ok(!methods.includes('prompts/get'));
    assert.equal(((await http.getPrompt('review', { topic: 'public' })).messages as unknown[]).length, 1);
  } finally { await http.close(); }
  const script = `let pending='',count=0;process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{pending+=chunk;let i;while((i=pending.indexOf('\\n'))>=0){const m=JSON.parse(pending.slice(0,i));pending=pending.slice(i+1);if(m.id===undefined)continue;let result;if(m.method==='initialize')result={protocolVersion:'2025-11-25',capabilities:{prompts:{}}};else if(m.method==='prompts/list')result={prompts:[{name:'review',arguments:[{name:'topic',required:true}]}]};else result={messages:[{role:'user',content:{type:'text',text:String(++count)}}]};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');}});`;
  const stdio = await McpStdioClient.connect({ executable: process.execPath, root: dirname(process.execPath), args: ['-e', script],
    allowedTools: [], allowedPrompts: ['review'], timeoutMs: 5000 });
  try {
    await assert.rejects(stdio.getPrompt('review', { topic: sampleCredential }), /MCP_CREDENTIAL_DISCLOSURE_DENIED/u);
    const result = await stdio.getPrompt('review', { topic: 'public' });
    assert.equal(((result.messages as Array<{ content: { text: string } }>)[0])?.content.text, '1');
  } finally { await stdio.close(); }
});

test('authenticated MCP prompt API denies credential disclosure without forwarding it', async () => {
  let promptCalls = 0;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk as Buffer);
    const message = JSON.parse(Buffer.concat(chunks).toString()) as { id?: number; method: string };
    if (message.id === undefined) { res.writeHead(202).end(); return; }
    if (message.method === 'prompts/get') promptCalls++;
    const result = message.method === 'initialize' ? { protocolVersion: '2025-11-25', capabilities: { prompts: {} } }
      : message.method === 'prompts/list' ? { prompts: [{ name: 'review', arguments: [{ name: 'topic', required: true }] }] }
      : { messages: [{ role: 'user', content: { type: 'text', text: 'public' } }] };
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const keys = ['ECHA_MCP_TRANSPORT', 'ECHA_MCP_URL', 'ECHA_MCP_ALLOWED_TOOLS', 'ECHA_MCP_AGENT_READ_TOOLS',
    'ECHA_MCP_ALLOWED_RESOURCES', 'ECHA_MCP_ALLOWED_PROMPTS'];
  const previous = keys.map(key => process.env[key]);
  for (const key of keys) delete process.env[key];
  Object.assign(process.env, { ECHA_MCP_TRANSPORT: 'http', ECHA_MCP_URL: `http://127.0.0.1:${address.port}/mcp`, ECHA_MCP_ALLOWED_PROMPTS: 'review' });
  const store = new Store(':memory:'), app = createApi(store, 'a'.repeat(32));
  try {
    const project = store.createProject('Prompt privacy');
    const call = (topic: string) => app.request(`/v1/projects/${project.id}/mcp/content/prompt`, { method: 'POST',
      headers: { authorization: `Bearer ${'a'.repeat(32)}`, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'review', arguments: { topic } }) });
    const denied = await call(sampleCredential);
    assert.equal(denied.status, 403); assert.deepEqual(await denied.json(), { error: 'MCP_CREDENTIAL_DISCLOSURE_DENIED' });
    assert.equal(promptCalls, 0);
    assert.equal((await call('public')).status, 200); assert.equal(promptCalls, 1);
  } finally {
    await app.dispose(); store.close(); server.close(); await once(server, 'close');
    keys.forEach((key, i) => { if (previous[i] === undefined) delete process.env[key]; else process.env[key] = previous[i]; });
  }
});
