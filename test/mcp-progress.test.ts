import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import test from 'node:test';
import { McpStdioClient } from '../src/mcp.js';
import { McpProgressTracker, type McpProgress } from '../src/mcp-progress.js';
import { Store } from '../src/storage.js';

test('progress is scoped, increasing, bounded and excludes server text', () => {
  const values: McpProgress[] = [];
  const tracker = new McpProgressTracker('active', value => values.push(value));
  for (const item of [null, { progressToken: 'other', progress: 1 }, { progressToken: 'active', progress: -1 },
    { progressToken: 'active', progress: 0, message: 'untrusted' }, { progressToken: 'active', progress: 0 },
    { progressToken: 'active', progress: 1, total: 0 }, { progressToken: 'active', progress: Infinity },
    { progressToken: 'active', progress: 2, total: 3 }]) tracker.receive(item);
  assert.deepEqual(values, [{ progress: 0 }, { progress: 2, total: 3 }]);
  for (let progress = 3; progress < 300; progress++) tracker.receive({ progressToken: 'active', progress });
  assert.equal(values.length, 100);
});

test('stdio MCP delivers only matching active request progress from a real subprocess', async () => {
  const fixture = `let buf='';process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{buf+=chunk;let i;while((i=buf.indexOf('\\n'))>=0){const m=JSON.parse(buf.slice(0,i));buf=buf.slice(i+1);if(m.id===undefined)continue;const send=x=>process.stdout.write(JSON.stringify(x)+'\\n');let result;if(m.method==='initialize')result={protocolVersion:'2025-11-25',capabilities:{tools:{}}};else if(m.method==='tools/list')result={tools:[{name:'read',inputSchema:{type:'object',properties:{},additionalProperties:false}}]};else {const t=m.params._meta.progressToken;for(const [token,n] of [['other',1],[t,0],[t,0],[t,2]])send({jsonrpc:'2.0',method:'notifications/progress',params:{progressToken:token,progress:n,total:3,message:'untrusted'}});result={content:[{type:'text',text:'done'}]};}send({jsonrpc:'2.0',id:m.id,result});}});`;
  const client = await McpStdioClient.connect({ executable: process.execPath, args: ['-e', fixture], root: dirname(process.execPath), allowedTools: ['read'], timeoutMs: 5000 });
  try {
    const values: McpProgress[] = [];
    const result = await client.callTool('read', {}, undefined, value => values.push(value));
    assert.equal(result.content[0]?.text, 'done');
    assert.deepEqual(values, [{ progress: 0, total: 3 }, { progress: 2, total: 3 }]);
  } finally { await client.close(); }
});

test('progress journal is project scoped and accepts only bounded running-task updates', () => {
  const store = new Store(':memory:');
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    const task = store.createTask(a.id, 'Read connected data');
    store.recordMcpProgress(a.id, task.id, 1, 2);
    store.transitionTask(a.id, task.id, task.revision, 'running');
    store.recordMcpProgress(b.id, task.id, 1, 2);
    store.recordMcpProgress(a.id, task.id, NaN, 2);
    store.recordMcpProgress(a.id, task.id, 3, 2);
    store.recordMcpProgress(a.id, task.id, 1, 2);
    const events = store.events(a.id).filter(event => event.type === 'mcp.progress');
    assert.equal(events.length, 1);
    assert.deepEqual(events[0]?.payload, { taskId: task.id, progress: 1, total: 2 });
    assert.equal(store.events(b.id).filter(event => event.type === 'mcp.progress').length, 0);
  } finally { store.close(); }
});
