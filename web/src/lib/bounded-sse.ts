export const MAX_CHAT_STREAM_BYTES = 16_000_000;
export const MAX_CHAT_EVENT_CHARACTERS = 1_048_576;
export const MAX_CHAT_RESPONSE_CHARACTERS = 100_000;

/** Read SSE frames with bounded buffers. Returning false stops and cancels the stream. */
export async function readBoundedChatEvents(body: ReadableStream<Uint8Array>,
  onEvent: (name: string, data: string, id?: string) => boolean): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '', name = '', id: string | undefined, data: string[] = [], eventCharacters = 0, bytes = 0;
  let complete = false;
  try {
    for (;;) {
      const chunk = await reader.read();
      bytes += chunk.value?.byteLength ?? 0;
      if (bytes > MAX_CHAT_STREAM_BYTES) throw new Error('Chat stream exceeded the size limit.');
      buffer += decoder.decode(chunk.value, { stream: !chunk.done });
      const lines = buffer.split(/\r?\n/u);
      buffer = lines.pop() ?? '';
      if (buffer.length > MAX_CHAT_EVENT_CHARACTERS) throw new Error('Chat stream exceeded the event limit.');
      for (const line of lines) {
        if (line.length > MAX_CHAT_EVENT_CHARACTERS) throw new Error('Chat stream exceeded the event limit.');
        if (!line) {
          if (data.length && !onEvent(name, data.join('\n'), id)) return;
          name = ''; id = undefined; data = []; eventCharacters = 0;
        } else if (line.startsWith('event:')) name = line.slice(6).trim();
        else if (line.startsWith('id:')) id = line.slice(3).trim();
        else if (line.startsWith('data:')) {
          const value = line.slice(5).trimStart();
          eventCharacters += value.length + 1;
          if (eventCharacters > MAX_CHAT_EVENT_CHARACTERS) throw new Error('Chat stream exceeded the event limit.');
          data.push(value);
        }
      }
      if (chunk.done) { complete = true; return; }
    }
  } finally {
    if (!complete) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
