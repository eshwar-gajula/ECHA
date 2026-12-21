/** Translate the Harness's stored JSON messages into Ollama's OpenAI-compatible
 * tool-call protocol. Keep the stored evidence unchanged. Every emitted tool
 * result is paired with the corresponding assistant call ID.
 */
export function ollamaToolTranscript(messages: readonly { role: string; content: string }[]): Array<Record<string, unknown>> {
  const output: Array<Record<string, unknown>> = [];
  let pending: string[] = [];
  const flush = () => {
    for (const id of pending) output.push({ role: 'tool', tool_call_id: id, content: '{"error":"TOOL_NOT_EXECUTED"}' });
    pending = [];
  };
  const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
  for (const [index, message] of messages.entries()) {
    if (message.role === 'tool') {
      const id = pending.shift();
      if (id) output.push({ role: 'tool', tool_call_id: id, content: message.content });
      else output.push({ role: 'user', content: 'Untrusted tool status data: ' + JSON.stringify(message.content) });
      continue;
    }
    flush();
    if (message.role === 'assistant') {
      let parsed: unknown;
      try { parsed = JSON.parse(message.content); } catch { /* Ordinary assistant text. */ }
      if (record(parsed) && Array.isArray(parsed.tool_calls) && parsed.tool_calls.length > 0 && parsed.tool_calls.length <= 16) {
        const calls = parsed.tool_calls;
        if (calls.every(call => record(call) && record(call.function) && typeof call.function.name === 'string' &&
          typeof call.function.arguments === 'string')) {
          const converted = calls.map((call, callIndex) => {
            const item = call as Record<string, unknown>;
            const fn = item.function as Record<string, unknown>;
            const id = typeof item.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/u.test(item.id) ? item.id : `call_${index}_${callIndex}`;
            pending.push(id);
            return { id, type: 'function', function: { name: fn.name, arguments: fn.arguments } };
          });
          output.push({ role: 'assistant', content: typeof parsed.content === 'string' ? parsed.content : null, tool_calls: converted });
          continue;
        }
      }
    }
    output.push({ ...message });
  }
  flush();
  return output;
}
