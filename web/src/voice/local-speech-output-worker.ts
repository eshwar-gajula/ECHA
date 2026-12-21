import { AutoTokenizer, env, StyleTextToSpeech2Model, Tensor, type ProgressInfo } from '@huggingface/transformers';
import { phonemize } from 'phonemizer';
import { LOCAL_SPEECH_OUTPUT_MODEL_ID, LOCAL_SPEECH_OUTPUT_MODEL_REVISION, LOCAL_SPEECH_OUTPUT_SAMPLE_RATE,
  LOCAL_SPEECH_OUTPUT_VOICE, MAX_LOCAL_SPEECH_OUTPUT_CHARACTERS } from './constants';
import type { LocalSpeechOutputWorkerRequest, LocalSpeechOutputWorkerResponse } from './speech-output-protocol';
import { createLocalSpeechModelFetch } from './local-model-fetch';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<LocalSpeechOutputWorkerRequest>) => void) | null;
  postMessage(message: LocalSpeechOutputWorkerResponse, transfer?: Transferable[]): void;
  closed?: boolean;
};
const modelBaseRoute = '/v1/system/voice/tts-models/';
const unversionedModelRoute = `${modelBaseRoute}${LOCAL_SPEECH_OUTPUT_MODEL_ID}/`;
const modelRoute = `${unversionedModelRoute}${LOCAL_SPEECH_OUTPUT_MODEL_REVISION}/`;
const STYLE_DIMENSION = 256;
const MAX_AUDIO_SECONDS = 300;
const MAX_MODEL_TOKENS = 509;
type SpeechOutputModel = Awaited<ReturnType<typeof StyleTextToSpeech2Model.from_pretrained>>;
type SpeechOutputTokenizer = Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>;
let authorizationValue: string | null = null;
let modelPromise: Promise<{ model: SpeechOutputModel; tokenizer: SpeechOutputTokenizer }> | null = null;
let activeRequestId: string | null = null;
const cancelled = new Set<string>();
const nativeFetch = globalThis.fetch.bind(globalThis);
const modelFetch = createLocalSpeechModelFetch({ origin: self.location.origin, basePath: unversionedModelRoute,
  revision: LOCAL_SPEECH_OUTPUT_MODEL_REVISION,
  assets: ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model_quantized.onnx', 'voices/af_heart.bin'],
  token: () => authorizationValue, fetch: nativeFetch });

function post(message: LocalSpeechOutputWorkerResponse, transfer?: Transferable[]) {
  if (!scope.closed) scope.postMessage(message, transfer);
}

function progress(requestId: string, info: ProgressInfo) {
  if (cancelled.has(requestId)) return;
  if (info.status === 'initiate') post({ type: 'progress', requestId, stage: 'model-loading' });
  else if (info.status === 'download') post({ type: 'progress', requestId, stage: 'model-downloading' });
  else if (info.status === 'progress') post({ type: 'progress', requestId, stage: 'model-progress', progress: info.progress,
    loaded: info.loaded, total: info.total, file: info.file.split(/[\\/]/).pop()?.slice(0, 96) });
  else if (info.status === 'ready') post({ type: 'progress', requestId, stage: 'model-ready' });
}

function configureModelRuntime() {
  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  env.useBrowserCache = true;
  // Transformers.js appends modelId and revision after localModelPath. Keep
  // the base route here so requests resolve to the exact API allowlisted paths.
  env.localModelPath = modelBaseRoute;
  env.backends.onnx.wasm!.numThreads = 1;
  env.backends.onnx.wasm!.wasmPaths = { wasm: new URL('./onnxruntime/ort-wasm-simd-threaded.asyncify.wasm', import.meta.url).href };
  env.fetch = modelFetch;
}

async function loadModel(requestId: string) {
  if (!modelPromise) {
    configureModelRuntime();
    modelPromise = Promise.all([
      StyleTextToSpeech2Model.from_pretrained(LOCAL_SPEECH_OUTPUT_MODEL_ID, {
        revision: LOCAL_SPEECH_OUTPUT_MODEL_REVISION, dtype: 'q8', device: 'wasm', progress_callback: info => progress(requestId, info)
      }),
      AutoTokenizer.from_pretrained(LOCAL_SPEECH_OUTPUT_MODEL_ID, {
        revision: LOCAL_SPEECH_OUTPUT_MODEL_REVISION, progress_callback: info => progress(requestId, info)
      })
    ]).then(([model, tokenizer]) => ({ model, tokenizer })).catch(error => {
      modelPromise = null;
      throw error;
    });
  }
  return modelPromise;
}

function splitIntoChunks(text: string): string[] {
  const sentences = text.match(/[^.!?\n]+[.!?]?(?:\s+|$)|[^.!?\n]+$/g) ?? [text];
  const chunks: string[] = [];
  for (const sentence of sentences) {
    let remaining = sentence.trim();
    while (remaining.length > 360) {
      let cut = remaining.lastIndexOf(' ', 360);
      if (cut < 120) cut = 360;
      chunks.push(remaining.slice(0, cut).trim());
      remaining = remaining.slice(cut).trim();
    }
    if (remaining) chunks.push(remaining);
  }
  return chunks;
}

function halves(text: string): [string, string] {
  const midpoint = Math.floor(text.length / 2);
  let splitAt = text.lastIndexOf(' ', midpoint);
  if (splitAt < 1) splitAt = midpoint;
  return [text.slice(0, splitAt).trim(), text.slice(splitAt).trim()];
}

async function synthesizeChunk(text: string, model: SpeechOutputModel, tokenizer: SpeechOutputTokenizer, voiceData: Float32Array, depth = 0): Promise<Float32Array[]> {
  const phonemes = await phonemize(text, 'en-us');
  const { input_ids } = tokenizer(phonemes, { truncation: false });
  const tokenCount = input_ids.dims.at(-1) ?? 0;
  if (tokenCount < 3) return [];
  if (tokenCount > MAX_MODEL_TOKENS) {
    if (depth >= 8) throw new Error('MODEL_INPUT_TOO_LONG');
    const [left, right] = halves(text);
    if (!left || !right) throw new Error('MODEL_INPUT_TOO_LONG');
    return [
      ...await synthesizeChunk(left, model, tokenizer, voiceData, depth + 1),
      ...await synthesizeChunk(right, model, tokenizer, voiceData, depth + 1)
    ];
  }
  const styleOffset = Math.min(Math.max(tokenCount - 2, 0), 509) * STYLE_DIMENSION;
  const style = voiceData.slice(styleOffset, styleOffset + STYLE_DIMENSION);
  if (style.length !== STYLE_DIMENSION) throw new Error('VOICE_STYLE_INVALID');
  const output = await model({ input_ids, style: new Tensor('float32', style, [1, STYLE_DIMENSION]), speed: new Tensor('float32', [1], [1]) });
  const waveform = output.waveform?.data;
  if (!(waveform instanceof Float32Array) || !waveform.length || waveform.some(sample => !Number.isFinite(sample))) throw new Error('SYNTHESIS_OUTPUT_INVALID');
  return [waveform];
}

async function synthesize(request: Extract<LocalSpeechOutputWorkerRequest, { type: 'synthesize' }>) {
  if (!request.requestId || request.requestId.length > 128) return;
  if (activeRequestId) { post({ type: 'error', requestId: request.requestId, code: 'BUSY' }); return; }
  if (typeof request.text !== 'string' || !request.text.trim()) { post({ type: 'error', requestId: request.requestId, code: 'INVALID_TEXT' }); return; }
  if (request.text.length > MAX_LOCAL_SPEECH_OUTPUT_CHARACTERS) { post({ type: 'error', requestId: request.requestId, code: 'TEXT_TOO_LONG' }); return; }
  if (!authorizationValue) { post({ type: 'error', requestId: request.requestId, code: 'MODEL_UNAVAILABLE' }); return; }
  activeRequestId = request.requestId;
  try {
    const { model, tokenizer } = await loadModel(request.requestId);
    if (cancelled.has(request.requestId)) return;
    const response = await modelFetch(`${modelRoute}voices/${LOCAL_SPEECH_OUTPUT_VOICE}.bin`, { cache: 'force-cache' });
    if (!response.ok) throw new Error('VOICE_ASSET_UNAVAILABLE');
    const voiceBytes = await response.arrayBuffer();
    if (voiceBytes.byteLength !== 522_240) throw new Error('VOICE_ASSET_INVALID');
    const voiceData = new Float32Array(voiceBytes);
    post({ type: 'progress', requestId: request.requestId, stage: 'synthesizing' });
    const chunks: Float32Array[] = [];
    let totalSamples = 0;
    for (const chunk of splitIntoChunks(request.text)) {
      if (cancelled.has(request.requestId)) return;
      const generated = await synthesizeChunk(chunk, model, tokenizer, voiceData);
      for (const audio of generated) {
        totalSamples += audio.length;
        if (totalSamples > LOCAL_SPEECH_OUTPUT_SAMPLE_RATE * MAX_AUDIO_SECONDS) throw new Error('OUTPUT_TOO_LONG');
        chunks.push(audio);
      }
    }
    if (cancelled.has(request.requestId)) return;
    const samples = new Float32Array(totalSamples);
    let offset = 0;
    for (const chunk of chunks) { samples.set(chunk, offset); offset += chunk.length; }
    const buffer = samples.buffer;
    post({ type: 'result', requestId: request.requestId, samples: buffer, sampleRate: LOCAL_SPEECH_OUTPUT_SAMPLE_RATE }, [buffer]);
  } catch (error) {
    if (!cancelled.has(request.requestId)) {
      const code = error instanceof Error && error.message === 'OUTPUT_TOO_LONG' ? 'OUTPUT_TOO_LONG'
        : modelPromise ? 'SYNTHESIS_FAILED' : 'MODEL_UNAVAILABLE';
      post({ type: 'error', requestId: request.requestId, code });
    }
  } finally {
    cancelled.delete(request.requestId);
    if (activeRequestId === request.requestId) activeRequestId = null;
  }
}

scope.onmessage = event => {
  const request = event.data;
  if (request.type === 'configure') {
    const supplied = request.apiToken;
    authorizationValue = typeof supplied === 'string' && supplied.length >= 32 && supplied.length <= 512 ? supplied : null;
  } else if (request.type === 'cancel') {
    cancelled.add(request.requestId);
    post({ type: 'cancelled', requestId: request.requestId });
  } else void synthesize(request);
};
