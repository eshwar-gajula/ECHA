import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OllamaEmbeddings } from '../src/ollama-embeddings.js';
import { SemanticMemoryIndex } from '../src/semantic-memory.js';
import { Store } from '../src/storage.js';

// Explicit opt-in. Only fixed synthetic text goes to the validated loopback endpoint.
if (process.argv.length !== 3 || process.argv[2] !== '--live') {
  console.error('Usage: pnpm exec tsx scripts/probe-semantic-memory.ts --live');
  process.exitCode = 2;
} else {
  const directory = await mkdtemp(join(tmpdir(), 'echa-semantic-memory-probe-'));
  let store: Store | undefined;
  const start = performance.now();
  const signal = AbortSignal.timeout(180_000);
  let stage = 'configuration';
  try {
    const client = new OllamaEmbeddings({ endpoint: process.env.ECHA_OLLAMA_EMBEDDING_URL ?? 'http://127.0.0.1:11411',
      model: process.env.ECHA_OLLAMA_EMBEDDING_MODEL ?? 'nomic-embed-text:latest', timeoutMs: 90_000 });
    store = new Store(join(directory, 'probe.db'));
    const project = store.createProject('Synthetic probe'), other = store.createProject('Isolated project');
    const bicycle = store.createMemory(project.id, 'The bicycle needs its punctured inner tube replaced.', 'synthetic');
    const bread = store.createMemory(project.id, 'The sourdough bread dough needs a fermented starter.', 'synthetic');
    store.createMemory(other.id, 'Private bicycle information in another project.', 'synthetic');
    const index = new SemanticMemoryIndex(store, client);
    stage = 'build';
    const status = await index.build(project.id, signal);
    assert.equal(status.state, 'ready'); assert.equal(status.memories, 2); assert.ok(status.dimensions);
    stage = 'search';
    const results = await index.search(project.id, 'How should I repair a flat bike tire?', 2, signal);
    assert.equal(results[0]?.id, bicycle.id);
    assert.ok(results.every(item => item.projectId === project.id));
    stage = 'correction';
    assert.ok(store.correctMemory(project.id, bicycle.id, bicycle.revision, 'The bicycle has a new inner tube.'));
    await assert.rejects(index.search(project.id, 'bike', 2, signal), /SEMANTIC_MEMORY_STALE/u);
    stage = 'purge';
    assert.equal(store.deleteMemory(project.id, bread.id), true);
    const remaining = Number(store.db.prepare('SELECT COUNT(*) AS n FROM memory_semantic_vectors WHERE project_id=?').get(project.id)?.n);
    assert.equal(remaining, 0);
    console.log(JSON.stringify({ passed: true, liveLocalEmbedding: true, model: status.model, dimensions: status.dimensions,
      build: true, search: true, projectIsolation: true, correctionInvalidation: true, deletionPurge: true,
      elapsedMs: Math.round(performance.now() - start) }));
  } catch {
    console.error(JSON.stringify({ passed: false, stage, reason: signal.aborted ? 'deadline-exceeded' : 'verification-failed' }));
    process.exitCode = 1;
  } finally {
    store?.close();
    try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); }
    catch { console.error('Isolated probe cleanup failed.'); process.exitCode = 1; }
  }
}
