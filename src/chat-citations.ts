export type CitationReference = {
  sourceId: string;
  sha256: string;
  startLine: number;
  endLine: number;
};

export type CitationEventPayload = {
  citations: CitationReference[];
  citationReceipt: string | null;
};

const markerStart = '[[ECHA-CITATION:';
const markerPattern = /^\[\[ECHA-CITATION:([A-Za-z0-9_-]{1,32})\]\]$/u;
const maximumMarkerLength = 64;
const maximumProviderStreamBytes = 16_000_000;
const maximumProviderFrameCharacters = 1_000_000;
const maximumVisibleCharacters = 100_000;

/** Removes ECHA citation markers even when a provider splits one across stream chunks. */
export class CitationMarkerStripper {
  private pending = '';
  private discardingMarker = false;
  private readonly labels = new Set<string>();

  constructor(private readonly allowedLabels: ReadonlyMap<string, CitationReference>) {}

  push(chunk: string, final = false): string {
    let input = this.pending + chunk;
    this.pending = '';
    let output = '';

    while (input.length) {
      if (this.discardingMarker) {
        const close = input.indexOf(']]');
        if (close < 0) return output;
        input = input.slice(close + 2);
        this.discardingMarker = false;
        continue;
      }

      const start = input.indexOf(markerStart);
      if (start < 0) {
        if (final) {
          output += input;
          return output;
        }
        const partial = trailingMarkerPrefixLength(input);
        output += input.slice(0, input.length - partial);
        this.pending = partial ? input.slice(-partial) : '';
        return output;
      }

      output += input.slice(0, start);
      const close = input.indexOf(']]', start + markerStart.length);
      if (close < 0) {
        const remaining = input.length - start;
        if (!final && remaining <= maximumMarkerLength) {
          this.pending = input.slice(start);
        } else if (!final) {
          this.discardingMarker = true;
        }
        return output;
      }

      const token = input.slice(start, close + 2);
      const match = token.match(markerPattern);
      if (match && this.allowedLabels.has(match[1]!)) this.labels.add(match[1]!);
      input = input.slice(close + 2);
    }

    return output;
  }

  citedLabels(): string[] {
    return [...this.labels];
  }
}

function trailingMarkerPrefixLength(value: string): number {
  const maximum = Math.min(value.length, markerStart.length - 1);
  for (let length = maximum; length > 0; length--) {
    if (value.endsWith(markerStart.slice(0, length))) return length;
  }
  return 0;
}

export function citationsForLabels(labels: Iterable<string>, allowedLabels: ReadonlyMap<string, CitationReference>): CitationReference[] {
  const cited = new Set(labels);
  const unique = new Set<string>();
  const citations: CitationReference[] = [];
  for (const [label, citation] of allowedLabels) {
    if (!cited.has(label)) continue;
    const key = `${citation.sourceId}:${citation.sha256}:${citation.startLine}:${citation.endLine}`;
    if (unique.has(key)) continue;
    unique.add(key);
    citations.push({ ...citation });
    if (citations.length >= 20) break;
  }
  return citations;
}

export function sanitizeCitationMarkers(value: string, allowedLabels: ReadonlyMap<string, CitationReference>): {
  content: string;
  citations: CitationReference[];
} {
  const stripper = new CitationMarkerStripper(allowedLabels);
  const content = stripper.push(value, true);
  return { content, citations: citationsForLabels(stripper.citedLabels(), allowedLabels) };
}

function serializeDataFrame(frame: string, data: string): string {
  const metadata = frame.split(/\r\n|\n|\r/u).filter(line => !line.startsWith('data:'));
  metadata.push(`data: ${data}`);
  return `${metadata.join('\n')}\n\n`;
}

/**
 * Converts an OpenAI-compatible SSE stream while removing citation markers from
 * visible deltas. It emits a trusted citation envelope immediately before DONE.
 */
export function transformCitationSseStream(
  body: ReadableStream<Uint8Array>,
  allowedLabels: ReadonlyMap<string, CitationReference>,
  onComplete: (content: string | null, citations: CitationReference[]) => CitationEventPayload,
  signal?: AbortSignal
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const encoder = new TextEncoder();
  const strippers = new Map<number, CitationMarkerStripper>();
  let pending = '';
  let receivedBytes = 0;
  let visibleContent = '';
  let completed = false;
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | undefined;
  const outputQueue: Uint8Array[] = [];
  let upstreamEnded = false;
  const emit = (value: string) => { if (value) outputQueue.push(encoder.encode(value)); };

  const appendVisible = (index: number, content: string) => {
    if (index !== 0 || !content) return;
    if (visibleContent.length + content.length > maximumVisibleCharacters) throw new Error('PROVIDER_CHAT_RESPONSE_TOO_LARGE');
    visibleContent += content;
  };

  const finalize = (doneFrame?: string): string => {
    if (completed) return '';
    completed = true;
    let output = '';
    for (const [index, stripper] of strippers) {
      const tail = stripper.push('', true);
      if (!tail) continue;
      appendVisible(index, tail);
      output += `data: ${JSON.stringify({ choices: [{ index, delta: { content: tail } }] })}\n\n`;
    }
    const labels = new Set(strippers.get(0)?.citedLabels() ?? []);
    const citations = citationsForLabels(labels, allowedLabels);
    const event = onComplete(visibleContent, citations);
    output += `event: echa.citations\ndata: ${JSON.stringify(event)}\n\n`;
    output += doneFrame ? serializeDataFrame(doneFrame, '[DONE]') : 'data: [DONE]\n\n';
    return output;
  };

  const processFrame = (frame: string): string => {
    const lines = frame.split(/\r\n|\n|\r/u);
    // Citation events belong exclusively to the gateway. A provider cannot
    // publish a trusted receipt through the upstream SSE channel.
    if (lines.some(line => /^event:\s*echa\./iu.test(line))) throw new Error('PROVIDER_SSE_RESERVED_EVENT');
    const dataLines = lines.filter(line => line.startsWith('data:'));
    if (!dataLines.length) return `${frame}\n\n`;
    const data = dataLines.map(line => line.slice(5).replace(/^ /u, '')).join('\n');
    if (data === '[DONE]') return finalize(frame);
    let parsed: unknown;
    try { parsed = JSON.parse(data); } catch { throw new Error('PROVIDER_SSE_INVALID_JSON'); }
    if (parsed && typeof parsed === 'object' && 'error' in parsed) throw new Error('PROVIDER_SSE_ERROR');
    if (!parsed || typeof parsed !== 'object' || !('choices' in parsed) || !Array.isArray((parsed as { choices?: unknown }).choices)) {
      return `${frame}\n\n`;
    }

    const rawChoices = (parsed as { choices: Array<Record<string, unknown>> }).choices;
    if (rawChoices.length > 1) throw new Error('PROVIDER_SSE_INVALID_CHOICES');
    const choices = rawChoices.map(choice => {
      // The chat interface displays the first choice. Bind it to the same
      // choice used for citation receipts and persisted response content.
      if (!choice || typeof choice !== 'object' || (choice.index !== undefined && choice.index !== 0)) {
        throw new Error('PROVIDER_SSE_INVALID_CHOICES');
      }
      // A length or content-filter finish is an incomplete answer even when
      // the provider follows it with a normal DONE marker.
      if (choice.finish_reason != null && choice.finish_reason !== 'stop') throw new Error('PROVIDER_SSE_INCOMPLETE');
      if (!choice.delta || typeof choice.delta !== 'object' || !('content' in choice.delta)) return choice;
      const delta = choice.delta as Record<string, unknown>;
      if (typeof delta.content !== 'string') return choice;
      const index = 0;
      const stripper = strippers.get(index) ?? new CitationMarkerStripper(allowedLabels);
      strippers.set(index, stripper);
      const content = stripper.push(delta.content);
      appendVisible(index, content);
      return { ...choice, delta: { ...delta, content } };
    });
    const rewritten = { ...(parsed as Record<string, unknown>), choices };
    return serializeDataFrame(frame, JSON.stringify(rewritten));
  };

  const takeFrame = (): string | undefined => {
    const match = /\r\n\r\n|\n\n|\r\r/u.exec(pending);
    if (match && match.index !== undefined) {
      const frame = pending.slice(0, match.index);
      pending = pending.slice(match.index + match[0].length);
      return frame;
    }
    if (upstreamEnded && pending) {
      const frame = pending;
      pending = '';
      return frame;
    }
    return undefined;
  };

  const onAbort = () => {
    void reader.cancel(signal?.reason).catch(() => {});
    try { controllerRef?.error(signal?.reason ?? new DOMException('Aborted', 'AbortError')); } catch { /* Consumer already closed. */ }
  };

  // Provider cancellation may itself wait indefinitely. Completion, failure and
  // client disconnect must still settle without waiting for provider cleanup.
  const cancelProvider = (reason?: unknown) => {
    void reader.cancel(reason).catch(() => {});
  };

  return new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;
      if (signal?.aborted) onAbort();
      else signal?.addEventListener('abort', onAbort, { once: true });
    },
    async pull(controller) {
      try {
        if (outputQueue.length) {
          controller.enqueue(outputQueue.shift()!);
          return;
        }
        while (!completed && !outputQueue.length) {
          const frame = takeFrame();
          if (frame !== undefined) {
            emit(processFrame(frame));
            if (completed) {
              cancelProvider();
              upstreamEnded = true;
            }
            continue;
          }
          if (upstreamEnded) {
            // An interrupted stream is a failed request in both the gateway
            // diagnostics and the client. Never issue a completion receipt.
            throw new Error('PROVIDER_SSE_INCOMPLETE');
          }
          const { done, value } = await reader.read();
          if (done) {
            pending += decoder.decode();
            upstreamEnded = true;
            continue;
          }

          receivedBytes += value.byteLength;
          if (receivedBytes > maximumProviderStreamBytes) throw new Error('PROVIDER_SSE_STREAM_TOO_LARGE');
          pending += decoder.decode(value, { stream: true });
          if (pending.length > maximumProviderFrameCharacters) throw new Error('PROVIDER_SSE_EVENT_TOO_LARGE');
        }
        if (outputQueue.length) controller.enqueue(outputQueue.shift()!);
        else {
          controller.close();
          signal?.removeEventListener('abort', onAbort);
        }
      } catch (error) {
        signal?.removeEventListener('abort', onAbort);
        cancelProvider(error);
        controller.error(error);
      }
    },
    cancel(reason) {
      signal?.removeEventListener('abort', onAbort);
      cancelProvider(reason);
    }
  });
}
