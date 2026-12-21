import { resolve } from 'node:path';
import { KOKORO_REVISION, WHISPER_REVISION, kokoroAssets, whisperAssets, readVerifiedVoiceAsset } from '../src/voice-model-assets.js';

const cache = resolve('.data', 'echa-local-speech', 'transformers-cache', 'onnx-community');
const models = [
  { name: 'whisper', directory: process.env.ECHA_LOCAL_SPEECH_MODEL_DIRECTORY ?? resolve(cache, 'whisper-tiny.en', WHISPER_REVISION), assets: whisperAssets },
  { name: 'kokoro', directory: process.env.ECHA_LOCAL_SPEECH_OUTPUT_MODEL_DIRECTORY ?? resolve(cache, 'Kokoro-82M-v1.0-ONNX', KOKORO_REVISION), assets: kokoroAssets }
];
let failures = 0;
for (const model of models) {
  let verified = 0;
  for (const [path, asset] of model.assets) {
    try { await readVerifiedVoiceAsset(model.directory, path, asset); verified++; }
    catch { failures++; console.error(`${model.name}: ${path} unavailable or invalid`); }
  }
  console.log(`${model.name}: ${verified}/${model.assets.size} pinned assets verified`);
}
if (failures) process.exitCode = 1;
