import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { createMcpContentApi } from '../src/mcp-content-api.js';
import { Store } from '../src/storage.js';

test('MCP content holds its admission lease until session cleanup completes', { timeout: 15_000 }, async () => {
  const uri = 'memory://project/guide';
  let onDelete: (() => void) | undefined;
  let finishDelete: (() => void) | undefined;
  const server = createServer(async (req, res) => {
    if (req.method === 'DELETE') {
      finishDelete = () => { res.writeHead(204).end(); };
      onDelete?.();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const message = JSON.parse(Buffer.concat(chunks).toString()) as { id?: number; method: string };
    if (message.id === undefined) { res.writeHead(202).end(); return; }
    const result = message.method === 'initialize' ? { protocolVersion: '2025-11-25', capabilities: { resources: {}, prompts: {} } }
      : message.method === 'resources/list' ? { resources: [{ uri, name: 'Guide' }] }
      : message.method === 'prompts/list' ? { prompts: [{ name: 'review', arguments: [] }] }
      : message.method === 'resources/read' ? { contents: [{ uri, text: 'Guide' }] }
      : { messages: [{ role: 'user', content: { type: 'text', text: 'Review' } }] };
    res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'fixture' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const keys = ['ECHA_MCP_TRANSPORT', 'ECHA_MCP_URL', 'ECHA_MCP_ALLOWED_TOOLS', 'ECHA_MCP_ALLOWED_RESOURCES', 'ECHA_MCP_ALLOWED_PROMPTS'] as const;
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  Object.assign(process.env, { ECHA_MCP_TRANSPORT: 'http', ECHA_MCP_URL: `http://127.0.0.1:${address.port}/mcp`,
    ECHA_MCP_ALLOWED_TOOLS: '', ECHA_MCP_ALLOWED_RESOURCES: uri, ECHA_MCP_ALLOWED_PROMPTS: 'review' });
  const store = new Store(':memory:');
  const project = store.createProject('Content lifecycle');
  store.setProjectPrivacyPolicy(project.id, 0, 'cloud-assisted');
  let releases = 0;
  const api = createMcpContentApi(store, (_id, _transport, signal) => ({ signal, release: () => { releases++; }, check: () => signal.throwIfAborted() }));
  const base = `/v1/projects/${project.id}/mcp/content`;
  try {
    for (const [path, body] of [[base, undefined], [base + '/read', { uri }], [base + '/prompt', { name: 'review', arguments: {} }]] as const) {
      const deleting = new Promise<void>(resolve => { onDelete = resolve; });
      const response = api.request(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined);
      await deleting;
      const before = releases;
      assert.equal(before, [base, base + '/read', base + '/prompt'].indexOf(path));
      finishDelete?.(); finishDelete = undefined;
      assert.equal((await response).status, 200);
      assert.equal(releases, before + 1);
    }
  } finally {
    finishDelete?.(); server.closeAllConnections(); server.close(); await once(server, 'close'); store.close();
    for (const key of keys) { const value = previous[key]; if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});
