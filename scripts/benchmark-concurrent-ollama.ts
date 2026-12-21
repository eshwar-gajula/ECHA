import { performance } from 'node:perf_hooks';
import { summarizeSamples } from './benchmark-metrics.js';

export type OllamaWorkload = { origin: string; model: string; timeoutMs: number };
const invalid = () => new Error('INVALID_CONCURRENT_OLLAMA_OPTIONS');

/** Extract opt-in flags before parsing the unchanged default workload options. */
export function parseConcurrentOllama(args: string[]): { args: string[]; ollama?: OllamaWorkload } {
  const rest: string[] = [], seen = new Set<string>();
  const options: OllamaWorkload = { origin: 'http://127.0.0.1:11434', model: '', timeoutMs: 60_000 };
  const flags = ['--run-local-inference', '--ollama-model', '--ollama-origin', '--inference-timeout-ms'];
  for (let i = 0; i < args.length;) {
    const key = args[i++]!;
    if (!flags.includes(key)) { rest.push(key); continue; }
    if (seen.has(key)) throw invalid();
    seen.add(key);
    if (key === '--run-local-inference') continue;
    const value = args[i++];
    if (!value || value.startsWith('--')) throw invalid();
    if (key === '--ollama-model') options.model = value;
    else if (key === '--ollama-origin') options.origin = value;
    else if (/^\d{1,6}$/u.test(value)) options.timeoutMs = Number(value);
    else throw invalid();
  }
  if (!seen.size) return { args: rest };
  if (!seen.has('--run-local-inference')) throw new Error('CONCURRENT_OLLAMA_CONSENT_REQUIRED');
  validateOllama(options);
  return { args: rest, ollama: options };
}

export function validateOllama(options: OllamaWorkload) {
  if (!/^http:\/\/(?:127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?\/?$/u.test(options.origin)) throw invalid();
  let url: URL;
  try { url = new URL(options.origin); } catch { throw invalid(); }
  if (!['127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password || url.search || url.hash ||
      !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,110}(?::[A-Za-z0-9][A-Za-z0-9._-]{0,15})?$/u.test(options.model) ||
      /cloud/iu.test(options.model) || !Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 1000 || options.timeoutMs > 120_000) throw invalid();
}

async function boundedJson(response: Response): Promise<unknown> {
  if (!response.ok || !response.body) { await response.body?.cancel().catch(() => {}); throw new Error('CONCURRENT_OLLAMA_UNAVAILABLE'); }
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength; if (size > 2_000_000) throw new Error('CONCURRENT_OLLAMA_RESPONSE_LIMIT');
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))) as unknown;
  } finally { void reader.cancel().catch(() => {}); reader.releaseLock(); }
}

/** Require a local installed model and reject Ollama remote-model metadata. */
export async function verifyLocalOllama(options: OllamaWorkload, fetcher: typeof fetch = fetch): Promise<string> {
  validateOllama(options);
  const origin = new URL(options.origin).origin;
  const tags = await boundedJson(await fetcher(`${origin}/api/tags`, { redirect: 'error', signal: AbortSignal.timeout(5000) }));
  const models = (tags as { models?: unknown[] } | null)?.models;
  if (!Array.isArray(models)) throw new Error('CONCURRENT_OLLAMA_INVALID_CATALOG');
  const matches = models.filter((m): m is Record<string, unknown> => !!m && typeof m === 'object' &&
    ((m as Record<string, unknown>).name === options.model || (m as Record<string, unknown>).model === options.model));
  const model = matches[0];
  if (matches.length !== 1 || !model || model.remote_model || model.remote_host || typeof model.digest !== 'string' || !/^[a-f0-9]{64}$/u.test(model.digest)) throw new Error('CONCURRENT_OLLAMA_NOT_LOCAL');
  const show = await boundedJson(await fetcher(`${origin}/api/show`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: options.model }) }));
  if (!show || typeof show !== 'object' || (show as Record<string, unknown>).remote_model || (show as Record<string, unknown>).remote_host) throw new Error('CONCURRENT_OLLAMA_NOT_LOCAL');
  return model.digest;
}

/** Stream a bounded real request. Cancellation after first content measures client-side cleanup. */
export async function requestLocalOllama(options: OllamaWorkload, signal: AbortSignal, onContent?: () => void,
  cancelAfterContent = false, fetcher: typeof fetch = fetch) {
  validateOllama(options);
  const controller = new AbortController();
  const combined = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(options.timeoutMs)]);
  const start = performance.now();
  const response = await fetcher(`${new URL(options.origin).origin}/api/chat`, { method: 'POST', redirect: 'error', signal: combined,
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: options.model, stream: true,
      messages: [{ role: 'user', content: 'Reply with exactly the word READY.' }], options: { num_predict: 16, temperature: 0 } }) });
  if (!response.ok || !response.body) { await response.body?.cancel().catch(() => {}); throw new Error('CONCURRENT_OLLAMA_UNAVAILABLE'); }
  const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '', bytes = 0, firstMs: number | undefined, completed = false, cancellationMs: number | undefined;
  try {
    while (!completed) {
      const { done, value } = await reader.read(); if (done) break;
      bytes += value.byteLength; if (bytes > 256_000) throw new Error('CONCURRENT_OLLAMA_RESPONSE_LIMIT');
      buffer += decoder.decode(value, { stream: true });
      let lineEnd: number;
      while ((lineEnd = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, lineEnd).trim(); buffer = buffer.slice(lineEnd + 1);
        if (!line) continue;
        let part: { message?: { content?: unknown }; done?: unknown; error?: unknown };
        try { part = JSON.parse(line) as typeof part; } catch { throw new Error('CONCURRENT_OLLAMA_INVALID_STREAM'); }
        if (!part || typeof part !== 'object' || part.error) throw new Error('CONCURRENT_OLLAMA_INVALID_STREAM');
        if (firstMs === undefined && typeof part.message?.content === 'string' && part.message.content.length) {
          firstMs = performance.now() - start; onContent?.();
          if (cancelAfterContent) {
            const cancelStart = performance.now(); controller.abort();
            await reader.cancel().catch(() => {});
            cancellationMs = performance.now() - cancelStart;
            return { firstMs, totalMs: performance.now() - start, cancellationMs };
          }
        }
        if (part.done === true) { completed = true; break; }
      }
    }
    if (!completed || firstMs === undefined) throw new Error('CONCURRENT_OLLAMA_INCOMPLETE_STREAM');
    return { firstMs, totalMs: performance.now() - start };
  } finally { void reader.cancel().catch(() => {}); reader.releaseLock(); }
}

export function summarizeOllama(samples: Array<{ firstMs: number; totalMs: number }>) {
  return { requests: samples.length, timeToFirstContent: summarizeSamples(samples.map(s => s.firstMs)),
    totalInference: summarizeSamples(samples.map(s => s.totalMs)) };
}
