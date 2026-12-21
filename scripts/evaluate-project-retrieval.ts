import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { OllamaEmbeddings } from '../src/ollama-embeddings.js';
import { Store } from '../src/storage.js';
import { evaluateProjectRetrieval, loadProjectCorpus } from './fixtures/project-retrieval-runner.js';

if (process.argv.length !== 3 || process.argv[2] !== '--live') {
  console.error('Usage: pnpm exec tsx scripts/evaluate-project-retrieval.ts --live');
  process.exitCode = 2;
} else {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const signal = AbortSignal.timeout(600_000);
  let directory: string | undefined, store: Store | undefined, stage = 'configuration';
  try {
    const embeddings = new OllamaEmbeddings({ endpoint: process.env.ECHA_OLLAMA_EMBEDDING_URL ?? 'http://127.0.0.1:11411',
      model: process.env.ECHA_OLLAMA_EMBEDDING_MODEL ?? 'nomic-embed-text:latest', timeoutMs: 90_000 });
    stage = 'corpus';
    const documents = await loadProjectCorpus(root);
    signal.throwIfAborted();
    directory = await mkdtemp(resolve(tmpdir(), 'echa-project-retrieval-'));
    store = new Store(resolve(directory, 'evaluation.db'));
    stage = 'evaluation';
    const report = await evaluateProjectRetrieval(store, documents, embeddings, signal, 'live-local-embeddings');
    console.log(JSON.stringify(report));
    // A degraded run is still reported, but cannot be mistaken for a successful live benchmark.
    if (report.failures) process.exitCode = 1;
  } catch {
    console.error(JSON.stringify({ passed: false, stage, reason: signal.aborted ? 'deadline-exceeded' : 'evaluation-failed' }));
    process.exitCode = 1;
  } finally {
    store?.close();
    if (directory) {
      try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); }
      catch { console.error('Isolated evaluation cleanup failed.'); process.exitCode = 1; }
    }
  }
}
