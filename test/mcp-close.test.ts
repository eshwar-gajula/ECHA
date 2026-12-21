import assert from 'node:assert/strict';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { dirname } from 'node:path';
import test from 'node:test';
import { McpStdioClient } from '../src/mcp.js';

const server = `const r=require('node:readline').createInterface({input:process.stdin});
  const send=m=>console.log(JSON.stringify({jsonrpc:'2.0',...m}));
  r.on('line',line=>{const m=JSON.parse(line); if(m.id===undefined)return;
    if(m.method==='resources/read')return;
    send({id:m.id,result:m.method==='initialize'?{protocolVersion:'2025-11-25',capabilities:{resources:{}}}:
      {resources:[{uri:'memory://project/slow',name:'Slow'}]}}); });`;

test('concurrent stdio shutdown callers await the same owned process termination', async () => {
  const client = await McpStdioClient.connect({ executable: process.execPath, root: dirname(process.execPath),
    args: ['-e', server], allowedTools: [], allowedResources: ['memory://project/slow'], timeoutMs: 3000 });
  const child = (client as unknown as { child: ChildProcessWithoutNullStreams }).child;
  try {
    const pending = client.readResource('memory://project/slow');
    const rejected = assert.rejects(pending, /MCP_CLOSED/u);
    const first = client.close();
    const second = client.close();
    assert.equal(first, second);
    await Promise.all([first, second, rejected]);
    assert.ok(child.exitCode !== null || child.signalCode !== null, 'owned process must exit before shutdown resolves');
    await assert.rejects(client.readResource('memory://project/slow'), /MCP_CLOSED_OR_CANCELLED/u);
  } finally { await client.close(); }
});
