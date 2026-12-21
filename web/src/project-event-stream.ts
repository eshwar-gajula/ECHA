import { isProjectEvent } from './project-event-validation.js';

/** Decode bounded SSE frames from the authenticated project event stream. */
export async function readProjectEventStream(body: ReadableStream<Uint8Array>, onEvent: (event: unknown) => void,
  projectId?: string): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '';
  const maxFrameCharacters = 12 * 1024 * 1024;
  try {
    while (true) {
      const { done, value } = await reader.read();
      try { buffer += decoder.decode(value, { stream: !done }); }
      catch { throw new Error('ECHA_EVENT_FRAME_INVALID'); }
      const frames = buffer.split(/\r?\n\r?\n/u);
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        if (frame.length > maxFrameCharacters) throw new Error('ECHA_EVENT_FRAME_TOO_LARGE');
        const lines = frame.split(/\r?\n/u);
        const name = lines.find(line => line.startsWith('event:'))?.slice(6).trim();
        const names = lines.filter(line => line.startsWith('event:')).map(line => line.slice(6).trim());
        const ids = lines.filter(line => line.startsWith('id:')).map(line => line.slice(3).trim());
        const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart());
        if (name === 'heartbeat') {
          if (projectId !== undefined && (names.length !== 1 || ids.length || data.length !== 1 || data[0] !== '{}')) {
            throw new Error('ECHA_EVENT_FRAME_INVALID');
          }
          continue;
        }
        if (!data.length) {
          if (projectId !== undefined && (names.length || ids.length)) throw new Error('ECHA_EVENT_FRAME_INVALID');
          continue;
        }
        let event: unknown;
        try { event = JSON.parse(data.join('\n')) as unknown; }
        catch { throw new Error('ECHA_EVENT_FRAME_INVALID'); }
        if (projectId !== undefined && (names.length !== 1 || ids.length !== 1 || !isProjectEvent(event, projectId) ||
            names[0] !== event.type || ids[0] !== String(event.sequence))) throw new Error('ECHA_EVENT_FRAME_INVALID');
        onEvent(event);
      }
      if (buffer.length > maxFrameCharacters) throw new Error('ECHA_EVENT_FRAME_TOO_LARGE');
      if (done) {
        if (buffer.trim()) throw new Error('ECHA_EVENT_STREAM_TRUNCATED');
        break;
      }
    }
  } finally {
    // Cancel on parse or consumer failure so the server can release its stream.
    // An underlying transport may never settle its cancellation promise.
    // Reconnection must still be able to proceed after a parse or consumer error.
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
