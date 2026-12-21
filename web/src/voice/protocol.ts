import type { SpeechCaption } from './speech-captions';

export type LocalSpeechWorkerRequest =
  | { type: 'configure'; apiToken?: string }
  | { type: 'transcribe'; requestId: string; samples: ArrayBuffer; sampleRate: number; timestamps?: boolean }
  | { type: 'cancel'; requestId: string };

export type LocalSpeechWorkerResponse =
  | { type: 'progress'; requestId: string; stage: 'model-loading' | 'model-downloading' | 'model-progress' | 'model-ready' | 'transcribing'; progress?: number; loaded?: number; total?: number; file?: string }
  | { type: 'result'; requestId: string; text: string; captions?: SpeechCaption[] }
  | { type: 'error'; requestId: string; code: 'INVALID_AUDIO' | 'INVALID_AUDIO_LENGTH' | 'MODEL_UNAVAILABLE' | 'TRANSCRIPTION_FAILED' | 'BUSY' }
  | { type: 'cancelled'; requestId: string };

export type LocalSpeechProgress = Extract<LocalSpeechWorkerResponse, { type: 'progress' }>;

export type LocalSpeechWorkerPort = Pick<Worker, 'postMessage' | 'terminate'> & {
  onmessage: ((this: Worker, event: MessageEvent<LocalSpeechWorkerResponse>) => unknown) | null;
  onerror: ((this: AbstractWorker, event: ErrorEvent) => unknown) | null;
  onmessageerror?: ((this: Worker, event: MessageEvent) => unknown) | null;
};
