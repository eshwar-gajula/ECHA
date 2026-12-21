import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { dirname } from 'node:path';
import test from 'node:test';
import { McpHttpClient } from '../src/mcp-http.js';
import { McpStdioClient } from '../src/mcp.js';
import { McpResourceSubscriptions } from '../src/mcp-resource-subscriptions.js';

const uri = 'memory://fixture/document';
const resource = { uri, name: 'Document' };

test('subscriptions require capability and allowlist, isolate listeners and clean up on abort', async () => {
  const requests: string[] = [], seen: string[] = [];
  const subs = new McpResourceSubscriptions(async method => { requests.push(method); });
  await assert.rejects(subs.subscribe(uri, [resource], () => {}), /UNSUPPORTED/u);
  subs.configure({ resources: { subscribe: true } });
  await assert.rejects(subs.subscribe('memory://other', [resource], () => {}), /DENIED/u);
  const controller = new AbortController();
  const stop = await subs.subscribe(uri, [resource], value => { seen.push(value); throw new Error('listener'); }, controller.signal);
  await assert.rejects(subs.subscribe(uri, [resource], () => {}), /DUPLICATE/u);
  subs.receive({ uri: 'memory://other' }); subs.receive({ uri });
  controller.abort(); await stop(); subs.receive({ uri });
  assert.deepEqual(seen, [uri]);
  assert.deepEqual(requests, ['resources/subscribe']);
});

test('disconnect invalidates subscriptions and notifies owners exactly once', async () => {
  const subs = new McpResourceSubscriptions(async () => ({}));
  subs.configure({ resources: { subscribe: true } });
  let disconnected = 0, updates = 0;
  const stop = await subs.subscribe(uri, [resource], () => updates++, undefined, () => disconnected++);
  subs.clear(true); subs.clear(true); subs.receive({ uri }); await stop();
  assert.equal(disconnected, 1); assert.equal(updates, 0);
});

test('stdio MCP delivers subscribed notifications and stops after unsubscribe', async () => {
  const script = `const r=require('node:readline').createInterface({input:process.stdin});
    r.on('line',line=>{const m=JSON.parse(line);if(m.id===undefined)return;
      const result=m.method==='initialize'?{protocolVersion:'2025-11-25',capabilities:{resources:{subscribe:true}}}:
        m.method==='resources/list'?{resources:[{uri:'${uri}',name:'Document'}]}:{};
      console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result}));
      if(m.method==='resources/subscribe')console.log(JSON.stringify({jsonrpc:'2.0',method:'notifications/resources/updated',params:{uri:'${uri}'}}));
    });`;
  const client = await McpStdioClient.connect({ executable: process.execPath, root: dirname(process.execPath), args: ['-e', script],
    allowedTools: [], allowedResources: [uri], timeoutMs: 3000 });
  try {
    let resolve!: (value: string) => void;
    const update = new Promise<string>(done => { resolve = done; });
    const stop = await client.subscribeResource(uri, resolve);
    assert.equal(await update, uri); await stop(); await stop();
  } finally { await client.close(); }
});

test('HTTP MCP receives updates over a real session GET stream and unsubscribes', async () => {
  const methods: string[] = [];
  let stream: import('node:http').ServerResponse | undefined;
  const server = createServer(async (req, res) => {
    if (req.method === 'GET') {
      assert.equal(req.headers['mcp-session-id'], 'fixture-session');
      res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(': ready\n\n'); stream = res; return;
    }
    if (req.method === 'DELETE') { res.writeHead(204).end(); return; }
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk as Buffer);
    const call = JSON.parse(Buffer.concat(chunks).toString()) as { id?: number; method: string };
    methods.push(call.method);
    if (call.id === undefined) { res.writeHead(202).end(); return; }
    const result = call.method === 'initialize' ? { protocolVersion: '2025-11-25', capabilities: { resources: { subscribe: true } } } :
      call.method === 'resources/list' ? { resources: [resource] } : {};
    res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'fixture-session' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: call.id, result }));
    if (call.method === 'resources/subscribe') stream?.write('data: ' + JSON.stringify({ jsonrpc: '2.0', method: 'notifications/resources/updated', params: { uri } }) + '\n\n');
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const client = await McpHttpClient.connect({ url: `http://127.0.0.1:${address.port}/mcp`, allowedTools: [], allowedResources: [uri] });
  try {
    let resolve!: (value: string) => void;
    const update = new Promise<string>(done => { resolve = done; });
    const stop = await client.subscribeResource(uri, resolve);
    assert.equal(await update, uri); await stop();
    assert.ok(methods.includes('resources/unsubscribe'));
  } finally { await client.close(); server.closeAllConnections(); server.close(); await once(server, 'close'); }
});
