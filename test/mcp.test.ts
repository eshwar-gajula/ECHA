import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { McpStdioClient } from '../src/mcp.js';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';

const server = `let pending=''; process.stdin.setEncoding('utf8'); process.stdin.on('data', chunk => { pending += chunk; let i; while ((i=pending.indexOf('\\n'))>=0) { const line=pending.slice(0,i); pending=pending.slice(i+1); const m=JSON.parse(line); if (m.id===undefined) continue; let result; const schema={type:'object',additionalProperties:false,required:['value'],properties:{value:{type:'string',maxLength:100}}}; if(m.method==='initialize') result={protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1'}}; else if(m.method==='tools/list') result={tools:[{name:'echo',inputSchema:schema},{name:'denied',inputSchema:schema},{name:'unsupported',inputSchema:{type:'object',oneOf:[{type:'object'}]}}]}; else if(m.method==='tools/call') result={content:[{type:'text',text:String(m.params.arguments.value)}]}; process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n'); } });`;

test('MCP stdio client handshakes, exposes only allowed tools and calls one real subprocess', async () => {
  const client = await McpStdioClient.connect({ executable: process.execPath, args: ['-e', server], root: dirname(process.execPath), allowedTools: ['echo', 'unsupported'], timeoutMs: 5000 });
  try {
    assert.deepEqual(client.listTools().map(tool => tool.name), ['echo']);
    assert.equal((await client.callTool('echo', { value: 'hello' })).content[0]?.text, 'hello');
    await assert.rejects(client.callTool('echo', { value: 'hello', unexpected: true }), /MCP_ARGUMENTS_INVALID/);
    await assert.rejects(client.callTool('denied', {}), /MCP_TOOL_DENIED/);
    await assert.rejects(client.callTool('unsupported', {}), /MCP_TOOL_DENIED/);
  } finally { await client.close(); }
});

test('authenticated project MCP API discovers allowed tools and calls fixture server', async () => {
  const previous = [process.env.ECHA_MCP_EXECUTABLE, process.env.ECHA_MCP_ROOT, process.env.ECHA_MCP_ARGS_JSON, process.env.ECHA_MCP_ALLOWED_TOOLS];
  process.env.ECHA_MCP_EXECUTABLE = process.execPath;
  process.env.ECHA_MCP_ROOT = dirname(process.execPath);
  process.env.ECHA_MCP_ARGS_JSON = JSON.stringify(['-e', server]);
  process.env.ECHA_MCP_ALLOWED_TOOLS = 'echo';
  const store = new Store(':memory:');
  try {
    const project = store.createProject('MCP fixture');
    const app = createApi(store, 'a'.repeat(32));
    const base = `/v1/projects/${project.id}/mcp/tools`;
    assert.equal((await app.request(base)).status, 401);
    const headers = { authorization: `Bearer ${'a'.repeat(32)}` };
    const listed = await app.request(base, { headers });
    assert.equal(listed.status, 200);
    assert.deepEqual(((await listed.json()) as { tools: Array<{ name: string }> }).tools.map(tool => tool.name), ['echo']);
    const called = await app.request(`${base}/echo/call`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ value: 'api' }) });
    assert.equal(called.status, 200);
    assert.equal(((await called.json()) as { content: Array<{ text: string }> }).content[0]?.text, 'api');
    const invalid = await app.request(`${base}/echo/call`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ value: 'api', unexpected: true }) });
    assert.equal(invalid.status, 400);
    assert.equal(store.events(project.id).some(event => event.type === 'mcp.tool-call' && (event.payload as { outcome?: string }).outcome === 'succeeded'), true);
    assert.equal((await app.request(`${base}/denied/call`, { method: 'POST', headers, body: '{}' })).status, 403);
  } finally {
    store.close();
    [process.env.ECHA_MCP_EXECUTABLE, process.env.ECHA_MCP_ROOT, process.env.ECHA_MCP_ARGS_JSON, process.env.ECHA_MCP_ALLOWED_TOOLS] = previous;
  }
});
