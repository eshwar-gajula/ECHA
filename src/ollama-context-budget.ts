import { projectExecutionContext, type ContextMessage } from './context-projection.js';
import type { OllamaGenerationOptions } from './ollama-generation.js';

/** A conservative transport estimate for native Ollama. The server owns tokenization.
 * Reserve output capacity, tool/schema bytes and framing before projecting history.
 */
export function budgetOllamaContext(payload: Record<string, unknown>, options: OllamaGenerationOptions): Record<string, unknown> {
  if (!Array.isArray(payload.messages)) throw new Error('OLLAMA_INVALID_MESSAGE');
  const messages: ContextMessage[] = payload.messages.map(message => {
    if (!message || typeof message !== 'object' || typeof message.role !== 'string' || typeof message.content !== 'string') {
      throw new Error('OLLAMA_INVALID_MESSAGE');
    }
    return { role: message.role, content: message.content };
  });
  const reserved = Buffer.byteLength(JSON.stringify({ tools: payload.tools ?? [], format: payload.response_format ?? null }), 'utf8');
  // Estimate three UTF-8 bytes per input token and reserve 20% for
  // tokenizer-specific framing. The server owns tokenization, so arbitrary
  // model templates and multilingual inputs still need profiling.
  const inputTokens = Math.floor((options.contextTokens - options.maxOutputTokens) * 0.8);
  const byteBudget = Math.min(96_000, inputTokens * 3 - reserved - messages.length * 24);
  if (byteBudget < 512) throw new Error('OLLAMA_CONTEXT_BUDGET_EXCEEDED');
  let projected: ContextMessage[];
  try { projected = projectExecutionContext(messages, byteBudget); }
  catch { throw new Error('OLLAMA_CONTEXT_BUDGET_EXCEEDED'); }
  return { ...payload, messages: projected };
}
