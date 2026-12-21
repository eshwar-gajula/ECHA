import { parentPort } from 'node:worker_threads';
import { performance } from 'node:perf_hooks';
import { detectLocalVoiceActivity, resampleLocalSpeechAudio } from '../web/src/voice/audio.js';

if (!parentPort) throw new Error('VOICE_BENCHMARK_WORKER_REQUIRED');
const port = parentPort;
// Synthetic PCM exercises the production local audio pipeline without opening a microphone.
const audio = Float32Array.from({ length: 48_000 }, (_, i) =>
  i > 8_000 && i < 40_000 ? 0.12 * Math.sin(i * 2 * Math.PI * 220 / 48_000) : 0);
let stopping = false, count = 0, processingMs = 0;
port.on('message', (message: unknown) => { if (message === 'stop') stopping = true; });
function step() {
  if (stopping) { port.postMessage({ kind: 'done', count, processingMs }); port.close(); return; }
  const start = performance.now();
  const samples = resampleLocalSpeechAudio(audio, 48_000);
  const segments = detectLocalVoiceActivity(samples, 16_000);
  if (!segments.length) throw new Error('VOICE_BENCHMARK_INVALID_FIXTURE');
  processingMs += performance.now() - start;
  count++;
  if (count === 1) port.postMessage({ kind: 'started' });
  setImmediate(step);
}
step();
