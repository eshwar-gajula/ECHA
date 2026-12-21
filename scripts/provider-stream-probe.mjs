// Inspect an actual streaming response without retaining or reporting provider text.
// SSE permits CRLF, comments, multiple data lines and arbitrary UTF-8 chunk boundaries.
export async function inspectProviderStream(response, expected = 'STREAM') {
  let frames = 0, ended = false, finished = false, matched = false, chunks = 0;
  const report = status => ({ status, contentEvents: frames, chunks, terminal: ended ? 'done' : finished ? 'finish' : 'missing', matched });
  if (!response.ok || !response.body || !response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
    await response.body?.cancel().catch(() => {});
    return report('not-streaming');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let pending = '', data = [], text = '', bytes = 0;
  const consumeLine = line => {
    if (line === '') {
      if (!data.length) return;
      const value = data.join('\n');
      data = [];
      if (value === '[DONE]') { ended = true; return; }
      const frame = JSON.parse(value);
      if (typeof frame?.choices?.[0]?.finish_reason === 'string') finished = true;
      const content = frame?.choices?.[0]?.delta?.content;
      if (typeof content === 'string' && content.length) {
        frames++;
        text += content;
        if (text.length > 8192) throw new Error('INVALID_PROBE_STREAM');
      }
      return;
    }
    if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /u, ''));
  };
  try {
    while (!ended) {
      const part = await reader.read();
      if (part.done) {
        pending += decoder.decode();
        if (pending.endsWith('\r')) consumeLine(pending.slice(0, -1));
        break;
      }
      bytes += part.value.byteLength;
      chunks++;
      if (bytes > 65536) throw new Error('INVALID_PROBE_STREAM');
      pending += decoder.decode(part.value, { stream: true });
      // Hold a trailing CR until the next chunk to recognize split CRLF.
      for (;;) {
        const index = pending.search(/[\r\n]/u);
        if (index < 0 || (pending[index] === '\r' && index === pending.length - 1)) break;
        const width = pending[index] === '\r' && pending[index + 1] === '\n' ? 2 : 1;
        consumeLine(pending.slice(0, index));
        pending = pending.slice(index + width);
        if (ended) break;
      }
    }
    matched = text.includes(expected);
    // Multiple content events establish incremental delivery at the protocol level.
    return report((ended || finished) && frames > 1 && matched ? 'passed' : 'invalid-result');
  } catch {
    return report('invalid-stream');
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function verifyProviderStream(response, expected = 'STREAM') {
  return (await inspectProviderStream(response, expected)).status === 'passed';
}
