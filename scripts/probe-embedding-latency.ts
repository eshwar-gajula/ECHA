import { OllamaEmbeddings } from '../src/ollama-embeddings.js';

if (process.argv.length !== 3 || process.argv[2] !== '--live') {
  console.error('Usage: pnpm exec tsx scripts/probe-embedding-latency.ts --live');
  process.exitCode = 2;
} else {
  const timings: Array<{ operation: string; ms: number; outcome: string }> = [];
  const fetcher: typeof fetch = async (input, init) => {
    const operation = String(input).endsWith('/api/tags') ? 'tags' : 'embed';
    const start = performance.now();
    try {
      const response = await fetch(input, init);
      timings.push({ operation, ms: Math.round(performance.now() - start), outcome: response.ok ? 'ok' : 'http-error' });
      return response;
    } catch (error) {
      timings.push({ operation, ms: Math.round(performance.now() - start), outcome: 'request-failed' });
      throw error;
    }
  };
  const signal = AbortSignal.timeout(90_000);
  const runs: Array<{ deadlineMs: number; totalMs: number; outcome: string; requests: typeof timings }> = [];
  try {
    const client = new OllamaEmbeddings({ endpoint: process.env.ECHA_OLLAMA_EMBEDDING_URL ?? 'http://127.0.0.1:11411',
      model: process.env.ECHA_OLLAMA_EMBEDDING_MODEL ?? 'nomic-embed-text:latest', timeoutMs: 30_000, fetcher });
    for (const deadlineMs of [15_000, 15_000, 2500, 2500, 2500]) {
      const start = performance.now(), offset = timings.length;
      let outcome = 'ok';
      try { await client.embed(['Find the local workspace directory identity check.'], AbortSignal.any([signal, AbortSignal.timeout(deadlineMs)])); }
      catch { outcome = signal.aborted ? 'overall-deadline' : 'failed-or-deadline'; }
      runs.push({ deadlineMs, totalMs: Math.round(performance.now() - start), outcome, requests: timings.slice(offset) });
      signal.throwIfAborted();
    }
    console.log(JSON.stringify({ evidence: 'live-local-synthetic-query', timing: 'fetch-to-headers', runs }));
    if (runs.some(run => run.outcome !== 'ok')) process.exitCode = 1;
  } catch {
    console.error(JSON.stringify({ evidence: 'live-local-synthetic-query', outcome: 'probe-failed', runs }));
    process.exitCode = 1;
  }
}
