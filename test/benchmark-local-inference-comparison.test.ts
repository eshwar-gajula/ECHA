import assert from 'node:assert/strict';
import test from 'node:test';
import { compareLocalInferenceBenchmark } from '../scripts/benchmark-local-inference-support.js';
import { localOllamaDigest, parseLocalInferenceBenchmark, runLocalInferenceBenchmark } from '../scripts/benchmark-local-inference.js';

const workload = { model: 'fixture:1b', modelDigest: 'a'.repeat(64), endpointOrigin: 'http://127.0.0.1:11434', iterations: 5, warmup: 1, maxOutputTokens: 16 };
const environment = { platform: 'win32', arch: 'x64', node: 'v24', cpu: 'fixture', logicalCpus: 8, totalMemoryBytes: 1000 };
const metrics = { timeToFirstContent: { count: 5, minMs: 1, p50Ms: 2, p95Ms: 4, maxMs: 4 },
  totalInference: { count: 5, minMs: 2, p50Ms: 3, p95Ms: 6, maxMs: 6 } };
const report = () => structuredClone({ schemaVersion: 1, workload, environment, metrics });

test('inference comparisons reject different models, endpoints, hardware and incomplete samples', () => {
  assert.deepEqual(compareLocalInferenceBenchmark(report(), workload, environment, metrics).totalInference, { p50DeltaMs: 0, p95DeltaMs: 0 });
  for (const change of [
    (r: ReturnType<typeof report>) => { r.workload.model = 'other'; },
    (r: ReturnType<typeof report>) => { r.workload.modelDigest = 'b'.repeat(64); },
    (r: ReturnType<typeof report>) => { r.workload.endpointOrigin = 'http://127.0.0.1:1234'; },
    (r: ReturnType<typeof report>) => { r.environment.cpu = 'other'; },
    (r: ReturnType<typeof report>) => { r.metrics.totalInference.count = 4; },
    (r: ReturnType<typeof report>) => { r.metrics.timeToFirstContent.p95Ms = 1; }
  ]) {
    const prior = report(); change(prior);
    assert.throws(() => compareLocalInferenceBenchmark(prior, workload, environment, metrics), /INCOMPATIBLE_BASELINE/u);
  }
});

test('optional Ollama verification rejects missing, duplicate and changed model digests', async () => {
  const args = ['--run-local-inference', '--model', workload.model, '--base-url', workload.endpointOrigin + '/v1', '--verify-ollama-digest'];
  const options = parseLocalInferenceBenchmark(args);
  assert.throws(() => parseLocalInferenceBenchmark([...args.slice(0, -1), '--baseline', 'baseline.json']), /INVALID_LOCAL_BENCHMARK_ARGUMENTS/u);
  for (const models of [[], [{ name: workload.model, digest: 'invalid' }],
    [{ name: workload.model, digest: workload.modelDigest }, { name: workload.model, digest: workload.modelDigest }]]) {
    await assert.rejects(localOllamaDigest(options, (async () => Response.json({ models })) as typeof fetch), /DIGEST_UNAVAILABLE/u);
  }
  let catalogs = 0;
  const fetcher = (async (url: RequestInfo | URL) => String(url).endsWith('/api/tags')
    ? Response.json({ models: [{ name: workload.model, digest: (++catalogs === 1 ? 'a' : 'b').repeat(64) }] })
    : new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })) as typeof fetch;
  await assert.rejects(runLocalInferenceBenchmark({ ...options, iterations: 1, warmup: 0 }, true, fetcher), /MODEL_CHANGED/u);
});
