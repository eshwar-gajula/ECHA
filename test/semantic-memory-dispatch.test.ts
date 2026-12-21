import assert from 'node:assert/strict';
import test from 'node:test';
import { SemanticMemoryIndex } from '../src/semantic-memory.js';
import { OllamaEmbeddings } from '../src/ollama-embeddings.js';
import { Store } from '../src/storage.js';

const identity = { model: 'fixture:latest', digest: 'a'.repeat(64) };

test('memory corrected during model discovery is never dispatched for embedding', async () => {
  const store = new Store(':memory:'), project = store.createProject('A');
  const memory = store.createMemory(project.id, 'Original private text', 'manual');
  const sent: string[] = [];
  const index = new SemanticMemoryIndex(store, {
    async resolveIdentity() {
      store.correctMemory(project.id, memory.id, memory.revision, 'Corrected text');
      return identity;
    },
    async embed(texts) { sent.push(...texts); return { identity, dimensions: 2, vectors: texts.map(() => [1, 0]) }; }
  });
  try {
    await assert.rejects(index.build(project.id), /SEMANTIC_MEMORY_CONFLICT/u);
    assert.deepEqual(sent, []);
    assert.equal((await index.status(project.id)).state, 'missing');
  } finally { store.close(); }
});

test('later batches never dispatch a memory made private during earlier inference', async () => {
  const store = new Store(':memory:'), project = store.createProject('A');
  const memories = Array.from({ length: 17 }, (_, i) => store.createMemory(project.id, `Memory ${i}`, 'manual'))
    .sort((a, b) => a.id.localeCompare(b.id));
  const last = memories.at(-1)!;
  const conversation = store.createConversation(project.id, 'Source');
  const message = store.addMessage(project.id, conversation.id, 'user', 'Source text');
  store.db.prepare('UPDATE memories SET source_message_id=? WHERE id=?').run(message.id, last.id);
  const sent: string[] = [];
  const index = new SemanticMemoryIndex(store, {
    async resolveIdentity() { return identity; },
    async embed(texts) {
      sent.push(...texts);
      store.db.prepare('UPDATE conversations SET deleted_at=? WHERE id=?').run(new Date().toISOString(), conversation.id);
      return { identity, dimensions: 2, vectors: texts.map(() => [1, 0]) };
    }
  });
  try {
    await assert.rejects(index.build(project.id), /SEMANTIC_MEMORY_CONFLICT/u);
    assert.equal(sent.length, 16);
    assert.ok(!sent.includes(last.content));
    assert.equal((await index.status(project.id)).state, 'missing');
  } finally { store.close(); }
});

test('Ollama capability discovery cannot dispatch a subsequently corrected memory', async () => {
  const store = new Store(':memory:'), project = store.createProject('A');
  const memory = store.createMemory(project.id, 'Original private text', 'manual');
  const paths: string[] = [];
  const client = new OllamaEmbeddings({ endpoint: 'http://127.0.0.1:11434', model: identity.model,
    fetcher: (async input => {
      const path = new URL(String(input)).pathname;
      paths.push(path);
      if (path === '/api/tags') return Response.json({ models: [{ name: identity.model, digest: identity.digest }] });
      if (path === '/api/show') {
        store.correctMemory(project.id, memory.id, memory.revision, 'Corrected text');
        return Response.json({ capabilities: ['embedding'] });
      }
      throw new Error('Unexpected embedding request');
    }) as typeof fetch });
  try {
    await assert.rejects(new SemanticMemoryIndex(store, client).build(project.id), /SEMANTIC_MEMORY_CONFLICT/u);
    assert.deepEqual(paths, ['/api/tags', '/api/tags', '/api/show']);
  } finally { store.close(); }
});
