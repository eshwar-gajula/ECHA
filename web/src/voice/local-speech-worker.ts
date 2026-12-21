import { env, pipeline, type ProgressInfo } from '@huggingface/transformers';
import { LOCAL_SPEECH_SAMPLE_RATE, MAX_LOCAL_SPEECH_SECONDS, MAX_LOCAL_SPEECH_SAMPLE_RATE, MIN_LOCAL_SPEECH_SAMPLE_RATE,
  MIN_LOCAL_SPEECH_SECONDS } from './audio';
import { withTranscriptionAudio } from './transcription-audio-lifetime';
import { LOCAL_SPEECH_MODEL_ID, LOCAL_SPEECH_MODEL_REVISION } from './constants';
import type { LocalSpeechWorkerRequest, LocalSpeechWorkerResponse } from './protocol';
import { createLocalSpeechModelFetch } from './local-model-fetch';
import { speechCaptions } from './speech-captions';

type WorkerScope = {
  onmessage: ((event: MessageEvent<LocalSpeechWorkerRequest>) => void) | null;
  postMessage(message: LocalSpeechWorkerResponse): void;
  closed?: boolean;
};

const scope = self as unknown as WorkerScope;
type SpeechPipeline = Awaited<ReturnType<typeof pipeline<'automatic-speech-recognition'>>>;
const localModelPrefix = '/v1/system/voice/models/';
let recognizer: SpeechPipeline | null = null;
let loadPromise: Promise<SpeechPipeline> | null = null;
let activeRequestId: string | null = null;
const cancelledRequestIds = new Set<string>();
const nativeFetch = globalThis.fetch.bind(globalThis);

function configureLocalModelServer(authorizationValue: string | undefined): void {
  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  env.useBrowserCache = true;
  env.localModelPath = localModelPrefix;
  env.backends.onnx.wasm!.numThreads = 1;
  env.backends.onnx.wasm!.wasmPaths = {
    wasm: new URL('./onnxruntime/ort-wasm-simd-threaded.asyncify.wasm', import.meta.url).href
  };
  env.fetch = createLocalSpeechModelFetch({ origin: self.location.origin,
    basePath: `${localModelPrefix}${LOCAL_SPEECH_MODEL_ID}/`, revision: LOCAL_SPEECH_MODEL_REVISION,
    assets: ['config.json', 'generation_config.json', 'preprocessor_config.json', 'tokenizer_config.json', 'tokenizer.json',
      'onnx/decoder_model_merged_quantized.onnx', 'onnx/encoder_model_quantized.onnx'],
    token: () => authorizationValue, fetch: nativeFetch });
}

function post(message: LocalSpeechWorkerResponse): void {
  if (!scope.closed) scope.postMessage(message);
}

function progressFor(requestId: string, info: ProgressInfo): void {
  if (cancelledRequestIds.has(requestId)) return;
  if (info.status === 'initiate') {
    post({ type: 'progress', requestId, stage: 'model-loading' });
  } else if (info.status === 'download') {
    post({ type: 'progress', requestId, stage: 'model-downloading' });
  } else if (info.status === 'progress') {
    post({ type: 'progress', requestId, stage: 'model-progress', progress: info.progress, loaded: info.loaded,
      total: info.total, file: info.file.split(/[\\/]/).pop()?.slice(0, 96) });
  } else if (info.status === 'ready') {
    post({ type: 'progress', requestId, stage: 'model-ready' });
  }
}

async function loadRecognizer(requestId: string): Promise<SpeechPipeline> {
  if (recognizer) return recognizer;
  if (!loadPromise) {
    env.useBrowserCache = true;
    env.allowLocalModels = true;
    env.allowRemoteModels = false;
    // Keep browser voice deterministic and local across GPUs and headless environments.
    const device = 'wasm';
    loadPromise = pipeline('automatic-speech-recognition', LOCAL_SPEECH_MODEL_ID, {
      revision: LOCAL_SPEECH_MODEL_REVISION,
      dtype: 'q8',
      device,
      progress_callback: info => progressFor(requestId, info)
    });
  }
  recognizer = await loadPromise;
  return recognizer;
}

function validRequest(request: Extract<LocalSpeechWorkerRequest, { type: 'transcribe' }>): boolean {
  return request.samples instanceof ArrayBuffer && Number.isSafeInteger(request.sampleRate) &&
    request.sampleRate >= MIN_LOCAL_SPEECH_SAMPLE_RATE && request.sampleRate <= MAX_LOCAL_SPEECH_SAMPLE_RATE &&
    request.samples.byteLength >= request.sampleRate * MIN_LOCAL_SPEECH_SECONDS * Float32Array.BYTES_PER_ELEMENT &&
    request.samples.byteLength <= request.sampleRate * MAX_LOCAL_SPEECH_SECONDS * Float32Array.BYTES_PER_ELEMENT &&
    request.samples.byteLength % Float32Array.BYTES_PER_ELEMENT === 0;
}

function discardRequestAudio(request: Extract<LocalSpeechWorkerRequest, { type: 'transcribe' }>): void {
  if (request.samples instanceof ArrayBuffer) new Uint8Array(request.samples).fill(0);
}

async function transcribe(request: Extract<LocalSpeechWorkerRequest, { type: 'transcribe' }>): Promise<void> {
  if (!request.requestId || request.requestId.length > 128) { discardRequestAudio(request); return; }
  if (activeRequestId) {
    discardRequestAudio(request);
    post({ type: 'error', requestId: request.requestId, code: 'BUSY' });
    return;
  }
  if (!validRequest(request)) {
    discardRequestAudio(request);
    post({ type: 'error', requestId: request.requestId, code: 'INVALID_AUDIO' });
    return;
  }
  activeRequestId = request.requestId;
  try {
    const output = await withTranscriptionAudio(request.samples, request.sampleRate, async audio => {
      const speech = await loadRecognizer(request.requestId);
      if (cancelledRequestIds.has(request.requestId)) return undefined;
      post({ type: 'progress', requestId: request.requestId, stage: 'transcribing' });
      return speech(audio, { chunk_length_s: 30, stride_length_s: 5, return_timestamps: request.timestamps === true });
    });
    if (!output || cancelledRequestIds.has(request.requestId)) return;
    const captions = request.timestamps ? speechCaptions(output.chunks, request.samples.byteLength / 4 / request.sampleRate) : null;
    post({ type: 'result', requestId: request.requestId, text: typeof output.text === 'string' ? output.text : '', ...(captions ? { captions } : {}) });
  } catch {
    post({ type: 'error', requestId: request.requestId, code: recognizer ? 'TRANSCRIPTION_FAILED' : 'MODEL_UNAVAILABLE' });
  } finally {
    cancelledRequestIds.delete(request.requestId);
    if (activeRequestId === request.requestId) activeRequestId = null;
  }
}

scope.onmessage = event => {
  const request = event.data;
  if (request.type === 'configure') {
    configureLocalModelServer(request.apiToken);
    return;
  }
  if (request.type === 'cancel') {
    cancelledRequestIds.add(request.requestId);
    post({ type: 'cancelled', requestId: request.requestId });
    return;
  }
  void transcribe(request);
};

export { LOCAL_SPEECH_SAMPLE_RATE };
