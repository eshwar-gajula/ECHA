import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KnowledgeSemanticIndex } from '../src/knowledge-semantic.js';
import { OllamaEmbeddings } from '../src/ollama-embeddings.js';
import { synchronizeProjectKnowledge } from '../src/knowledge-index.js';
import { Store } from '../src/storage.js';

if (process.argv.length !== 3 || process.argv[2] !== '--live') {
  console.error('Usage: pnpm exec tsx scripts/probe-knowledge-incremental.ts --live');
  process.exitCode = 2;
} else {
  const dir = await mkdtemp(join(tmpdir(), 'echa-knowledge-incremental-'));
  let store: Store | undefined, stage = 'configuration';
  const signal = AbortSignal.timeout(180_000);
  try {
    const client = new OllamaEmbeddings({ endpoint: process.env.ECHA_OLLAMA_EMBEDDING_URL ?? 'http://127.0.0.1:11411',
      model: process.env.ECHA_OLLAMA_EMBEDDING_MODEL ?? 'nomic-embed-text:latest', timeoutMs: 90_000 });
    const workspace = join(dir, 'workspace'); await mkdir(workspace);
    await writeFile(join(workspace, 'bicycle.md'), 'Replace the punctured bicycle inner tube.');
    await writeFile(join(workspace, 'bread.md'), 'Sourdough bread needs a fermented starter.');
    store = new Store(join(dir, 'probe.db'));
    const project = store.createProject('Synthetic incremental probe');
    let embedded = 0;
    const index = new KnowledgeSemanticIndex(store, {
      resolveIdentity: client.resolveIdentity.bind(client),
      async embed(texts, abort) { embedded += texts.length; return client.embed(texts, abort); }
    });
    stage = 'initial-build';
    await synchronizeProjectKnowledge(store, project.id, workspace, { allowedRoot: dir, signal });
    const initial = await index.build(project.id, signal);
    assert.equal(initial.chunks, 2); assert.equal(embedded, 3);
    stage = 'incremental-build';
    await writeFile(join(workspace, 'bicycle.md'), 'Replace the punctured bicycle inner tube and inflate the tire.');
    await synchronizeProjectKnowledge(store, project.id, workspace, { allowedRoot: dir, signal });
    assert.equal((await index.status(project.id, signal)).state, 'stale');
    embedded = 0;
    const rebuilt = await index.build(project.id, signal);
    assert.equal(rebuilt.state, 'ready'); assert.equal(rebuilt.chunks, 2); assert.equal(embedded, 2);
    stage = 'search';
    const results = await index.search(project.id, 'How do I fix a flat bike tire?', signal);
    assert.equal(results[0]?.path, 'bicycle.md');
    console.log(JSON.stringify({ passed: true, liveLocalEmbedding: true, model: rebuilt.model,
      initialChunks: 2, incrementalEmbeddedChunks: 1, readinessProbesPerBuild: 1, search: true }));
  } catch {
    console.error(JSON.stringify({ passed: false, stage, reason: signal.aborted ? 'deadline-exceeded' : 'verification-failed' }));
    process.exitCode = 1;
  } finally {
    store?.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
