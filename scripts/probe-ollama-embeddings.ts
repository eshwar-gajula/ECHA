import { OllamaEmbeddings } from '../src/ollama-embeddings.js';

// Explicit opt-in. Inputs are fixed synthetic strings and vectors are never printed.
if (process.argv.length !== 3 || process.argv[2] !== '--live') {
  console.error('Usage: pnpm exec tsx scripts/probe-ollama-embeddings.ts --live');
  process.exitCode = 2;
} else {
  const client = new OllamaEmbeddings({ endpoint: 'http://127.0.0.1:11411', model: 'nomic-embed-text:latest', timeoutMs: 60_000 });
  const start = performance.now();
  try {
    const result = await client.embed(['A database transaction commits a record.', 'A browser displays a web page.']);
    console.log(JSON.stringify({ passed: true, model: result.identity.model, digest: result.identity.digest,
      dimensions: result.dimensions, count: result.vectors.length, elapsedMs: Math.round(performance.now() - start) }));
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'OLLAMA_EMBED_UNAVAILABLE');
    process.exitCode = 1;
  }
}
