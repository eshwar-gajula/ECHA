import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { createMcpSubscriptionApi } from '../src/mcp-subscription-api.js';
import { Store } from '../src/storage.js';

const uri = 'memory://project/guide';
async function fixture() {
  const methods: string[] = [];
  let notifications: ServerResponse | undefined;
  const server = createServer(async (req, res) => {
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(': ready\n\n'); notifications = res; return;
    }
    if (req.method === 'DELETE') { res.writeHead(204).end(); return; }
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk as Buffer);
    const m = JSON.parse(Buffer.concat(chunks).toString()) as { id?: number; method: string };
    methods.push(m.method);
    if (m.id === undefined) { res.writeHead(202).end(); return; }
    const result = m.method === 'initialize' ? { protocolVersion: '2025-11-25', capabilities: { resources: { subscribe: true } } }
      : m.method === 'resources/list' ? { resources: [{ uri, name: 'Guide' }] } : {};
    res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'test-session' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const values = { ECHA_MCP_TRANSPORT: 'http', ECHA_MCP_URL: `http://127.0.0.1:${address.port}/mcp`,
    ECHA_MCP_ALLOWED_TOOLS: '', ECHA_MCP_ALLOWED_RESOURCES: uri, ECHA_MCP_ALLOWED_PROMPTS: '', ECHA_MCP_AGENT_READ_TOOLS: '' };
  const previous = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  Object.assign(process.env, values);
  return {
    methods,
    update() { notifications?.write('data: ' + JSON.stringify({ jsonrpc: '2.0', method: 'notifications/resources/updated', params: { uri } }) + '\n\n'); },
    async close() {
      for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
      server.closeAllConnections(); server.close(); await once(server, 'close');
    }
  };
}
const decode = (part: ReadableStreamReadResult<Uint8Array>) => new TextDecoder().decode(part.value);

test('a restored cloud policy cannot revive an older MCP watch on another gateway', { timeout: 15_000 }, async () => {
  const server = await fixture(), dir = mkdtempSync(join(tmpdir(), 'echa-mcp-policy-')), path = join(dir, 'store.db');
  const store = new Store(path), other = new Store(path, undefined, { recoverTerminalSessions: false });
  const project = store.createProject('Watch'), token = randomBytes(32).toString('hex');
  const api = createApi(store, token), headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const base = `/v1/projects/${project.id}/mcp/subscriptions`;
  try {
    const created = await api.request(base, { method: 'POST', headers, body: JSON.stringify({ uri }) });
    assert.equal(created.status, 201);
    const { id } = await created.json() as { id: string };
    const response = await api.request(`${base}/${id}/events`, { headers });
    const reader = response.body!.getReader(); assert.match(decode(await reader.read()), /connected/u);
    other.setProjectPrivacyPolicy(project.id, 0, 'local-only');
    other.setProjectPrivacyPolicy(project.id, 1, 'cloud-assisted');
    server.update();
    assert.equal((await reader.read()).done, true);
  } finally { await api.dispose(); other.close(); store.close(); await server.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('gateway authenticates, enforces privacy and allowlist, streams updates, and revokes active watches', async () => {
  const server = await fixture(), store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const project = store.createProject('Watch'), other = store.createProject('Other');
  assert.ok(store.setProjectPrivacyPolicy(project.id, 0, 'local-only'));
  const api = createApi(store, token);
  const base = `/v1/projects/${project.id}/mcp/subscriptions`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const post = (value: unknown) => api.request(base, { method: 'POST', headers, body: JSON.stringify(value) });
  try {
    assert.equal((await api.request(base, { method: 'POST', body: '{}' })).status, 401);
    assert.equal((await post({ uri })).status, 403);
    assert.ok(store.setProjectPrivacyPolicy(project.id, 1, 'cloud-assisted'));
    assert.equal((await post({ uri, extra: true })).status, 400);
    assert.equal((await post({ uri: 'memory://private/other' })).status, 403);
    const created = await post({ uri }); assert.equal(created.status, 201);
    const { id } = await created.json() as { id: string };
    assert.equal((await api.request(`/v1/projects/${other.id}/mcp/subscriptions/${id}/events`, { headers })).status, 404);
    const response = await api.request(`${base}/${id}/events`, { headers });
    assert.equal(response.status, 200); assert.match(response.headers.get('cache-control') ?? '', /no-store/u);
    const reader = response.body!.getReader();
    assert.match(decode(await reader.read()), /event: connected/u);
    server.update();
    assert.match(decode(await reader.read()), /event: resource-updated/u);
    const revoke = await api.request(`/v1/projects/${project.id}/privacy`, {
      method: 'PUT', headers, body: JSON.stringify({ revision: 2, privacy: 'local-only' })
    });
    // Use the public policy endpoint so active cloud leases are cancelled.
    assert.equal(revoke.status, 200);
    assert.equal((await reader.read()).done, true);
    assert.equal((await api.request(`${base}/${id}/events`, { headers })).status, 404);
  } finally { await api.dispose(); store.close(); await server.close(); }
});

test('watch expires and releases upstream subscription; cancellation closes an attached stream', async () => {
  const server = await fixture(), store = new Store(':memory:'), project = store.createProject('Expiry');
  store.setProjectPrivacyPolicy(project.id, 0, 'cloud-assisted');
  const api = createMcpSubscriptionApi(store, (_id, _transport, signal) => ({ signal, release() {}, check: () => signal.throwIfAborted() }), 80);
  const base = `/v1/projects/${project.id}/mcp/subscriptions`;
  const create = () => api.app.request(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ uri }) });
  try {
    const created = await create(); assert.equal(created.status, 201);
    const { id } = await created.json() as { id: string };
    const response = await api.app.request(`${base}/${id}/events`);
    const reader = response.body!.getReader(); await reader.read();
    assert.equal((await reader.read()).done, true);
    assert.equal((await api.app.request(`${base}/${id}/events`)).status, 404);
    const second = await create(); assert.equal(second.status, 201);
    const next = await second.json() as { id: string };
    const stream = await api.app.request(`${base}/${next.id}/events`);
    await stream.body!.cancel();
    assert.equal((await api.app.request(`${base}/${next.id}/events`)).status, 404);
  } finally { await api.dispose(); store.close(); await server.close(); }
});
