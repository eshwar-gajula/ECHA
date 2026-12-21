import { randomUUID } from 'node:crypto';
import { freemem } from 'node:os';

/** Explicit opt-in for the native Ollama API. Values apply to each request. */
export type OllamaGenerationOptions = {
  contextTokens: number;
  keepAliveSeconds: number;
  maxOutputTokens: number;
  cpuFallback: boolean;
};

export function validateOllamaOptions(value: OllamaGenerationOptions): OllamaGenerationOptions {
  const bounded = (n: unknown, min: number, max: number) => Number.isSafeInteger(n) && Number(n) >= min && Number(n) <= max;
  if (!value || !bounded(value.contextTokens, 1024, 32768) || !bounded(value.keepAliveSeconds, 0, 600) ||
      !bounded(value.maxOutputTokens, 1, 4096) || typeof value.cpuFallback !== 'boolean') throw new Error('INVALID_OLLAMA_OPTIONS');
  return { ...value };
}

/** Only literal loopback HTTP origins may receive native requests. */
export function ollamaGenerationEndpoint(baseUrl: string): string {
  let url: URL;
  try { url = new URL(baseUrl); } catch { throw new Error('INVALID_OLLAMA_ENDPOINT'); }
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password ||
      url.search || url.hash || !['', '/v1'].includes(url.pathname.replace(/\/+$/u, ''))) throw new Error('INVALID_OLLAMA_ENDPOINT');
  return `${url.origin}/api/chat`;
}

export function ollamaOptionsFromEnvironment(env: NodeJS.ProcessEnv): OllamaGenerationOptions | undefined {
  if (env.ECHA_OLLAMA_NATIVE_OPTIONS === undefined || env.ECHA_OLLAMA_NATIVE_OPTIONS === '0') return undefined;
  if (env.ECHA_OLLAMA_NATIVE_OPTIONS !== '1') throw new Error('INVALID_OLLAMA_OPTIONS');
  const integer = (raw: string | undefined, fallback: number) => {
    if (raw === undefined) return fallback;
    if (!/^\d{1,6}$/u.test(raw)) throw new Error('INVALID_OLLAMA_OPTIONS');
    return Number(raw);
  };
  const fallback = env.ECHA_OLLAMA_CPU_FALLBACK ?? '0';
  if (!['0', '1'].includes(fallback)) throw new Error('INVALID_OLLAMA_OPTIONS');
  return validateOllamaOptions({ contextTokens: integer(env.ECHA_OLLAMA_CONTEXT_TOKENS, 4096),
    keepAliveSeconds: integer(env.ECHA_OLLAMA_KEEP_ALIVE_SECONDS, 60),
    maxOutputTokens: integer(env.ECHA_OLLAMA_MAX_OUTPUT_TOKENS, 1024), cpuFallback: fallback === '1' });
}

export function nativeOllamaPayload(payload: Record<string, unknown>, options: OllamaGenerationOptions, cpu = false): Record<string, unknown> {
  if (payload.reasoning_effort !== undefined) throw new Error('OLLAMA_REASONING_EFFORT_UNSUPPORTED');
  const temperature = payload.temperature;
  if (temperature !== undefined && (typeof temperature !== 'number' || !Number.isFinite(temperature) || temperature < 0 || temperature > 2)) {
    throw new Error('INVALID_OLLAMA_TEMPERATURE');
  }
  const format = payload.response_format as { json_schema?: { schema?: unknown } } | undefined;
  const messages = Array.isArray(payload.messages) ? nativeMessages(payload.messages) : payload.messages;
  return { model: payload.model, messages, stream: payload.stream === true,
    ...(payload.tools === undefined ? {} : { tools: payload.tools }),
    ...(format?.json_schema?.schema === undefined ? {} : { format: format.json_schema.schema }),
    keep_alive: options.keepAliveSeconds,
    options: { num_ctx: options.contextTokens, num_predict: options.maxOutputTokens,
      ...(temperature === undefined ? {} : { temperature }), ...(cpu ? { num_gpu: 0 } : {}) } };
}

// The harness records assistant tool calls as JSON text and tool results as data messages.
// Translate that transcript into the native API's tool-call representation when possible.
function nativeMessages(messages: unknown[]): unknown[] {
  let pendingNames: string[] = [];
  return messages.map(message => {
    if (!record(message) || typeof message.role !== 'string' || typeof message.content !== 'string') throw new Error('OLLAMA_INVALID_MESSAGE');
    if (message.role === 'assistant') {
      pendingNames = [];
      try {
        const parsed: unknown = JSON.parse(message.content);
        if (record(parsed) && Array.isArray(parsed.tool_calls) && parsed.tool_calls.length <= 16) {
          const names: string[] = [];
          const calls = parsed.tool_calls.map(call => {
            if (!record(call) || !record(call.function) || typeof call.function.name !== 'string' || typeof call.function.arguments !== 'string') throw new Error('OLLAMA_INVALID_MESSAGE');
            const args: unknown = JSON.parse(call.function.arguments);
            if (!record(args)) throw new Error('OLLAMA_INVALID_MESSAGE');
            names.push(call.function.name);
            return { function: { name: call.function.name, arguments: args } };
          });
          pendingNames = names;
          return { role: 'assistant', content: typeof parsed.content === 'string' ? parsed.content : '', tool_calls: calls };
        }
      } catch { /* Ordinary assistant text may resemble JSON. Preserve it verbatim. */ }
    }
    if (message.role === 'tool') {
      const name = pendingNames.shift();
      return { role: 'tool', content: message.content, ...(name ? { tool_name: name } : {}) };
    }
    return { role: message.role, content: message.content };
  });
}

/** Conservative, opt-in recovery only for a clear GPU allocation failure before output. */
export function canRetryOllamaOnCpu(body: unknown, options: OllamaGenerationOptions, modelBytes: number, availableBytes = freemem()): boolean {
  if (!options.cpuFallback || options.contextTokens > 8192 || !Number.isSafeInteger(modelBytes) || modelBytes <= 0 ||
      availableBytes < Math.max(8 * 1024 ** 3, 2 * modelBytes + 4 * 1024 ** 3) ||
      !body || typeof body !== 'object' || !('error' in body) || typeof body.error !== 'string') return false;
  return /(?:cuda|gpu|vram)[^\n]{0,100}(?:out of memory|failed to allocate|allocation failed)|(?:out of memory|failed to allocate)[^\n]{0,100}(?:cuda|gpu|vram)/iu.test(body.error.slice(0, 2048));
}

/** Require an exact installed-model size from the local catalog before attempting CPU recovery. */
export function ollamaInstalledModelBytes(catalog: unknown, model: unknown): number | undefined {
  if (!record(catalog) || !Array.isArray(catalog.models) || catalog.models.length > 10_000 || typeof model !== 'string') return undefined;
  const matches = catalog.models.filter(item => record(item) && (item.name === model || item.model === model));
  if (matches.length !== 1) return undefined;
  const size = matches[0].size;
  return typeof size === 'number' && Number.isSafeInteger(size) && size > 0 ? size : undefined;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Convert the native non-streaming response to the registry's chat-completion shape. */
export function normalizeOllamaCompletion(value: unknown): unknown {
  if (!record(value) || !record(value.message) || (value.message.content !== undefined && typeof value.message.content !== 'string') || value.done !== true ||
      (value.done_reason !== undefined && value.done_reason !== 'stop')) {
    throw new Error('OLLAMA_INVALID_COMPLETION');
  }
  const message = value.message;
  let calls: unknown[] | undefined;
  if (message.tool_calls !== undefined) {
    if (!Array.isArray(message.tool_calls) || message.tool_calls.length > 16) throw new Error('OLLAMA_INVALID_COMPLETION');
    calls = message.tool_calls.map(call => {
      if (!record(call) || !record(call.function) || typeof call.function.name !== 'string' || !record(call.function.arguments)) {
        throw new Error('OLLAMA_INVALID_COMPLETION');
      }
      return { id: `call_${randomUUID()}`, type: 'function', function: { name: call.function.name, arguments: JSON.stringify(call.function.arguments) } };
    });
  }
  return { choices: [{ index: 0, message: { role: 'assistant', content: message.content ?? '',
    ...(calls?.length ? { tool_calls: calls } : {}) }, finish_reason: calls?.length ? 'tool_calls' : 'stop' }],
    usage: { prompt_tokens: value.prompt_eval_count, completion_tokens: value.eval_count } };
}

/** Convert native NDJSON to the SSE framing used by the chat client. No tool calls are requested on this path. */
export function ollamaNdjsonToSse(response: Response): Response {
  if (!response.body) throw new Error('OLLAMA_INVALID_STREAM');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const encoder = new TextEncoder();
  let pending = '', bytes = 0, done = false;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (!done) {
          const newline = pending.indexOf('\n');
          if (newline >= 0) {
            const line = pending.slice(0, newline).trim();
            pending = pending.slice(newline + 1);
            if (!line) continue;
            let frame: unknown;
            try { frame = JSON.parse(line); } catch { throw new Error('OLLAMA_INVALID_STREAM'); }
            if (!record(frame) || !record(frame.message) || typeof frame.message.content !== 'string' || frame.error || frame.message.tool_calls) {
              throw new Error('OLLAMA_INVALID_STREAM');
            }
            if (frame.done === true && frame.done_reason !== undefined && frame.done_reason !== 'stop') {
              throw new Error('OLLAMA_STREAM_INCOMPLETE');
            }
            const data = { choices: [{ index: 0, delta: { content: frame.message.content }, finish_reason: frame.done === true ? 'stop' : null }] };
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
            if (frame.done === true) {
              done = true;
              controller.enqueue(encoder.encode('data: [DONE]\n\n'));
              controller.close();
              void reader.cancel().catch(() => {});
            }
            return;
          }
          const part = await reader.read();
          if (part.done) {
            pending += decoder.decode();
            if (pending.trim()) { pending += '\n'; continue; }
            throw new Error('OLLAMA_STREAM_INCOMPLETE');
          }
          bytes += part.value.byteLength;
          if (bytes > 16_000_000) throw new Error('PROVIDER_STREAM_TOO_LARGE');
          pending += decoder.decode(part.value, { stream: true });
          if (pending.length > 1_000_000 && !pending.includes('\n')) throw new Error('OLLAMA_INVALID_STREAM');
        }
      } catch (error) { done = true; void reader.cancel().catch(() => {}); controller.error(error); }
    },
    async cancel(reason) { done = true; await reader.cancel(reason); }
  });
  return new Response(stream, { status: response.status, headers: { 'content-type': 'text/event-stream' } });
}
