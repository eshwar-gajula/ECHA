import { MAX_LOCAL_SPEECH_OUTPUT_CHARACTERS } from './constants';
import type { LocalSpeechOutputProgress, LocalSpeechOutputWorkerPort, LocalSpeechOutputWorkerRequest, LocalSpeechOutputWorkerResponse } from './speech-output-protocol';

export { LOCAL_SPEECH_OUTPUT_MODEL_ID, LOCAL_SPEECH_OUTPUT_MODEL_REVISION, LOCAL_SPEECH_OUTPUT_SAMPLE_RATE,
  MAX_LOCAL_SPEECH_OUTPUT_CHARACTERS } from './constants';
export type { LocalSpeechOutputProgress } from './speech-output-protocol';

export type LocalSpeechOutputOptions = {
  apiToken?: string;
  onProgress?: (progress: LocalSpeechOutputProgress) => void;
  /** Maximum time for model preparation and synthesis. May be shortened by the caller. */
  timeoutMs?: number;
  /** Injectable only for protocol tests. Production uses a disposable module worker. */
  workerFactory?: () => LocalSpeechOutputWorkerPort;
};

export type LocalSpeechOutput = {
  synthesize(text: string, signal?: AbortSignal): Promise<{ samples: Float32Array; sampleRate: number }>;
  cancel(): void;
  dispose(): void;
};

type ActiveRequest = {
  id: string;
  resolve: (value: { samples: Float32Array; sampleRate: number }) => void;
  reject: (reason: Error) => void;
  signal?: AbortSignal;
  abortListener?: () => void;
  timer?: ReturnType<typeof setTimeout>;
};

const MAX_SYNTHESIS_TIME_MS = 180_000;

function abortError() { const error = new Error('Local speech generation was cancelled.'); error.name = 'AbortError'; return error; }

function errorFor(code: Extract<LocalSpeechOutputWorkerResponse, { type: 'error' }>['code']): Error {
  const messages: Record<typeof code, string> = {
    MODEL_UNAVAILABLE: 'The local speech model is unavailable. Install or verify it on this device, then try again.',
    SYNTHESIS_FAILED: 'Local speech generation failed. Try a shorter answer or reload the application.',
    INVALID_TEXT: 'There is no answer text to read aloud.',
    TEXT_TOO_LONG: `Local speech output is limited to ${MAX_LOCAL_SPEECH_OUTPUT_CHARACTERS.toLocaleString()} characters per answer.`,
    OUTPUT_TOO_LONG: 'Generated speech exceeded the five-minute safety limit. Select a shorter answer.',
    BUSY: 'Local speech generation is already running.'
  };
  return new Error(messages[code]);
}

function defaultWorker(apiToken?: string): LocalSpeechOutputWorkerPort {
  const worker = new Worker(new URL('./local-speech-output-worker.ts', import.meta.url), { type: 'module', name: 'echa-local-kokoro' });
  worker.postMessage({ type: 'configure', apiToken } satisfies LocalSpeechOutputWorkerRequest);
  return worker;
}

/** Runs Kokoro TTS in a disposable worker; only pinned model GETs reach the authenticated local API. */
export function createLocalSpeechOutput(options: LocalSpeechOutputOptions = {}): LocalSpeechOutput {
  const createWorker = options.workerFactory ?? (() => defaultWorker(options.apiToken));
  let worker: LocalSpeechOutputWorkerPort | null = null;
  let active: ActiveRequest | null = null;
  let disposed = false;
  let sequence = 0;
  const terminate = () => { worker?.terminate(); worker = null; };
  const settle = (request: ActiveRequest, callback: () => void) => {
    if (active?.id !== request.id) return;
    active = null;
    if (request.timer !== undefined) clearTimeout(request.timer);
    if (request.signal && request.abortListener) request.signal.removeEventListener('abort', request.abortListener);
    callback();
  };
  const ensureWorker = () => {
    if (worker || disposed) return;
    const next = createWorker();
    worker = next;
    next.onmessage = event => {
      const message = event.data;
      if (worker !== next || !active || message.requestId !== active.id) {
        if (message.type === 'result' && message.samples.byteLength % Float32Array.BYTES_PER_ELEMENT === 0)
          new Uint8Array(message.samples).fill(0);
        return;
      }
      if (message.type === 'progress') {
        try { options.onProgress?.(message); } catch { /* Observers cannot break local inference. */ }
      } else if (message.type === 'result') {
        const request = active;
        if (message.sampleRate !== 24_000 || message.samples.byteLength % Float32Array.BYTES_PER_ELEMENT !== 0 ||
            message.samples.byteLength > message.sampleRate * 300 * Float32Array.BYTES_PER_ELEMENT) {
          new Uint8Array(message.samples).fill(0);
          terminate(); settle(request, () => request.reject(errorFor('SYNTHESIS_FAILED'))); return;
        }
        settle(request, () => request.resolve({ samples: new Float32Array(message.samples), sampleRate: message.sampleRate }));
      } else if (message.type === 'error') {
        const request = active;
        settle(request, () => request.reject(errorFor(message.code)));
      } else if (message.type === 'cancelled') {
        const request = active;
        settle(request, () => request.reject(abortError()));
      }
    };
    next.onerror = () => {
      if (worker !== next) return;
      terminate();
      if (active) { const request = active; settle(request, () => request.reject(errorFor('MODEL_UNAVAILABLE'))); }
    };
    next.onmessageerror = () => {
      if (worker !== next) return;
      terminate();
      if (active) { const request = active; settle(request, () => request.reject(errorFor('SYNTHESIS_FAILED'))); }
    };
  };
  const cancel = () => {
    if (!active) return;
    const request = active;
    try { worker?.postMessage({ type: 'cancel', requestId: request.id } satisfies LocalSpeechOutputWorkerRequest); } catch { /* The worker may already be exiting. */ }
    terminate();
    settle(request, () => request.reject(abortError()));
  };
  return {
    synthesize(text, signal) {
      if (disposed) return Promise.reject(new Error('Local speech output has been disposed.'));
      if (active) return Promise.reject(errorFor('BUSY'));
      if (typeof text !== 'string' || !text.trim()) return Promise.reject(errorFor('INVALID_TEXT'));
      if (text.length > MAX_LOCAL_SPEECH_OUTPUT_CHARACTERS) return Promise.reject(errorFor('TEXT_TOO_LONG'));
      if (signal?.aborted) return Promise.reject(abortError());
      try { ensureWorker(); }
      catch { terminate(); return Promise.reject(errorFor('MODEL_UNAVAILABLE')); }
      if (!worker) return Promise.reject(errorFor('MODEL_UNAVAILABLE'));
      const id = `speech-output-${++sequence}`;
      return new Promise<{ samples: Float32Array; sampleRate: number }>((resolve, reject) => {
        const request: ActiveRequest = { id, resolve, reject, signal };
        if (signal) { request.abortListener = cancel; signal.addEventListener('abort', request.abortListener, { once: true }); }
        active = request;
        const timeout = options.timeoutMs !== undefined && Number.isSafeInteger(options.timeoutMs) && options.timeoutMs > 0
          ? Math.min(options.timeoutMs, MAX_SYNTHESIS_TIME_MS) : MAX_SYNTHESIS_TIME_MS;
        request.timer = setTimeout(() => {
          if (active !== request) return;
          terminate();
          settle(request, () => reject(new Error('Local speech generation timed out. Check the local voice model and try again.')));
        }, timeout);
        try { worker!.postMessage({ type: 'synthesize', requestId: id, text } satisfies LocalSpeechOutputWorkerRequest); }
        catch { terminate(); settle(request, () => reject(errorFor('SYNTHESIS_FAILED'))); }
      });
    },
    cancel,
    dispose() { disposed = true; cancel(); terminate(); }
  };
}

/** Removes formatting markers while retaining answer text and link labels. */
export function toSpeechText(markdown: string): string {
  return markdown
    .replace(/```[^\n]*\n[\s\S]*?```/g, ' Code example omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/\|/g, ', ')
    .replace(/[~*_]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Encode generated mono samples as a browser-playable 16-bit PCM WAV file. */
export function encodePcm16Wav(samples: Float32Array, sampleRate = 24_000): ArrayBuffer {
  if (!(samples instanceof Float32Array) || !samples.length || !Number.isSafeInteger(sampleRate) || sampleRate < 8_000 || sampleRate > 96_000) {
    throw new Error('Invalid local speech audio.');
  }
  const dataBytes = samples.length * 2;
  if (dataBytes > 30 * 60 * sampleRate * 2) throw new Error('Generated speech is too large.');
  const bytes = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(bytes);
  const write = (offset: number, value: string) => { for (let index = 0; index < value.length; index++) view.setUint8(offset + index, value.charCodeAt(index)); };
  write(0, 'RIFF'); view.setUint32(4, 36 + dataBytes, true); write(8, 'WAVE');
  write(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  write(36, 'data'); view.setUint32(40, dataBytes, true);
  for (let index = 0; index < samples.length; index++) {
    const sample = samples[index]!;
    if (!Number.isFinite(sample)) throw new Error('Generated speech contains invalid samples.');
    view.setInt16(44 + index * 2, Math.round(Math.max(-1, Math.min(1, sample)) * (sample < 0 ? 32768 : 32767)), true);
  }
  return bytes;
}
