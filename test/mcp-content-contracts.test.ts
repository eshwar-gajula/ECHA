import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { mcpContentCatalogSchema, mcpPromptMessagesSchema, mcpResourceTextSchema } from '../src/mcp-api-contracts.js';
import { Store } from '../src/storage.js';
import { createServer } from 'node:http';
import { once } from 'node:events';

test('MCP content contracts publish the authenticated routes and bounded text shapes', async () => {
  const store = new Store(':memory:'), token = 'contract-fixture-'.repeat(3), app = createApi(store, token);
  try {
    const response = await app.request('/v1/openapi.json', { headers: { authorization: `Bearer ${token}` } });
    const spec = await response.json() as { paths: Record<string, Record<string, { responses: Record<string, unknown> }>> };
    const base = '/v1/projects/{projectId}/mcp/content';
    assert.ok(spec.paths[base]?.get?.responses['200']);
    assert.ok(spec.paths[base + '/read']?.post?.responses['200']);
    assert.ok(spec.paths[base + '/prompt']?.post?.responses['200']);
    assert.equal((await app.request('/v1/projects/project/mcp/content')).status, 401);
    assert.ok(Value.Check(mcpContentCatalogSchema, { resources: [{ uri: 'file:///a', name: 'A' }], prompts: [{ name: 'review' }] }));
    assert.ok(Value.Check(mcpResourceTextSchema, { contents: [{ uri: 'file:///a', text: 'Hello' }] }));
    assert.ok(Value.Check(mcpPromptMessagesSchema, { messages: [{ role: 'user', content: { type: 'text', text: 'Hello' } }] }));
    assert.equal(Value.Check(mcpResourceTextSchema, { contents: [{ uri: 'file:///a', blob: 'AA==' }] }), false);
  } finally { await app.dispose(); store.close(); }
});

test('changing project privacy cancels an in-flight remote MCP read before cloud is re-enabled', async () => {
  const store = new Store(':memory:'), project = store.createProject('Private transition');
  let started!: () => void;
  const reading = new Promise<void>(resolve => { started = resolve; });
  const server = createServer(async (req, res) => {
    if (req.method === 'DELETE') { res.writeHead(204).end(); return; }
    let body = ''; for await (const chunk of req) body += String(chunk);
    const message = JSON.parse(body) as { id?: number; method: string };
    if (message.id === undefined) { res.writeHead(202).end(); return; }
    if (message.method === 'resources/read') { started(); return; }
    const result = message.method === 'initialize' ? { protocolVersion: '2025-11-25', capabilities: { resources: {} } }
      : { resources: [{ uri: 'memory://project/guide', name: 'Guide' }] };
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const previous = { ...process.env };
  Object.assign(process.env, { ECHA_MCP_TRANSPORT: 'http', ECHA_MCP_URL: `http://127.0.0.1:${address.port}/mcp`,
    ECHA_MCP_ALLOWED_TOOLS: '', ECHA_MCP_ALLOWED_RESOURCES: 'memory://project/guide', ECHA_MCP_ALLOWED_PROMPTS: '' });
  const token = 'privacy-transition-fixture-'.repeat(2), app = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const pending = app.request(`/v1/projects/${project.id}/mcp/content/read`, { method: 'POST', headers, body: JSON.stringify({ uri: 'memory://project/guide' }) });
    await reading;
    const update = (revision: number, privacy: string) => app.request(`/v1/projects/${project.id}/privacy`, {
      method: 'PUT', headers, body: JSON.stringify({ revision, privacy }) });
    assert.equal((await update(0, 'local-only')).status, 200);
    assert.equal((await update(1, 'cloud-assisted')).status, 200);
    const response = await pending;
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'PROJECT_PRIVACY_RESTRICTED' });
  } finally {
    await app.dispose(); store.close(); server.closeAllConnections(); server.close(); await once(server, 'close');
    for (const key of ['ECHA_MCP_TRANSPORT', 'ECHA_MCP_URL', 'ECHA_MCP_ALLOWED_TOOLS', 'ECHA_MCP_ALLOWED_RESOURCES', 'ECHA_MCP_ALLOWED_PROMPTS']) {
      if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
    }
  }
});
