export type LocalSpeechOutputWorkerRequest =
  | { type: 'configure'; apiToken?: string }
  | { type: 'synthesize'; requestId: string; text: string }
  | { type: 'cancel'; requestId: string };

export type LocalSpeechOutputWorkerResponse =
  | { type: 'progress'; requestId: string; stage: 'model-loading' | 'model-downloading' | 'model-progress' | 'model-ready' | 'synthesizing'; progress?: number; loaded?: number; total?: number; file?: string }
  | { type: 'result'; requestId: string; samples: ArrayBuffer; sampleRate: number }
  | { type: 'error'; requestId: string; code: 'MODEL_UNAVAILABLE' | 'SYNTHESIS_FAILED' | 'INVALID_TEXT' | 'TEXT_TOO_LONG' | 'OUTPUT_TOO_LONG' | 'BUSY' }
  | { type: 'cancelled'; requestId: string };

export type LocalSpeechOutputProgress = Extract<LocalSpeechOutputWorkerResponse, { type: 'progress' }>;

export type LocalSpeechOutputWorkerPort = Pick<Worker, 'postMessage' | 'terminate'> & {
  onmessage: ((this: Worker, event: MessageEvent<LocalSpeechOutputWorkerResponse>) => unknown) | null;
  onerror: ((this: AbstractWorker, event: ErrorEvent) => unknown) | null;
  onmessageerror?: ((this: Worker, event: MessageEvent) => unknown) | null;
};
