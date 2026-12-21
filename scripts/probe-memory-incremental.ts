import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OllamaEmbeddings } from '../src/ollama-embeddings.js';
import { SemanticMemoryIndex } from '../src/semantic-memory.js';
import { Store } from '../src/storage.js';

if (process.argv.length !== 3 || process.argv[2] !== '--live') {
  console.error('Usage: pnpm exec tsx scripts/probe-memory-incremental.ts --live');
  process.exitCode = 2;
} else {
  const dir = await mkdtemp(join(tmpdir(), 'echa-memory-incremental-'));
  let store: Store | undefined, stage = 'configuration';
  const signal = AbortSignal.timeout(180_000);
  try {
    const client = new OllamaEmbeddings({ endpoint: process.env.ECHA_OLLAMA_EMBEDDING_URL ?? 'http://127.0.0.1:11411',
      model: process.env.ECHA_OLLAMA_EMBEDDING_MODEL ?? 'nomic-embed-text:latest', timeoutMs: 90_000 });
    store = new Store(join(dir, 'probe.db'));
    const project = store.createProject('Synthetic memory');
    const other = store.createProject('Isolated memory');
    const bicycle = store.createMemory(project.id, 'The bicycle needs a new inner tube.', 'synthetic');
    store.createMemory(project.id, 'Sourdough bread needs a fermented starter.', 'synthetic');
    store.createMemory(other.id, 'An unrelated project has a private bicycle.', 'synthetic');
    let embedded = 0;
    const index = new SemanticMemoryIndex(store, { resolveIdentity: client.resolveIdentity.bind(client),
      async embed(texts, abort) { embedded += texts.length; return client.embed(texts, abort); } });
    stage = 'initial-build';
    await index.build(project.id, signal); assert.equal(embedded, 2);
    stage = 'correction';
    assert.ok(store.correctMemory(project.id, bicycle.id, bicycle.revision, 'The bicycle has a new inner tube and tire.'));
    embedded = 0;
    await index.build(project.id, signal); assert.equal(embedded, 1);
    stage = 'search';
    assert.equal((await index.search(project.id, 'How do I repair a flat bike tire?', 2, signal))[0]?.id, bicycle.id);
    console.log(JSON.stringify({ passed: true, liveLocalEmbedding: true, initialMemories: 2,
      incrementalEmbeddedMemories: 1, search: true, projectIsolation: true }));
  } catch {
    console.error(JSON.stringify({ passed: false, stage, reason: signal.aborted ? 'deadline-exceeded' : 'verification-failed' }));
    process.exitCode = 1;
  } finally {
    store?.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
