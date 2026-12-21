import { cpus, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync, statSync } from 'node:fs';
import { summarizeSamples } from './benchmark-metrics.js';
import { compareLocalInferenceBenchmark } from './benchmark-local-inference-support.js';

export type LocalInferenceBenchmarkOptions = { baseUrl: string; model: string; iterations: number; warmup: number; timeoutMs: number; baseline?: string; verifyOllamaDigest?: boolean };
const prompt = 'Reply with exactly the word READY.';
const maxStreamBytes = 1_000_000;

/** No request is made unless the caller explicitly opts into a local inference run. */
export function parseLocalInferenceBenchmark(args: string[]): LocalInferenceBenchmarkOptions {
  if (!args.includes('--run-local-inference')) throw new Error('LOCAL_INFERENCE_CONSENT_REQUIRED');
  const options: LocalInferenceBenchmarkOptions = { baseUrl: 'http://127.0.0.1:11434/v1', model: '', iterations: 5, warmup: 1, timeoutMs: 60_000 };
  const seen = new Set<string>();
  for (let i = 0; i < args.length;) {
    const flag = args[i++]!;
    if (seen.has(flag)) throw new Error('INVALID_LOCAL_BENCHMARK_ARGUMENTS');
    seen.add(flag);
    if (flag === '--run-local-inference') continue;
    if (flag === '--verify-ollama-digest') { options.verifyOllamaDigest = true; continue; }
    const value = args[i++];
    if (!value) throw new Error('INVALID_LOCAL_BENCHMARK_ARGUMENTS');
    if (flag === '--model') options.model = value;
    else if (flag === '--base-url') options.baseUrl = value;
    else if (flag === '--baseline' && !value.startsWith('--') && value.length <= 1024 && !value.includes('\0')) options.baseline = value;
    else if (['--iterations', '--warmup', '--timeout-ms'].includes(flag) && /^\d+$/u.test(value)) {
      const number = Number(value);
      const [min, max] = flag === '--iterations' ? [1, 20] : flag === '--warmup' ? [0, 3] : [1000, 120_000];
      if (!Number.isSafeInteger(number) || number < min! || number > max!) throw new Error('INVALID_LOCAL_BENCHMARK_ARGUMENTS');
      if (flag === '--iterations') options.iterations = number;
      else if (flag === '--warmup') options.warmup = number;
      else options.timeoutMs = number;
    } else throw new Error('INVALID_LOCAL_BENCHMARK_ARGUMENTS');
  }
  validateOptions(options);
  if (options.baseline && !options.verifyOllamaDigest) throw new Error('INVALID_LOCAL_BENCHMARK_ARGUMENTS');
  return options;
}

/** Read the local Ollama catalog without retaining model details or response text. */
export async function localOllamaDigest(options: LocalInferenceBenchmarkOptions, fetcher: typeof fetch): Promise<string> {
  validateOptions(options);
  const response = await fetcher(`${new URL(options.baseUrl).origin}/api/tags`, { redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (!response.ok || !response.body) { void response.body?.cancel().catch(() => {}); throw new Error('LOCAL_BENCHMARK_DIGEST_UNAVAILABLE'); }
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 2_000_000) throw new Error('LOCAL_BENCHMARK_DIGEST_UNAVAILABLE');
      chunks.push(part.value);
    }
    const catalog: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    if (!catalog || typeof catalog !== 'object' || !('models' in catalog) || !Array.isArray(catalog.models)) throw new Error();
    const matches = catalog.models.filter((entry: unknown) => entry && typeof entry === 'object' &&
      ('name' in entry && entry.name === options.model || 'model' in entry && entry.model === options.model)) as Array<{ digest?: unknown }>;
    if (matches.length !== 1 || typeof matches[0]?.digest !== 'string' || !/^[a-f0-9]{64}$/u.test(matches[0].digest)) throw new Error();
    return matches[0].digest;
  } catch { throw new Error('LOCAL_BENCHMARK_DIGEST_UNAVAILABLE'); }
  finally { void reader.cancel().catch(() => {}); reader.releaseLock(); }
}

function validateOptions(options: LocalInferenceBenchmarkOptions): void {
  let url: URL;
  try { url = new URL(options.baseUrl); } catch { throw new Error('INVALID_LOCAL_BENCHMARK_URL'); }
  if (!/^http:\/\/(?:127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?\/v1\/?$/u.test(options.baseUrl) ||
      url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password ||
      url.search || url.hash || !/^\/v1\/?$/u.test(url.pathname)) throw new Error('INVALID_LOCAL_BENCHMARK_URL');
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u.test(options.model) ||
      !Number.isSafeInteger(options.iterations) || options.iterations < 1 || options.iterations > 20 ||
      !Number.isSafeInteger(options.warmup) || options.warmup < 0 || options.warmup > 3 ||
      !Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 1000 || options.timeoutMs > 120_000) {
    throw new Error('INVALID_LOCAL_BENCHMARK_ARGUMENTS');
  }
}

async function measureStream(options: LocalInferenceBenchmarkOptions, fetcher: typeof fetch, now: () => number) {
  const start = now();
  const response = await fetcher(`${options.baseUrl.replace(/\/$/u, '')}/chat/completions`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(options.timeoutMs),
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify({ model: options.model, messages: [{ role: 'user', content: prompt }], stream: true, max_tokens: 16, temperature: 0 })
  });
  if (!response.ok || !response.body || !response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
    await response.body?.cancel().catch(() => {});
    throw new Error('LOCAL_BENCHMARK_STREAM_UNAVAILABLE');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let pending = '', bytes = 0, firstTokenMs: number | undefined, done = false, outputTokens: number | undefined;
  try {
    while (!done) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > maxStreamBytes) throw new Error('LOCAL_BENCHMARK_STREAM_LIMIT');
      pending += decoder.decode(part.value, { stream: true });
      let boundary: RegExpExecArray | null;
      while ((boundary = /\r?\n\r?\n/u.exec(pending)) !== null) {
        const frame = pending.slice(0, boundary.index);
        pending = pending.slice(boundary.index + boundary[0].length);
        const data = frame.split(/\r?\n/u).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
        if (!data) continue;
        if (data.trim() === '[DONE]') { done = true; break; }
        let value: { choices?: Array<{ delta?: { content?: unknown } }>; usage?: { completion_tokens?: unknown } };
        try { value = JSON.parse(data) as typeof value; } catch { throw new Error('LOCAL_BENCHMARK_INVALID_STREAM'); }
        if (!value || typeof value !== 'object') throw new Error('LOCAL_BENCHMARK_INVALID_STREAM');
        const content = value.choices?.[0]?.delta?.content;
        if (firstTokenMs === undefined && typeof content === 'string' && content.length > 0) firstTokenMs = now() - start;
        const tokens = value.usage?.completion_tokens;
        if (typeof tokens === 'number' && Number.isSafeInteger(tokens) && tokens > 0 && tokens <= 1_000_000) outputTokens = tokens;
      }
    }
    if (!done || firstTokenMs === undefined) throw new Error('LOCAL_BENCHMARK_INCOMPLETE_STREAM');
    return { firstTokenMs, totalMs: now() - start, ...(outputTokens === undefined ? {} : { outputTokens }) };
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

/** Uses the real OpenAI-compatible local streaming endpoint. Results never include generated text. */
export async function runLocalInferenceBenchmark(options: LocalInferenceBenchmarkOptions, consent: boolean,
  fetcher: typeof fetch = fetch, now: () => number = () => performance.now()) {
  if (consent !== true) throw new Error('LOCAL_INFERENCE_CONSENT_REQUIRED');
  validateOptions(options);
  const modelDigest = options.verifyOllamaDigest ? await localOllamaDigest(options, fetcher) : undefined;
  const samples: Array<Awaited<ReturnType<typeof measureStream>>> = [];
  const cpuStart = process.cpuUsage();
  let firstRequest: Awaited<ReturnType<typeof measureStream>> | undefined;
  for (let i = 0; i < options.warmup + options.iterations; i++) {
    const sample = await measureStream(options, fetcher, now);
    firstRequest ??= sample;
    if (i >= options.warmup) samples.push(sample);
  }
  const cpu = process.cpuUsage(cpuStart);
  if (modelDigest && await localOllamaDigest(options, fetcher) !== modelDigest) throw new Error('LOCAL_BENCHMARK_MODEL_CHANGED');
  return {
    schemaVersion: 1, generatedAt: new Date().toISOString(), workload: { model: options.model, endpointOrigin: new URL(options.baseUrl).origin,
      modelDigest: modelDigest ?? null,
      iterations: options.iterations, warmup: options.warmup, maxOutputTokens: 16 },
    environment: { platform: process.platform, arch: process.arch, node: process.version,
      cpu: cpus()[0]?.model ?? 'unknown', logicalCpus: cpus().length, totalMemoryBytes: totalmem() },
    metrics: { timeToFirstContent: summarizeSamples(samples.map(sample => sample.firstTokenMs)),
      totalInference: summarizeSamples(samples.map(sample => sample.totalMs)) },
    firstObservedRequest: firstRequest,
    clientResources: { userCpuMicroseconds: cpu.user, systemCpuMicroseconds: cpu.system, rssBytesAtEnd: process.memoryUsage().rss },
    notes: ['Live local streaming requests. First-content time includes connection and provider processing.',
      'Warmups are excluded from distributions. The first observed request is not necessarily a cold model start.',
      'CPU and memory describe this benchmark client only. No provider resource use, GPU utilization, VRAM or model quality is measured. Compare on equivalent hardware and model versions.']
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const options = parseLocalInferenceBenchmark(process.argv.slice(2));
    const report = await runLocalInferenceBenchmark(options, true);
    let comparison: ReturnType<typeof compareLocalInferenceBenchmark> | undefined;
    if (options.baseline) {
      let baseline: unknown;
      try {
        if (statSync(options.baseline).size > 1024 * 1024) throw new Error();
        baseline = JSON.parse(readFileSync(options.baseline, 'utf8'));
      } catch { throw new Error('LOCAL_BENCHMARK_INCOMPATIBLE_BASELINE'); }
      comparison = compareLocalInferenceBenchmark(baseline, report.workload, report.environment, report.metrics);
    }
    process.stdout.write(JSON.stringify({ ...report, ...(comparison ? { comparison, comparisonNote: 'Positive deltas indicate slower timings. Verify model digest and server hardware separately.' } : {}) }, null, 2) + '\n');
  } catch (error) {
    // Provider and network errors can contain sensitive URLs or response text.
    const code = error instanceof Error && /^(?:INVALID_LOCAL_BENCHMARK_[A-Z_]+|LOCAL_(?:INFERENCE_CONSENT_REQUIRED|BENCHMARK_[A-Z_]+))$/u.test(error.message)
      ? error.message : 'LOCAL_BENCHMARK_FAILED';
    process.stderr.write(`${code}\n`);
    process.exitCode = 1;
  }
}
