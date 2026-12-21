/** Read only the two bounded event types emitted by the project gateway. */
export async function watchMcpSubscription(token: string, projectId: string, id: string,
  onUpdate: () => void, signal: AbortSignal, onConnected?: () => void): Promise<void> {
  const response = await fetch(`/v1/projects/${encodeURIComponent(projectId)}/mcp/subscriptions/${encodeURIComponent(id)}/events`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' }, cache: 'no-store', signal
  });
  if (!response.ok || !response.body || !response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream')) {
    void response.body?.cancel().catch(() => {});
    throw new Error('MCP_SUBSCRIPTION_STREAM_UNAVAILABLE');
  }
  const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
  let pending = '', connected = false;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) throw new Error('MCP_SUBSCRIPTION_STREAM_CLOSED');
      try { pending += decoder.decode(part.value, { stream: true }); }
      catch { throw new Error('MCP_SUBSCRIPTION_STREAM_INVALID'); }
      let boundary: RegExpExecArray | null;
      while ((boundary = /\r?\n\r?\n/u.exec(pending))) {
        const frame = pending.slice(0, boundary.index);
        pending = pending.slice(boundary.index + boundary[0].length);
        if (frame.length > 1024) throw new Error('MCP_SUBSCRIPTION_STREAM_INVALID');
        const lines = frame.split(/\r?\n/u);
        // The gateway emits exactly one event and an empty JSON payload.
        // Reject ambiguous frames before triggering a resource refresh.
        if (lines.length !== 2 || lines[1] !== 'data: {}' ||
            (lines[0] !== 'event: connected' && lines[0] !== 'event: resource-updated')) {
          throw new Error('MCP_SUBSCRIPTION_STREAM_INVALID');
        }
        if (lines[0] === 'event: connected') {
          if (connected) throw new Error('MCP_SUBSCRIPTION_STREAM_INVALID');
          connected = true; onConnected?.();
        } else {
          if (!connected) throw new Error('MCP_SUBSCRIPTION_STREAM_INVALID');
          onUpdate();
        }
      }
      if (pending.length > 1024) throw new Error('MCP_SUBSCRIPTION_STREAM_INVALID');
    }
  } finally { void reader.cancel().catch(() => {}); reader.releaseLock(); }
}
