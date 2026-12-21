import OpenAI, { APIConnectionError, APIError } from 'openai';
import type { ProviderConfig, ReasoningEffort, StructuredOutputFormat, Tool } from './models.js';

type ChatMessage = { role: string; content: string };
type ProviderResponse = {
  id?: unknown;
  model?: unknown;
  status?: unknown;
  error?: unknown;
  incomplete_details?: unknown;
  output_text?: unknown;
  output?: unknown;
  usage?: unknown;
};

export type ResponsesTokenUsage = { inputTokens?: number; outputTokens?: number };
type OutputItem = {
  type?: unknown;
  id?: unknown;
  call_id?: unknown;
  name?: unknown;
  arguments?: unknown;
  content?: unknown;
};
type OutputContent = { type?: unknown; text?: unknown; refusal?: unknown };
type StreamEvent = { type?: unknown; delta?: unknown; response?: unknown };
type ResponseRequest = Parameters<OpenAI['responses']['create']>[0];
type ResponsesInputItem =
  | { role: 'system' | 'developer' | 'user' | 'assistant'; content: string }
  | { type: 'function_call'; call_id: string; name: string; arguments: string }
  | { type: 'function_call_output'; call_id: string; output: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function tokenUsage(value: unknown): ResponsesTokenUsage {
  if (!isRecord(value)) return {};
  const valid = (count: unknown): number | undefined => typeof count === 'number' && Number.isSafeInteger(count) &&
    count >= 0 && count <= 1_000_000_000 ? count : undefined;
  const inputTokens = valid(value.input_tokens);
  const outputTokens = valid(value.output_tokens);
  return { ...(inputTokens === undefined ? {} : { inputTokens }), ...(outputTokens === undefined ? {} : { outputTokens }) };
}

function responseContent(response: ProviderResponse): string {
  if (typeof response.output_text === 'string') return response.output_text;
  if (!Array.isArray(response.output)) return '';
  const texts: string[] = [];
  for (const rawItem of response.output) {
    if (!isRecord(rawItem) || !Array.isArray(rawItem.content)) continue;
    for (const rawContent of rawItem.content) {
      if (!isRecord(rawContent)) continue;
      const content = rawContent as OutputContent;
      if (content.type === 'output_text' && typeof content.text === 'string') texts.push(content.text);
      if (content.type === 'refusal' && typeof content.refusal === 'string') texts.push(content.refusal);
    }
  }
  return texts.join('');
}

function responseToolCalls(response: ProviderResponse): Array<Record<string, unknown>> {
  if (!Array.isArray(response.output)) return [];
  return response.output.flatMap(rawItem => {
    if (!isRecord(rawItem)) return [];
    const item = rawItem as OutputItem;
    if (item.type !== 'function_call' || typeof item.name !== 'string' || typeof item.arguments !== 'string') return [];
    const id = typeof item.call_id === 'string' ? item.call_id : item.id;
    if (typeof id !== 'string') return [];
    return [{ id, type: 'function', function: { name: item.name, arguments: item.arguments } }];
  });
}

function toChatCompletion(raw: unknown): Record<string, unknown> {
  if (!isRecord(raw)) throw new Error('PROVIDER_INVALID_RESPONSE');
  const response = raw as ProviderResponse;
  if (response.status === 'incomplete' || (response.incomplete_details !== undefined && response.incomplete_details !== null)) {
    throw new Error('PROVIDER_RESPONSE_INCOMPLETE');
  }
  if (response.status === 'failed' || (response.error !== undefined && response.error !== null)) {
    throw new Error('PROVIDER_RESPONSE_FAILED');
  }
  if (response.status !== undefined && response.status !== 'completed') {
    throw new Error('PROVIDER_RESPONSE_NOT_COMPLETED');
  }
  const toolCalls = responseToolCalls(response);
  const usage = tokenUsage(response.usage);
  return {
    id: typeof response.id === 'string' ? response.id : 'responses',
    object: 'chat.completion',
    model: typeof response.model === 'string' ? response.model : '',
    ...(Object.keys(usage).length ? { usage: {
      ...(usage.inputTokens === undefined ? {} : { input_tokens: usage.inputTokens }),
      ...(usage.outputTokens === undefined ? {} : { output_tokens: usage.outputTokens })
    } } : {}),
    choices: [{
      index: 0,
      message: { role: 'assistant', content: responseContent(response), ...(toolCalls.length ? { tool_calls: toolCalls } : {}) },
      finish_reason: toolCalls.length ? 'tool_calls' : 'stop'
    }]
  };
}

function responseInput(messages: ChatMessage[], expandHarnessToolHistory = false): ResponsesInputItem[] {
  const result: ResponsesInputItem[] = [];
  const pendingCallIds: string[] = [];
  for (const { role, content } of messages) {
    if (role === 'tool') {
      if (!expandHarnessToolHistory) throw new Error('INVALID_MESSAGE_ROLE');
      const callId = pendingCallIds.shift();
      if (!callId) throw new Error('INVALID_TOOL_HISTORY');
      result.push({ type: 'function_call_output', call_id: callId, output: content });
      continue;
    }
    if (!['system', 'developer', 'user', 'assistant'].includes(role)) throw new Error('INVALID_MESSAGE_ROLE');
    if (expandHarnessToolHistory && role === 'assistant') {
      let parsed: unknown;
      try { parsed = JSON.parse(content); } catch { parsed = undefined; }
      if (isRecord(parsed) && parsed.role === 'assistant' && Array.isArray(parsed.tool_calls)) {
        if (typeof parsed.content === 'string' && parsed.content.length) result.push({ role: 'assistant', content: parsed.content });
        for (const rawCall of parsed.tool_calls) {
          if (!isRecord(rawCall) || rawCall.type !== 'function' || typeof rawCall.id !== 'string' ||
              !isRecord(rawCall.function) || typeof rawCall.function.name !== 'string' || typeof rawCall.function.arguments !== 'string') {
            throw new Error('INVALID_TOOL_HISTORY');
          }
          pendingCallIds.push(rawCall.id);
          result.push({ type: 'function_call', call_id: rawCall.id, name: rawCall.function.name, arguments: rawCall.function.arguments });
        }
        continue;
      }
      if (isRecord(parsed) && parsed.role === 'assistant' && typeof parsed.content === 'string') {
        result.push({ role: 'assistant', content: parsed.content });
        continue;
      }
    }
    result.push({ role: role as 'system' | 'developer' | 'user' | 'assistant', content });
  }
  if (pendingCallIds.length) throw new Error('INVALID_TOOL_HISTORY');
  return result;
}

function responseTools(tools: Tool[]): Array<{ type: 'function'; name: string; parameters: Record<string, unknown>; strict: null; description?: string }> {
  return tools.map(tool => ({
    type: 'function',
    name: tool.function.name,
    ...(tool.function.description ? { description: tool.function.description } : {}),
    parameters: tool.function.parameters,
    strict: null
  }));
}

export class OpenAIResponsesAdapter {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  private client(config: ProviderConfig, timeoutMs: number): OpenAI {
    if (!config.apiKey) throw new Error('PROVIDER_AUTH_REQUIRED');
    return new OpenAI({
      apiKey: config.apiKey,
      baseURL: config.baseUrl,
      fetch: this.fetcher,
      maxRetries: 0,
      timeout: timeoutMs
    });
  }

  private async request<T>(config: ProviderConfig, timeoutMs: number, signal: AbortSignal,
    run: (client: OpenAI) => Promise<T>, beforeAttempt?: () => boolean): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt++) {
      signal.throwIfAborted();
      if (beforeAttempt && !beforeAttempt()) throw new Error('TASK_PLAN_MODEL_CALL_BUDGET');
      try { return await run(this.client(config, timeoutMs)); }
      catch (error) {
        signal.throwIfAborted();
        const status = error instanceof APIError ? error.status : undefined;
        const retryable = error instanceof APIConnectionError || status === 408 || status === 409 || status === 429 || (status !== undefined && status >= 500);
        if (attempt > 0 || !retryable) throw error;
        let delayMs = 100;
        if (error instanceof APIError) {
          const retryAfter = error.headers?.get('retry-after');
          if (retryAfter) {
            const seconds = Number(retryAfter);
            const parsed = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
            if (parsed >= 0 && parsed <= 1000) delayMs = parsed;
          }
        }
        if (delayMs > 0) await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, delayMs);
          const abort = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); reject(signal.reason); };
          signal.addEventListener('abort', abort, { once: true });
        });
      }
    }
    throw new Error('PROVIDER_FAILED');
  }

  async chat(config: ProviderConfig, model: string, messages: ChatMessage[], signal: AbortSignal,
    timeoutMs: number, responseFormat?: StructuredOutputFormat, reasoningEffort?: ReasoningEffort): Promise<Record<string, unknown>> {
    const request = {
      model,
      input: responseInput(messages),
      store: false,
      stream: false,
      ...(reasoningEffort ? { reasoning: { effort: reasoningEffort } } : {}),
      ...(responseFormat ? { text: { format: {
        type: 'json_schema', name: responseFormat.name, strict: true, schema: responseFormat.schema
      } } } : {})
    } as ResponseRequest;
    const response = await this.request(config, timeoutMs, signal, client => client.responses.create(request, { signal }));
    return toChatCompletion(response);
  }

  async chatWithTools(config: ProviderConfig, model: string, messages: ChatMessage[], tools: Tool[], signal: AbortSignal,
    timeoutMs: number, beforeProviderAttempt?: () => boolean): Promise<Record<string, unknown>> {
    const request = {
      model,
      input: responseInput(messages, true),
      store: false,
      stream: false,
      tools: responseTools(tools),
      tool_choice: 'auto'
    } as ResponseRequest;
    const response = await this.request(config, timeoutMs, signal, client => client.responses.create(request, { signal }), beforeProviderAttempt);
    return toChatCompletion(response);
  }

  async streamChat(config: ProviderConfig, model: string, messages: ChatMessage[], signal: AbortSignal,
    timeoutMs: number, reasoningEffort?: ReasoningEffort, onUsage?: (usage: ResponsesTokenUsage) => void): Promise<Response> {
    const request = {
      model,
      input: responseInput(messages),
      store: false,
      stream: true,
      ...(reasoningEffort ? { reasoning: { effort: reasoningEffort } } : {})
    } as ResponseRequest;
    const stream = await this.request(config, timeoutMs, signal,
      client => client.responses.create(request, { signal }) as unknown as Promise<AsyncIterable<unknown>>);
    const iterator = stream[Symbol.asyncIterator]();
    const encoder = new TextEncoder();
    const maxBytes = 16_000_000;
    let bytes = 0;
    let closed = false;
    type Frame = { data: Uint8Array; completed: boolean };
    const readFrame = async (): Promise<Frame> => {
      while (true) {
        signal.throwIfAborted();
        const next = await iterator.next();
        if (next.done) throw new Error('PROVIDER_STREAM_INCOMPLETE');
        if (!isRecord(next.value)) continue;
        const event = next.value as StreamEvent;
        let payload: string | undefined;
        let completed = false;
        if ((event.type === 'response.output_text.delta' || event.type === 'response.refusal.delta') && typeof event.delta === 'string') {
          payload = `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: event.delta }, finish_reason: null }] })}\n\n`;
        } else if (event.type === 'response.completed') {
          // A contradictory completion envelope cannot authorize a successful
          // stream or publish usage for a failed/incomplete response.
          if (!isRecord(event.response) || (event.response.status !== undefined && event.response.status !== 'completed') ||
              event.response.error != null || event.response.incomplete_details != null) {
            throw new Error('PROVIDER_STREAM_FAILED');
          }
          if (onUsage && isRecord(event.response)) {
            const usage = tokenUsage(event.response.usage);
            if (Object.keys(usage).length) {
              try { onUsage(usage); } catch { /* Diagnostics must not interrupt the response. */ }
            }
          }
          payload = 'data: [DONE]\n\n';
          completed = true;
        } else if (event.type === 'error' || event.type === 'response.failed' || event.type === 'response.incomplete') {
          throw new Error('PROVIDER_STREAM_FAILED');
        }
        if (payload === undefined) continue;
        const data = encoder.encode(payload);
        bytes += data.byteLength;
        if (bytes > maxBytes) throw new Error('PROVIDER_STREAM_TOO_LARGE');
        return { data, completed };
      }
    };
    let first: Frame;
    try { first = await readFrame(); }
    catch (error) {
      void iterator.return?.().catch(() => {});
      signal.throwIfAborted();
      throw error instanceof Error ? error : new Error('PROVIDER_STREAM_FAILED');
    }
    let firstPending = true;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (closed) return;
        try {
          const frame = firstPending ? (firstPending = false, first) : await readFrame();
          controller.enqueue(frame.data);
          if (frame.completed) {
            closed = true;
            controller.close();
          }
        } catch {
          if (closed) return;
          closed = true;
          void iterator.return?.().catch(() => {});
          controller.error(new Error('PROVIDER_STREAM_FAILED'));
        }
      },
      cancel() {
        closed = true;
        void iterator.return?.().catch(() => {});
      }
    });
    return new Response(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
  }
}
