import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import { dirname } from 'node:path';
import test from 'node:test';
import { McpServerRequestGuard, mcpServerReply } from '../src/mcp-server-request.js';
import { McpStdioClient } from '../src/mcp.js';
import { McpHttpClient } from '../src/mcp-http.js';

test('server request replies are bounded and never execute unsupported methods', () => {
  const guard = new McpServerRequestGuard();
  assert.deepEqual(mcpServerReply({ jsonrpc: '2.0', id: 'p', method: 'ping' }), { jsonrpc: '2.0', id: 'p', result: {} });
  assert.deepEqual(mcpServerReply({ jsonrpc: '2.0', id: 7, method: 'sampling/createMessage' }),
    { jsonrpc: '2.0', id: 7, error: { code: -32601, message: 'Method not found' } });
  for (const value of [null, [], { jsonrpc: '2.0', method: 'ping' }, { jsonrpc: '2.0', id: {}, method: 'ping' },
    { jsonrpc: '2.0', id: 'x'.repeat(129), method: 'ping' }]) assert.equal(mcpServerReply(value), undefined);
  for (let i = 0; i < 64; i++) assert.ok(guard.reply({ jsonrpc: '2.0', id: i, method: 'ping' }));
  assert.throws(() => guard.reply({ jsonrpc: '2.0', id: 65, method: 'ping' }), /LIMIT/u);
});

test('stdio replies to a server ping during initialization and rejects unsupported requests', async () => {
  const script = `const r=require('node:readline').createInterface({input:process.stdin});let init, answers=[];
    const send=m=>console.log(JSON.stringify({jsonrpc:'2.0',...m}));
    r.on('line',line=>{const m=JSON.parse(line);
      if(m.method==='initialize'){init=m.id;send({id:'p',method:'ping'});send({id:'u',method:'sampling/createMessage'});return;}
      if(m.id==='p'||m.id==='u'){answers.push(m);if(answers.length===2){
        if(!answers.some(a=>a.id==='p'&&a.result)||!answers.some(a=>a.id==='u'&&a.error?.code===-32601))process.exit(1);
        send({id:init,result:{protocolVersion:'2025-11-25',capabilities:{}}});}return;}
      if(m.id!==undefined)send({id:m.id,result:{}});
    });`;
  const client = await McpStdioClient.connect({ executable: process.execPath, root: dirname(process.execPath), args: ['-e', script],
    allowedTools: [], timeoutMs: 3000 });
  await client.close();
});

test('HTTP replies to requests on both POST and GET event streams', async () => {
  const replies: Array<Record<string, unknown>> = [];
  let notificationStream: ServerResponse | undefined, initStream: ServerResponse | undefined, initId = 0;
  const server = createServer(async (req, res) => {
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(': ready\n\n'); notificationStream = res; return;
    }
    if (req.method === 'DELETE') { res.writeHead(204).end(); return; }
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk as Buffer);
    const m = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>;
    if (!('method' in m)) {
      replies.push(m); res.writeHead(202).end();
      if (m.id === 'post-ping') initStream?.end('data: ' + JSON.stringify({ jsonrpc: '2.0', id: initId,
        result: { protocolVersion: '2025-11-25', capabilities: { resources: { subscribe: true } } } }) + '\n\n');
      return;
    }
    if (m.method === 'initialize') {
      initId = m.id as number; initStream = res;
      res.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 'session' });
      res.write('data: ' + JSON.stringify({ jsonrpc: '2.0', id: 'post-ping', method: 'ping' }) + '\n\n'); return;
    }
    if (m.id === undefined) { res.writeHead(202).end(); return; }
    const result = m.method === 'resources/list' ? { resources: [{ uri: 'memory://p/r', name: 'R' }] } : {};
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  let client: McpHttpClient | undefined;
  try {
    client = await McpHttpClient.connect({ url: `http://127.0.0.1:${address.port}/mcp`, allowedTools: [], allowedResources: ['memory://p/r'], timeoutMs: 3000 });
    const stop = await client.subscribeResource('memory://p/r', () => {});
    assert.ok(notificationStream);
    notificationStream.write('data: ' + JSON.stringify({ jsonrpc: '2.0', id: 'get-unsupported', method: 'elicitation/create' }) + '\n\n');
    for (let i = 0; i < 100 && replies.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual(replies, [{ jsonrpc: '2.0', id: 'post-ping', result: {} },
      { jsonrpc: '2.0', id: 'get-unsupported', error: { code: -32601, message: 'Method not found' } }]);
    await stop();
  } finally { await client?.close(); server.closeAllConnections(); server.close(); await once(server, 'close'); }
});
