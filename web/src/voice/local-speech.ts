import { MAX_LOCAL_SPEECH_SECONDS, MAX_LOCAL_SPEECH_SAMPLE_RATE, MIN_LOCAL_SPEECH_SAMPLE_RATE, MIN_LOCAL_SPEECH_SECONDS } from './audio';
import type { LocalSpeechProgress, LocalSpeechWorkerPort, LocalSpeechWorkerRequest, LocalSpeechWorkerResponse } from './protocol';
import { speechCaptions, type SpeechCaption } from './speech-captions';

export { resampleLocalSpeechAudio, LOCAL_SPEECH_SAMPLE_RATE } from './audio';
export { LOCAL_SPEECH_MODEL_ID, LOCAL_SPEECH_MODEL_REVISION } from './constants';
export type { LocalSpeechProgress } from './protocol';

export type LocalSpeechRecognizerOptions = {
  onProgress?: (progress: LocalSpeechProgress) => void;
  apiToken?: string;
  /** Request segment timestamps when the caller needs caption export. */
  timestamps?: boolean;
  /** Bound model loading and transcription, including a stalled worker. */
  timeoutMs?: number;
  /** Injectable only for deterministic protocol tests. Production uses a dedicated module worker. */
  workerFactory?: () => LocalSpeechWorkerPort;
};

export type LocalSpeechRecognizer = {
  transcribeAudio(samples: Float32Array, sampleRate: number, signal?: AbortSignal): Promise<{ text: string; captions?: SpeechCaption[] }>;
  cancel(): void;
  dispose(): void;
};

type ActiveRequest = {
  id: string;
  resolve: (value: { text: string; captions?: SpeechCaption[] }) => void;
  duration: number;
  reject: (reason: Error) => void;
  signal?: AbortSignal;
  abortListener?: () => void;
  timer?: ReturnType<typeof setTimeout>;
};

const MAX_TRANSCRIPTION_TIME_MS = 180_000;
const MAX_TRANSCRIPT_CHARACTERS = 16_000;

function createDefaultWorker(apiToken?: string): LocalSpeechWorkerPort {
  const worker = new Worker(new URL('./local-speech-worker.ts', import.meta.url), { type: 'module', name: 'echa-local-whisper' });
  worker.postMessage({ type: 'configure', apiToken } satisfies LocalSpeechWorkerRequest);
  return worker;
}

function abortError(): Error {
  const error = new Error('Local transcription was cancelled.');
  error.name = 'AbortError';
  return error;
}

function codedError(code: Extract<LocalSpeechWorkerResponse, { type: 'error' }>['code']): Error {
  const messages: Record<typeof code, string> = {
    INVALID_AUDIO: 'The microphone audio is invalid. Try recording again.',
    INVALID_AUDIO_LENGTH: 'Keep each voice message between 0.25 and 60 seconds.',
    MODEL_UNAVAILABLE: 'The local speech model could not be loaded. Check the model download and browser storage, then try again.',
    TRANSCRIPTION_FAILED: 'Local transcription failed. Try a shorter recording or select another microphone.',
    BUSY: 'The local speech recognizer is already processing a recording.'
  };
  return new Error(messages[code]);
}

function validateAudio(samples: Float32Array, sampleRate: number): void {
  if (!(samples instanceof Float32Array) || !Number.isSafeInteger(sampleRate) ||
      sampleRate < MIN_LOCAL_SPEECH_SAMPLE_RATE || sampleRate > MAX_LOCAL_SPEECH_SAMPLE_RATE) throw codedError('INVALID_AUDIO');
  if (!samples.length || samples.length > sampleRate * MAX_LOCAL_SPEECH_SECONDS ||
      samples.length < sampleRate * MIN_LOCAL_SPEECH_SECONDS) throw codedError('INVALID_AUDIO_LENGTH');
  for (const sample of samples) if (!Number.isFinite(sample)) throw codedError('INVALID_AUDIO');
}

/** Runs local Whisper inference in a disposable module worker. Audio is passed as a transferable PCM buffer only. */
export function createLocalSpeechRecognizer(options: LocalSpeechRecognizerOptions = {}): LocalSpeechRecognizer {
  const createWorker = options.workerFactory ?? (() => createDefaultWorker(options.apiToken));
  let worker: LocalSpeechWorkerPort | null = null;
  let active: ActiveRequest | null = null;
  let disposed = false;
  let requestSequence = 0;

  const settle = (request: ActiveRequest, callback: () => void) => {
    if (active?.id !== request.id) return;
    active = null;
    if (request.timer !== undefined) clearTimeout(request.timer);
    if (request.signal && request.abortListener) request.signal.removeEventListener('abort', request.abortListener);
    callback();
  };

  const terminateWorker = () => {
    worker?.terminate();
    worker = null;
  };

  const ensureWorker = () => {
    if (worker || disposed) return;
    const next = createWorker();
    worker = next;
    next.onmessage = event => {
      if (worker !== next) return;
      const message = event.data;
      if (!active || message.requestId !== active.id) return;
      if (message.type === 'progress') {
        try { options.onProgress?.(message); } catch { /* UI observers must not interrupt inference. */ }
        return;
      }
      if (message.type === 'result') {
        const request = active;
        if (typeof message.text !== 'string' || message.text.length > MAX_TRANSCRIPT_CHARACTERS || message.text.includes('\0')) {
          terminateWorker();
          settle(request, () => request.reject(codedError('TRANSCRIPTION_FAILED')));
          return;
        }
        const text = message.text.trim();
        const captions = options.timestamps ? speechCaptions(message.captions, request.duration) : null;
        settle(request, () => request.resolve({ text, ...(captions ? { captions } : {}) }));
      } else if (message.type === 'error') {
        const request = active;
        settle(request, () => request.reject(codedError(message.code)));
      } else if (message.type === 'cancelled') {
        const request = active;
        settle(request, () => request.reject(abortError()));
      }
    };
    next.onerror = () => {
      if (worker !== next) return;
      terminateWorker();
      if (active) {
        const request = active;
        settle(request, () => request.reject(codedError('MODEL_UNAVAILABLE')));
      }
    };
    next.onmessageerror = () => {
      if (worker !== next) return;
      terminateWorker();
      if (active) {
        const request = active;
        settle(request, () => request.reject(codedError('TRANSCRIPTION_FAILED')));
      }
    };
  };

  const cancel = () => {
    if (!active) return;
    const request = active;
    const current = worker;
    try { current?.postMessage({ type: 'cancel', requestId: request.id } satisfies LocalSpeechWorkerRequest); } catch { /* Worker may already be terminating. */ }
    terminateWorker();
    settle(request, () => request.reject(abortError()));
  };

  return {
    transcribeAudio(samples, sampleRate, signal) {
      if (disposed) return Promise.reject(new Error('Local speech recognizer has been disposed.'));
      if (active) return Promise.reject(codedError('BUSY'));
      try { validateAudio(samples, sampleRate); } catch (error) { return Promise.reject(error); }
      if (signal?.aborted) return Promise.reject(abortError());
      try { ensureWorker(); }
      catch { terminateWorker(); return Promise.reject(codedError('MODEL_UNAVAILABLE')); }
      if (!worker) return Promise.reject(new Error('Local speech worker could not be started.'));
      const id = `speech-${++requestSequence}`;
      return new Promise<{ text: string; captions?: SpeechCaption[] }>((resolve, reject) => {
        const request: ActiveRequest = { id, resolve, reject, signal, duration: samples.length / sampleRate };
        if (signal) {
          request.abortListener = cancel;
          signal.addEventListener('abort', request.abortListener, { once: true });
        }
        active = request;
        const timeout = options.timeoutMs !== undefined && Number.isSafeInteger(options.timeoutMs) && options.timeoutMs > 0
          ? Math.min(options.timeoutMs, MAX_TRANSCRIPTION_TIME_MS) : MAX_TRANSCRIPTION_TIME_MS;
        request.timer = setTimeout(() => {
          if (active !== request) return;
          terminateWorker();
          settle(request, () => reject(new Error('Local transcription timed out. Try again or check the local speech model.')));
        }, timeout);
        const copy = new Float32Array(samples.length);
        copy.set(samples);
        const buffer = copy.buffer;
        try {
          worker!.postMessage({ type: 'transcribe', requestId: id, samples: buffer, sampleRate, ...(options.timestamps ? { timestamps: true } : {}) } satisfies LocalSpeechWorkerRequest,
            [buffer]);
        } catch {
          try { copy.fill(0); } catch { /* The buffer may already have been transferred. */ }
          terminateWorker();
          settle(request, () => reject(codedError('TRANSCRIPTION_FAILED')));
        }
      });
    },
    cancel,
    dispose() {
      disposed = true;
      cancel();
      terminateWorker();
    }
  };
}
