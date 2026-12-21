import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { dirname } from 'node:path';
import test from 'node:test';
import { McpStdioClient } from '../src/mcp.js';
import { McpHttpClient } from '../src/mcp-http.js';

const slow = 'memory://project/slow', fast = 'memory://project/fast';
const resources = [{ uri: slow, name: 'Slow' }, { uri: fast, name: 'Fast' }];

test('stdio cancels one in-flight request and preserves the connection', async () => {
  const script = `const r=require('node:readline').createInterface({input:process.stdin});let cancelled=false;
    const send=m=>console.log(JSON.stringify({jsonrpc:'2.0',...m}));
    r.on('line',line=>{const m=JSON.parse(line);
      if(m.method==='notifications/cancelled'){cancelled=true;return;}
      if(m.id===undefined)return;
      if(m.method==='resources/read'&&m.params.uri==='memory://project/slow')return;
      const result=m.method==='initialize'?{protocolVersion:'2025-11-25',capabilities:{resources:{}}}:
        m.method==='resources/list'?{resources:${JSON.stringify(resources)}}:
        {contents:[{uri:m.params.uri,text:cancelled?'cancelled':'pending'}]};
      send({id:m.id,result});
    });`;
  const client = await McpStdioClient.connect({ executable: process.execPath, root: dirname(process.execPath), args: ['-e', script],
    allowedTools: [], allowedResources: [slow, fast], timeoutMs: 3000 });
  try {
    const controller = new AbortController();
    const pending = client.readResource(slow, controller.signal);
    controller.abort();
    await assert.rejects(pending, /MCP_CANCELLED/u);
    assert.deepEqual(await client.readResource(fast), { contents: [{ uri: fast, text: 'cancelled' }] });
  } finally { await client.close(); }
});

test('HTTP sends cancellation on timeout and preserves the session for later requests', async () => {
  const cancellations: unknown[] = [];
  let signalReceived: (() => void) | undefined;
  const server = createServer(async (req, res) => {
    if (req.method === 'DELETE') { res.writeHead(204).end(); return; }
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk as Buffer);
    const m = JSON.parse(Buffer.concat(chunks).toString()) as { id?: number; method: string; params?: Record<string, unknown> };
    if (m.method === 'notifications/cancelled') cancellations.push(m.params);
    if (m.id === undefined) { res.writeHead(202).end(); return; }
    if (m.method === 'resources/read' && m.params?.uri === slow) { signalReceived?.(); return; }
    const result = m.method === 'initialize' ? { protocolVersion: '2025-11-25', capabilities: { resources: {} } }
      : m.method === 'resources/list' ? { resources } : { contents: [{ uri: fast, text: 'ok' }] };
    res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'session' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const client = await McpHttpClient.connect({ url: `http://127.0.0.1:${address.port}/mcp`, allowedTools: [], allowedResources: [slow, fast], timeoutMs: 1000 });
  try {
    await assert.rejects(client.readResource(slow));
    assert.equal(cancellations.length, 1); assert.equal(typeof (cancellations[0] as { requestId: unknown }).requestId, 'number');
    assert.deepEqual(await client.readResource(fast), { contents: [{ uri: fast, text: 'ok' }] });
    const received = new Promise<void>(resolve => { signalReceived = resolve; });
    const controller = new AbortController(), pending = client.readResource(slow, controller.signal);
    await received; controller.abort(); await assert.rejects(pending);
    assert.equal(cancellations.length, 1, 'Caller abort must not initiate new remote traffic');
  } finally { await client.close(); server.closeAllConnections(); server.close(); await once(server, 'close'); }
});
