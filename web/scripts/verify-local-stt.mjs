import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { env, pipeline } from '@huggingface/transformers';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dataRoot = join(repoRoot, '.data', 'echa-local-speech');
const fixturePath = join(dataRoot, 'jfk.wav');
const cachePath = join(dataRoot, 'transformers-cache');
const fixtureUrl = 'https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/jfk.wav';
const modelId = 'onnx-community/whisper-tiny.en';
const modelRevision = '3a6d57ee9c665610614068e8592d8baee0188181';
const expectedPhrase = 'ask not what your country can do for you';
const offline = process.argv.includes('--offline');
const installOnly = process.argv.includes('--install-only');

function parsePcm16Wav(bytes) {
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('The public speech fixture is not a RIFF WAV file.');
  }
  let format = null;
  let data = null;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const id = bytes.toString('ascii', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + size;
    if (end > bytes.length) throw new Error('The public speech fixture has a truncated WAV chunk.');
    if (id === 'fmt ') {
      format = { type: bytes.readUInt16LE(start), channels: bytes.readUInt16LE(start + 2), sampleRate: bytes.readUInt32LE(start + 4),
        blockAlign: bytes.readUInt16LE(start + 12), bits: bytes.readUInt16LE(start + 14) };
    } else if (id === 'data') data = bytes.subarray(start, end);
    offset = end + (size % 2);
  }
  if (!format || !data || format.type !== 1 || format.bits !== 16 || format.channels < 1 || format.channels > 2 ||
      format.blockAlign !== format.channels * 2 || data.length % format.blockAlign !== 0) {
    throw new Error('The public speech fixture uses an unsupported PCM WAV layout.');
  }
  const frames = data.length / format.blockAlign;
  const samples = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame++) {
    let sample = 0;
    for (let channel = 0; channel < format.channels; channel++) sample += data.readInt16LE(frame * format.blockAlign + channel * 2) / 32768;
    samples[frame] = sample / Math.sqrt(format.channels);
  }
  return { samples, sampleRate: format.sampleRate };
}

function normalizeTranscript(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function resampleTo16k(samples, sampleRate) {
  if (sampleRate === 16_000) return samples;
  const outputLength = Math.round(samples.length * 16_000 / sampleRate);
  const output = new Float32Array(outputLength);
  const ratio = sampleRate / 16_000;
  const cutoff = Math.min(1, 16_000 / sampleRate) * 0.94;
  const radius = 16;
  for (let outputIndex = 0; outputIndex < outputLength; outputIndex++) {
    const center = outputIndex * ratio;
    let weighted = 0;
    let weightTotal = 0;
    for (let inputIndex = Math.max(0, Math.ceil(center - radius)); inputIndex <= Math.min(samples.length - 1, Math.floor(center + radius)); inputIndex++) {
      const distance = inputIndex - center;
      const normalized = cutoff * distance;
      const sinc = Math.abs(normalized) < 1e-8 ? 1 : Math.sin(Math.PI * normalized) / (Math.PI * normalized);
      const windowRatio = distance / radius;
      const window = 0.42 + 0.5 * Math.cos(Math.PI * windowRatio) + 0.08 * Math.cos(2 * Math.PI * windowRatio);
      const weight = cutoff * sinc * window;
      weighted += samples[inputIndex] * weight;
      weightTotal += weight;
    }
    output[outputIndex] = weightTotal ? weighted / weightTotal : 0;
  }
  return output;
}

async function ensureFixture() {
  await mkdir(dataRoot, { recursive: true });
  try {
    await readFile(fixturePath);
    return;
  } catch { /* Fetch the public fixture once; only public test audio is stored. */ }
  if (offline) throw new Error('Offline verification requires a fixture already present under .data/echa-local-speech/.');
  const response = await fetch(fixtureUrl, { redirect: 'follow' });
  if (!response.ok) throw new Error(`Could not download public speech fixture (HTTP ${response.status}).`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > 5_000_000) throw new Error('Public speech fixture exceeded its size limit.');
  parsePcm16Wav(bytes);
  await writeFile(fixturePath, bytes, { flag: 'wx' }).catch(async error => {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST') return;
    throw error;
  });
}

if (!installOnly) await ensureFixture();
await mkdir(cachePath, { recursive: true });
env.cacheDir = cachePath;
env.allowRemoteModels = !offline;
env.allowLocalModels = true;
const modelSource = offline ? join(cachePath, modelId, modelRevision) : modelId;

const lastProgress = new Map();
const modelStarted = performance.now();
const recognizer = await pipeline('automatic-speech-recognition', modelSource, {
  ...(offline ? {} : { revision: modelRevision }),
  dtype: 'q8',
  device: 'cpu',
  progress_callback: info => {
    if (info.status === 'progress') {
      const percent = Math.floor(info.progress);
      const file = info.file ?? 'model';
      if (percent !== lastProgress.get(file) && percent % 10 === 0) {
        lastProgress.set(file, percent);
        if (!offline) process.stdout.write(`Local speech model download ${percent}%\n`);
      }
    }
  }
});
const modelLoadMs = Math.round(performance.now() - modelStarted);
if (installOnly) {
  console.log(`The pinned local Whisper model is installed and ready for ECHA's authenticated loopback model route. Model load: ${modelLoadMs} ms.`);
} else {
  const wav = parsePcm16Wav(await readFile(fixturePath));
  const audio = resampleTo16k(wav.samples, wav.sampleRate);
  const inferenceStarted = performance.now();
  const result = await recognizer(audio, { chunk_length_s: 30, stride_length_s: 5 });
  const inferenceMs = Math.round(performance.now() - inferenceStarted);
  const transcript = typeof result.text === 'string' ? normalizeTranscript(result.text) : '';
  if (!transcript.includes(expectedPhrase)) {
    throw new Error('Local Whisper inference completed, but the known public phrase was not recognized.');
  }
  console.log(`Local CPU Whisper inference passed${offline ? ' from cache with remote model loading disabled' : ''}. Model load: ${modelLoadMs} ms; inference: ${inferenceMs} ms. Transcript matched the expected phrase.`);
}
