import { createHash } from 'node:crypto';
import { cpus, totalmem } from 'node:os';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { InferenceAdmission, type InferencePriority } from '../src/inference-admission.js';
import { summarizeSamples } from './benchmark-metrics.js';
import { monitorNvidia, type NvidiaSample } from './nvidia-telemetry.js';

export type LocalProfileOptions = { origin: string; model: string; rounds: number; concurrency: number; timeoutMs: number };
const MAX_RESPONSE_BYTES = 256_000;
const PROMPT = 'Reply with exactly the word READY.';
const error = (code: string) => new Error(code);

function validate(options: LocalProfileOptions): void {
  if (!/^http:\/\/(?:127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?\/?$/u.test(options.origin)) throw error('INVALID_LOCAL_PROFILE_ORIGIN');
  let url: URL;
  try { url = new URL(options.origin); } catch { throw error('INVALID_LOCAL_PROFILE_ORIGIN'); }
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password || url.search || url.hash) throw error('INVALID_LOCAL_PROFILE_ORIGIN');
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u.test(options.model) ||
      !Number.isSafeInteger(options.rounds) || options.rounds < 1 || options.rounds > 3 ||
      !Number.isSafeInteger(options.concurrency) || options.concurrency < 1 || options.concurrency > 2 ||
      !Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 1000 || options.timeoutMs > 120_000) throw error('INVALID_LOCAL_PROFILE_OPTIONS');
}

export function parseLocalProfile(args: string[]): LocalProfileOptions {
  if (!args.includes('--run-local-inference')) throw error('LOCAL_PROFILE_CONSENT_REQUIRED');
  const options: LocalProfileOptions = { origin: 'http://127.0.0.1:11434', model: '', rounds: 1, concurrency: 1, timeoutMs: 60_000 };
  const seen = new Set<string>();
  for (let i = 0; i < args.length;) {
    const key = args[i++]!;
    if (seen.has(key)) throw error('INVALID_LOCAL_PROFILE_OPTIONS');
    seen.add(key);
    if (key === '--run-local-inference') continue;
    const value = args[i++];
    if (!value) throw error('INVALID_LOCAL_PROFILE_OPTIONS');
    if (key === '--origin') options.origin = value;
    else if (key === '--model') options.model = value;
    else if (/^\d{1,6}$/u.test(value) && ['--rounds', '--concurrency', '--timeout-ms'].includes(key)) {
      const n = Number(value);
      if (key === '--rounds') options.rounds = n;
      else if (key === '--concurrency') options.concurrency = n;
      else options.timeoutMs = n;
    } else throw error('INVALID_LOCAL_PROFILE_OPTIONS');
  }
  validate(options);
  return options;
}

async function readMetadata(response: Response, signal: AbortSignal): Promise<Record<string, number>> {
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw error('LOCAL_PROFILE_PROVIDER_FAILED');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const abort = () => { void reader.cancel(signal.reason).catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    while (true) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) throw error('LOCAL_PROFILE_RESPONSE_LIMIT');
      chunks.push(value);
    }
    let data: unknown;
    try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw error('LOCAL_PROFILE_INVALID_RESPONSE'); }
    if (!data || typeof data !== 'object' || !('done' in data) || data.done !== true || !('message' in data) ||
        !data.message || typeof data.message !== 'object' || !('content' in data.message) || typeof data.message.content !== 'string' || !data.message.content) {
      throw error('LOCAL_PROFILE_INVALID_RESPONSE');
    }
    const metrics: Record<string, number> = {};
    for (const key of ['total_duration', 'load_duration', 'prompt_eval_count', 'prompt_eval_duration', 'eval_count', 'eval_duration']) {
      const value = (data as Record<string, unknown>)[key];
      if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) metrics[key] = value;
    }
    return metrics;
  } finally { signal.removeEventListener('abort', abort); void reader.cancel().catch(() => {}); reader.releaseLock(); }
}

/** Host metrics describe this client; native duration fields are supplied by the Ollama server. */
export async function profileLocalInference(options: LocalProfileOptions, consent: boolean, fetcher: typeof fetch = fetch,
  sampleGpu?: () => Promise<NvidiaSample>) {
  if (consent !== true) throw error('LOCAL_PROFILE_CONSENT_REQUIRED');
  validate(options);
  const admission = new InferenceAdmission({ localConcurrency: options.concurrency, minimumFreeBytes: 0, waitTimeoutMs: options.timeoutMs });
  const delay = monitorEventLoopDelay({ resolution: 10 });
  const cpuStart = process.cpuUsage();
  const start = performance.now();
  let peakRssBytes = process.memoryUsage().rss;
  const sampleRss = setInterval(() => { peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss); }, 20);
  const gpuMonitor = monitorNvidia(sampleGpu ?? (fetcher === fetch ? undefined : async () => ({ state: 'unavailable' })));
  delay.enable();
  try {
    const samples: Array<{ priority: InferencePriority; queueMs: number; requestMs: number; server: Record<string, number> }> = [];
    for (let round = 0; round < options.rounds; round++) {
      // Enqueue a bounded mixed workload. Promise.allSettled ensures no outstanding requests survive a failure.
      const priorities: InferencePriority[] = ['background', 'interactive', 'background', 'interactive'];
      const results = await Promise.allSettled(priorities.map(priority => admission.withPriority(priority, async () => {
        const queued = performance.now();
        const lease = await admission.acquire({ privacy: 'local-only', kind: 'local' });
        const admitted = performance.now();
        try {
          const signal = AbortSignal.timeout(options.timeoutMs);
          const response = await fetcher(`${options.origin.replace(/\/$/u, '')}/api/chat`, {
            method: 'POST', redirect: 'error', signal, headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: options.model, stream: false, messages: [{ role: 'user', content: PROMPT }],
              keep_alive: 60, options: { num_ctx: 2048, num_predict: 16, temperature: 0 } })
          });
          const server = await readMetadata(response, signal);
          return { priority, queueMs: admitted - queued, requestMs: performance.now() - admitted, server };
        } finally { lease.release(); }
      })));
      const failure = results.find(result => result.status === 'rejected');
      if (failure?.status === 'rejected') throw failure.reason;
      for (const result of results) if (result.status === 'fulfilled') samples.push(result.value);
    }
    const cpu = process.cpuUsage(cpuStart);
    peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss);
    return {
      schemaVersion: 1, generatedAt: new Date().toISOString(), transport: fetcher === fetch ? 'live-loopback' : 'injected',
      workload: { modelSha256: createHash('sha256').update(options.model).digest('hex'), rounds: options.rounds,
        requestsPerRound: 4, concurrency: options.concurrency, contextTokens: 2048, outputTokenLimit: 16 },
      host: { platform: process.platform, architecture: process.arch, node: process.version,
        logicalCpus: cpus().length, totalMemoryBytes: totalmem() },
      client: { elapsedMs: performance.now() - start, userCpuMicroseconds: cpu.user, systemCpuMicroseconds: cpu.system,
        peakSampledRssBytes: peakRssBytes, eventLoopDelayP95Ms: delay.percentile(95) / 1e6, eventLoopDelayMaxMs: delay.max / 1e6 },
      metrics: Object.fromEntries((['interactive', 'background'] as const).map(priority => {
        const subset = samples.filter(sample => sample.priority === priority);
        return [priority, { queue: summarizeSamples(subset.map(sample => sample.queueMs)),
          request: summarizeSamples(subset.map(sample => sample.requestMs)) }];
      })), samples, nvidia: await gpuMonitor.stop(),
      notes: ['CPU, sampled RSS and event-loop delay describe the profiler client only.',
        'Server duration fields are Ollama-reported nanoseconds and counts. Model loading may be included.',
        'NVIDIA readings are sampled device-wide and may include other applications. Missing fields are null.',
        'Clock reason masks are raw driver observations. A sampled temperature or mask does not establish sustained thermal safety.',
        'The admission memory gate is disabled for this synthetic workload. No prompt or generated text is recorded.']
    };
  } finally { await gpuMonitor.stop(); clearInterval(sampleRss); delay.disable(); admission.dispose(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { process.stdout.write(JSON.stringify(await profileLocalInference(parseLocalProfile(process.argv.slice(2)), true), null, 2) + '\n'); }
  catch (cause) {
    const code = cause instanceof Error && /^(?:INVALID_LOCAL_PROFILE_[A-Z_]+|LOCAL_PROFILE_[A-Z_]+)$/u.test(cause.message) ? cause.message : 'LOCAL_PROFILE_FAILED';
    process.stderr.write(`${code}\n`); process.exitCode = 1;
  }
}
