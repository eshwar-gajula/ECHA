import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { synchronizeProjectKnowledge } from '../src/knowledge-index.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { knowledgeCandidateAlternates } from '../src/knowledge-candidate-alternates.js';

test('chat reserves room for current project sources behind stale and duplicate hits', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-chat-knowledge-reserve-'));
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = root;
  const store = new Store(':memory:');
  const project = store.createProject('Current'), other = store.createProject('Other');
  const conversation = store.createConversation(project.id, 'Chat');
  let prompts: Array<{ role: string; content: string }> = [];
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:12345/v1' }], (async (input, init) => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'test' }] });
    prompts = (JSON.parse(String(init?.body)) as { messages: typeof prompts }).messages;
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'Answer [[ECHA-CITATION:S1]]' } }] });
  }) as typeof fetch);
  const token = randomBytes(32).toString('hex');
  const app = createApi(store, token, registry);
  try {
    for (let i = 0; i < 8; i++) await writeFile(join(root, `a-${i}.md`), `Latency measurements ${i}.`);
    await writeFile(join(root, 'z-current.md'), 'Latency measurements current approved source.');
    await synchronizeProjectKnowledge(store, project.id, root, { allowedRoot: root });
    for (let i = 0; i < 8; i++) await unlink(join(root, `a-${i}.md`));
    const response = await app.request('/v1/chat', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only', projectId: project.id, conversationId: conversation.id,
        messages: [{ role: 'user', content: 'latency measurements' }] }) });
    assert.equal(response.status, 200);
    const result = await response.json() as { citations: Array<{ sourceId: string }> };
    assert.equal(result.citations.length, 1);
    assert.equal(store.getKnowledgeSource(project.id, result.citations[0]!.sourceId)?.path, 'z-current.md');
    assert.ok(prompts.some(message => message.role === 'user' && message.content.includes('current approved source')));
    assert.ok(prompts.every(message => !message.content.includes('Latency measurements 0.')));
    assert.deepEqual(store.searchDistinctKnowledgeDocuments(other.id, 'latency'), []);
  } finally {
    app.dispose(); store.close(); await rm(root, { recursive: true, force: true });
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
  }
});

test('chat verifies a current same-content copy within the same project after its representative disappears', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-chat-knowledge-copies-'));
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = root;
  const store = new Store(':memory:');
  const project = store.createProject('Copies'), other = store.createProject('Other');
  const conversation = store.createConversation(project.id, 'Chat');
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:12345/v1' }], (async input =>
    String(input).endsWith('/models') ? Response.json({ data: [{ id: 'test' }] })
      : Response.json({ choices: [{ message: { role: 'assistant', content: 'Answer [[ECHA-CITATION:S1]]' } }] })) as typeof fetch);
  const token = randomBytes(32).toString('hex'), app = createApi(store, token, registry);
  try {
    for (const name of ['a.md', 'b.md', 'c.md']) await writeFile(join(root, name), 'Latency measurements approved source.');
    await synchronizeProjectKnowledge(store, project.id, root, { allowedRoot: root });
    await synchronizeProjectKnowledge(store, other.id, root, { allowedRoot: root });
    const representative = store.searchDistinctKnowledgeDocuments(project.id, 'latency measurements')![0]!;
    const alternatives = knowledgeCandidateAlternates(store, project.id, representative);
    assert.equal(alternatives.length, 2);
    assert.ok(alternatives.every(item => store.getKnowledgeSource(project.id, item.sourceId)));
    await unlink(join(root, representative.path));
    const response = await app.request('/v1/chat', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only', projectId: project.id, conversationId: conversation.id,
        messages: [{ role: 'user', content: 'latency measurements' }] }) });
    assert.equal(response.status, 200);
    const result = await response.json() as { citations: Array<{ sourceId: string }> };
    assert.equal(result.citations.length, 1);
    assert.notEqual(result.citations[0]!.sourceId, representative.sourceId);
    assert.ok(alternatives.some(item => item.sourceId === result.citations[0]!.sourceId));
    assert.ok(store.getKnowledgeSource(project.id, result.citations[0]!.sourceId));
  } finally {
    app.dispose(); store.close(); await rm(root, { recursive: true, force: true });
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
  }
});
