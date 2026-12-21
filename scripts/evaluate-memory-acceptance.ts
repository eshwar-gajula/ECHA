import { OllamaEmbeddings } from '../src/ollama-embeddings.js';
import { Store } from '../src/storage.js';
import { evaluateMemoryAcceptance } from './fixtures/memory-retrieval-evaluation.js';

if (process.argv.length !== 3 || process.argv[2] !== '--live') {
  console.error('Usage: pnpm exec tsx scripts/evaluate-memory-acceptance.ts --live');
  process.exitCode = 2;
} else {
  const signal = AbortSignal.timeout(600_000);
  let store: Store | undefined;
  try {
    const endpoint = process.env.ECHA_OLLAMA_EMBEDDING_URL, model = process.env.ECHA_OLLAMA_EMBEDDING_MODEL;
    if (!endpoint || !model) throw new Error('EMBEDDING_CONFIGURATION_REQUIRED');
    const client = new OllamaEmbeddings({ endpoint, model, timeoutMs: 90_000 });
    store = new Store(':memory:');
    const report = await evaluateMemoryAcceptance(store, client, signal, 'live-local-embeddings');
    console.log(JSON.stringify(report));
    if (report.failures || report.buildFailure) process.exitCode = 1;
  } catch {
    console.error(JSON.stringify({ passed: false, reason: signal.aborted ? 'deadline-exceeded' : 'evaluation-failed' }));
    process.exitCode = 1;
  } finally { store?.close(); }
}
