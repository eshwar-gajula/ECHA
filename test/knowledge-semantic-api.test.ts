import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

test('authenticated semantic API builds locally, verifies source hashes and rejects stale or foreign indexes', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-semantic-api-'));
  const workspace = join(directory, 'workspace'); mkdirSync(workspace);
  writeFileSync(join(workspace, 'transport.md'), 'An automobile is parked.\n');
  writeFileSync(join(workspace, 'fruit.md'), 'Fresh apples and pears.\n');
  const digest = 'a'.repeat(64);
  const calls: string[] = [];
  const embeddingInputs: string[] = [];
  const server = createServer(async (req, res) => {
    calls.push(req.url ?? '');
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/tags') {
      res.end(JSON.stringify({ models: [{ name: 'fixture:latest', model: 'fixture:latest', digest }] })); return;
    }
    if (req.url === '/api/show') {
      res.end(JSON.stringify({ capabilities: ['embedding'] })); return;
    }
    if (req.url === '/api/embed') {
      let body = '';
      for await (const chunk of req) body += String(chunk);
      const input = JSON.parse(body) as { model: string; input: string[]; truncate: boolean };
      embeddingInputs.push(...input.input);
      assert.equal(input.truncate, false);
      res.end(JSON.stringify({ model: input.model, embeddings: input.input.map(text => /automobile|car/iu.test(text) ? [1, 0] : [0, 1]) })); return;
    }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const previous = { root: process.env.ECHA_WORKSPACE_ROOT, url: process.env.ECHA_OLLAMA_EMBEDDING_URL, model: process.env.ECHA_OLLAMA_EMBEDDING_MODEL };
  process.env.ECHA_WORKSPACE_ROOT = directory;
  process.env.ECHA_OLLAMA_EMBEDDING_URL = `http://127.0.0.1:${address.port}`;
  process.env.ECHA_OLLAMA_EMBEDDING_MODEL = 'fixture:latest';
  const store = new Store(':memory:');
  const token = ['semantic-test', 'fixture'.repeat(5)].join('-');
  let chatCalls = 0;
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }],
    (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture-chat', capabilities: ['chat', 'tools'] }] });
      chatCalls++;
      const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
      assert.ok(body.messages.some(message => message.content.includes('An automobile is parked.')));
      return Response.json({ choices: [{ message: { content: 'An automobile is parked. [[ECHA-CITATION:S1]]' } }] });
    }) as typeof fetch);
  const app = createApi(store, token, registry);
  const request = (path: string, method = 'GET', body?: unknown) => app.request(path, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  try {
    const project = store.createProject('Transport'), other = store.createProject('Other');
    const root = `/v1/projects/${project.id}/knowledge`;
    assert.equal((await app.request(`${root}/semantic`)).status, 401);
    assert.equal((await request(`${root}/sync`, 'POST', { workspaceRoot: workspace })).status, 200);
    assert.equal((await request(`${root}/semantic`, 'POST')).status, 200);
    const status = await (await request(`${root}/semantic`)).json() as { status: { state: string; dimensions: number } };
    assert.equal(status.status.state, 'ready'); assert.equal(status.status.dimensions, 2);
    const response = await request(`${root}/search?q=car&mode=semantic`);
    const result = await response.json() as { results: Array<{ path: string }>; staleCount: number };
    assert.equal(result.results[0]?.path, 'transport.md'); assert.equal(result.staleCount, 0);
    const hybridResponse = await request(`${root}/search?q=automobile&mode=hybrid`);
    assert.equal(hybridResponse.status, 200);
    const hybrid = await hybridResponse.json() as { results: Array<{ path: string }>; staleCount: number; needsSync: boolean };
    assert.deepEqual(hybrid.results.map(item => item.path), ['transport.md']);
    assert.equal(hybrid.staleCount, 0); assert.equal(hybrid.needsSync, false);
    const hybridMeaning = await (await request(`${root}/search?q=car&mode=hybrid`)).json() as typeof hybrid;
    assert.equal(hybridMeaning.results[0]?.path, 'transport.md');
    assert.equal((await request(`/v1/projects/${other.id}/knowledge/search?q=car&mode=hybrid`)).status, 409);
    assert.equal((await request(`${root}/search?q=&mode=hybrid`)).status, 400);
    const conversationResponse = await request(`/v1/projects/${project.id}/conversations`, 'POST', { title: 'Research', mode: 'research' });
    assert.equal(conversationResponse.status, 201);
    const conversation = await conversationResponse.json() as { id: string };
    const chat = await request('/v1/chat', 'POST', { projectId: project.id, conversationId: conversation.id,
      privacy: 'local-only', messages: [{ role: 'user', content: 'car' }] });
    assert.equal(chat.status, 200, await chat.clone().text());
    const answer = await chat.json() as { citations: Array<{ sha256: string }> };
    assert.equal(chatCalls, 1); assert.equal(answer.citations.length, 1);
    const beforeAttachmentQuery = embeddingInputs.length;
    const attachmentChat = await request('/v1/chat', 'POST', { projectId: project.id, conversationId: conversation.id,
      privacy: 'local-only', messages: [{ role: 'user', content: 'car\n[Begin extracted document context]\n' +
        'Unrelated reference material. '.repeat(30) + '\n[End extracted document context]' }] });
    assert.equal(attachmentChat.status, 200, await attachmentChat.clone().text());
    assert.deepEqual(embeddingInputs.slice(beforeAttachmentQuery), ['car']);
    assert.equal((await request(`/v1/projects/${other.id}/knowledge/search?q=car&mode=semantic`)).status, 200);
    assert.equal((await request(`/v1/projects/${other.id}/knowledge/semantic`, 'POST')).status, 409);
    writeFileSync(join(workspace, 'transport.md'), 'Changed on disk.\n');
    const stale = await (await request(`${root}/search?q=car&mode=semantic`)).json() as { results: unknown[]; staleCount: number; needsSync: boolean };
    assert.equal(stale.results.length, 0); assert.equal(stale.staleCount, 1); assert.equal(stale.needsSync, true);
    const staleHybrid = await (await request(`${root}/search?q=automobile&mode=hybrid`)).json() as typeof hybrid;
    assert.deepEqual(staleHybrid.results, []); assert.equal(staleHybrid.staleCount, 1, 'A stale file in both lists is counted once');
    assert.equal(staleHybrid.needsSync, true);
    assert.ok(calls.includes('/api/embed')); assert.ok(calls.includes('/api/show'));
    assert.ok(calls.every(path => ['/api/tags', '/api/show', '/api/embed'].includes(path)));
    assert.equal((await request(`${root}/search?q=car&mode=unknown`)).status, 400);
  } finally {
    app.dispose(); store.close();
    for (const [key, value] of Object.entries({ ECHA_WORKSPACE_ROOT: previous.root, ECHA_OLLAMA_EMBEDDING_URL: previous.url,
      ECHA_OLLAMA_EMBEDDING_MODEL: previous.model })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    // The fixture has finished serving requests. Close idle or abandoned
    // keep-alive sockets before waiting for the listener to shut down.
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    rmSync(directory, { recursive: true, force: true });
  }
});
