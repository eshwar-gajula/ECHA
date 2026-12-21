import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

test('semantic memory API and chat use only active project memories and fall back after correction', async () => {
  const seen: string[] = [];
  let onEmbed: (() => void) | undefined;
  const server = createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/tags') {
      res.end(JSON.stringify({ models: [{ name: 'fixture:latest', digest: 'a'.repeat(64) }] })); return;
    }
    if (req.url === '/api/show') {
      res.end(JSON.stringify({ capabilities: ['embedding'] })); return;
    }
    if (req.url === '/api/embed') {
      let body = ''; for await (const chunk of req) body += String(chunk);
      const input = JSON.parse(body) as { model: string; input: string[] };
      seen.push(...input.input);
      onEmbed?.();
      res.end(JSON.stringify({ model: input.model, embeddings: input.input.map(text => /car|automobile/iu.test(text) ? [1, 0] : [0, 1]) })); return;
    }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const previous = [process.env.ECHA_OLLAMA_EMBEDDING_URL, process.env.ECHA_OLLAMA_EMBEDDING_MODEL];
  process.env.ECHA_OLLAMA_EMBEDDING_URL = `http://127.0.0.1:${address.port}`;
  process.env.ECHA_OLLAMA_EMBEDDING_MODEL = 'fixture:latest';
  const store = new Store(':memory:');
  let chatCalls = 0;
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }],
    (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture', capabilities: ['chat', 'tools'] }] });
      chatCalls++;
      const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
      if (chatCalls === 1) assert.ok(body.messages.some(message => message.content.includes('An automobile is parked')));
      else assert.ok(body.messages.every(message => !message.content.includes('An automobile is parked')));
      assert.ok(body.messages.every(message => !message.content.includes('Foreign private car')));
      return Response.json({ choices: [{ message: { content: 'Saved note found.' } }] });
    }) as typeof fetch);
  const token = 'semantic-memory-api-fixture-token-0000000000', app = createApi(store, token, registry);
  const request = (path: string, method = 'GET', body?: unknown) => app.request(path, { method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  try {
    const project = store.createProject('One'), other = store.createProject('Other');
    const memory = store.createMemory(project.id, 'An automobile is parked.', 'manual');
    store.createMemory(other.id, 'Foreign private car.', 'manual');
    const root = `/v1/projects/${project.id}/memories/semantic`;
    assert.equal((await app.request(root)).status, 401);
    assert.equal((await request(root, 'POST')).status, 200);
    const found = await (await request(`${root}/search?q=car`)).json() as { memories: Array<{ id: string }> };
    assert.equal(found.memories[0]?.id, memory.id);
    assert.ok(!seen.includes('Foreign private car.'));
    const conversation = store.createConversation(project.id, 'Chat');
    const chat = await request('/v1/chat', 'POST', { projectId: project.id, conversationId: conversation.id,
      privacy: 'local-only', messages: [{ role: 'user', content: 'car' }] });
    assert.equal(chat.status, 200, await chat.clone().text()); assert.equal(chatCalls, 1);
    onEmbed = () => { onEmbed = undefined; store.deleteMemory(project.id, memory.id); };
    const raced = await request('/v1/chat', 'POST', { projectId: project.id, conversationId: conversation.id,
      privacy: 'local-only', messages: [{ role: 'user', content: 'car' }] });
    assert.equal(raced.status, 200, await raced.clone().text()); assert.equal(chatCalls, 2);
    const replacement = store.createMemory(project.id, 'An automobile is parked.', 'manual');
    store.correctMemory(project.id, replacement.id, replacement.revision, 'Updated note.');
    assert.equal((await request(`${root}/search?q=car`)).status, 409);
    assert.equal((await request(`/v1/projects/${other.id}/memories/semantic/search?q=car`)).status, 409);
    assert.equal((await request(`${root}/search?q=`)).status, 400);
  } finally {
    app.dispose(); registry.dispose(); store.close();
    for (const [index, key] of ['ECHA_OLLAMA_EMBEDDING_URL', 'ECHA_OLLAMA_EMBEDDING_MODEL'].entries()) {
      const value = previous[index]; if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
