import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectLocalVoiceActivity, LOCAL_SPEECH_SAMPLE_RATE, resampleLocalSpeechAudio, segmentLocalSpeech } from '../src/voice/audio.js';
import { createLocalSpeechRecognizer } from '../src/voice/local-speech.js';
import type { LocalSpeechWorkerPort, LocalSpeechWorkerRequest, LocalSpeechWorkerResponse } from '../src/voice/protocol.js';

class FakeWorker implements LocalSpeechWorkerPort {
  onmessage: LocalSpeechWorkerPort['onmessage'] = null;
  onerror: LocalSpeechWorkerPort['onerror'] = null;
  onmessageerror: LocalSpeechWorkerPort['onmessageerror'] = null;
  readonly messages: Array<{ message: LocalSpeechWorkerRequest; transfer: Transferable[] }> = [];
  terminated = false;
  postMessage(message: LocalSpeechWorkerRequest, transfer: Transferable[] = []) {
    this.messages.push({ message, transfer });
  }
  terminate() { this.terminated = true; }
  emit(message: LocalSpeechWorkerResponse) {
    this.onmessage?.({ data: message } as MessageEvent<LocalSpeechWorkerResponse>);
  }
}

function speechSamples(sampleRate = LOCAL_SPEECH_SAMPLE_RATE, seconds = 0.5): Float32Array {
  return new Float32Array(sampleRate * seconds).fill(0.05);
}

function voiceTone(sampleRate: number, durationMs: number, amplitude = 0.2): Float32Array {
  const samples = new Float32Array(Math.round(sampleRate * durationMs / 1_000));
  for (let index = 0; index < samples.length; index++) samples[index] = Math.sin(2 * Math.PI * 210 * index / sampleRate) * amplitude;
  return samples;
}

function appendSamples(...parts: Float32Array[]): Float32Array {
  const result = new Float32Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.length; }
  return result;
}

test('local voice activity segments voiced regions, trims long silence, and ignores short noise', () => {
  const sampleRate = LOCAL_SPEECH_SAMPLE_RATE;
  const samples = appendSamples(
    new Float32Array(sampleRate * 0.5),
    voiceTone(sampleRate, 500),
    new Float32Array(sampleRate * 7),
    voiceTone(sampleRate, 600),
    new Float32Array(sampleRate * 0.4)
  );
  const segments = detectLocalVoiceActivity(samples, sampleRate);
  assert.equal(segments.length, 2);
  assert.ok(segments[0]!.startSample < sampleRate * 0.5, 'Pre-roll preserves the start of the first phrase.');
  assert.ok(segments[0]!.endSample > sampleRate, 'Post-roll preserves the end of the first phrase.');
  assert.ok(segments[1]!.startSample > sampleRate * 7.5, 'Long pauses separate speech regions while shorter sentence pauses keep context.');
  assert.ok(segments[1]!.endSample < samples.length, 'Trailing silence is trimmed.');
  assert.deepEqual(detectLocalVoiceActivity(new Float32Array(sampleRate), sampleRate), []);
  assert.deepEqual(detectLocalVoiceActivity(voiceTone(sampleRate, 60), sampleRate), [], 'Clicks shorter than the speech minimum are discarded.');
  const quietMiss = segmentLocalSpeech(appendSamples(voiceTone(sampleRate, 100, 0.009), new Float32Array(sampleRate * 0.7)), sampleRate);
  assert.equal(quietMiss.usedFallback, true, 'A very quiet short phrase uses the bounded full-recording local fallback.');
  assert.deepEqual(quietMiss.segments, [{ startSample: 0, endSample: sampleRate * 0.8 }]);
  assert.deepEqual(segmentLocalSpeech(new Float32Array(sampleRate), sampleRate), { segments: [], usedFallback: false },
    'True silence does not trigger fallback inference.');
});

test('local voice activity rejects malformed audio and bounds configurable frame settings', () => {
  assert.throws(() => detectLocalVoiceActivity(new Float32Array(1), 7_999), /INVALID_AUDIO/);
  const invalid = speechSamples();
  invalid[4] = Number.NaN;
  assert.throws(() => detectLocalVoiceActivity(invalid, LOCAL_SPEECH_SAMPLE_RATE), /INVALID_AUDIO/);
  const samples = appendSamples(new Float32Array(LOCAL_SPEECH_SAMPLE_RATE * 0.3), voiceTone(LOCAL_SPEECH_SAMPLE_RATE, 400));
  const segments = detectLocalVoiceActivity(samples, LOCAL_SPEECH_SAMPLE_RATE, { frameMs: 1, silenceHangoverMs: 10, maxSegments: 0 });
  assert.ok(segments.length <= 1, 'Invalid knobs are clamped to bounded safe values.');
});

test('Whisper input resamples mono device audio to 16 kHz without changing a 16 kHz buffer', () => {
  const direct = speechSamples(LOCAL_SPEECH_SAMPLE_RATE);
  const sameRate = resampleLocalSpeechAudio(direct, LOCAL_SPEECH_SAMPLE_RATE);
  assert.deepEqual(sameRate, direct);
  assert.notEqual(sameRate, direct);

  const source = speechSamples(48_000);
  const converted = resampleLocalSpeechAudio(source, 48_000);
  assert.equal(converted.length, LOCAL_SPEECH_SAMPLE_RATE / 2);
  assert.ok(converted.every(value => Number.isFinite(value) && Math.abs(value - 0.05) < 0.002));
});

test('rate-scaled resampling preserves speech-band tones and rejects above-Nyquist aliases', () => {
  const rms = (rate: number, frequency: number) => {
    const source = Float32Array.from({ length: rate / 2 }, (_, i) => 0.5 * Math.sin(2 * Math.PI * frequency * i / rate));
    const output = resampleLocalSpeechAudio(source, rate);
    assert.equal(output.length, 8_000);
    let energy = 0;
    // Exclude filter startup and end transients from the measurement.
    for (let i = 512; i < output.length - 512; i++) energy += output[i]! ** 2;
    return Math.sqrt(energy / (output.length - 1024));
  };
  for (const rate of [22_050, 44_100, 48_000, 96_000]) {
    for (const frequency of [1_000, 6_000]) {
      const level = rms(rate, frequency);
      assert.ok(Math.abs(level - Math.SQRT1_2 * 0.5) < 0.005, `${rate} Hz input preserves ${frequency} Hz`);
    }
    assert.ok(rms(rate, 9_000) < 0.001, `${rate} Hz input suppresses the 9 kHz alias`);
  }
});

test('resampler rejects invalid rates, non-finite buffers, and recordings outside the bounded duration', () => {
  assert.throws(() => resampleLocalSpeechAudio(speechSamples(), 7_999), /INVALID_AUDIO/);
  const invalid = speechSamples();
  invalid[3] = Number.NaN;
  assert.throws(() => resampleLocalSpeechAudio(invalid, 16_000), /INVALID_AUDIO/);
  assert.throws(() => resampleLocalSpeechAudio(speechSamples(16_000, 0.1), 16_000), /INVALID_AUDIO_LENGTH/);
  assert.throws(() => resampleLocalSpeechAudio(speechSamples(16_000, 61), 16_000), /INVALID_AUDIO_LENGTH/);
});

test('recognizer transfers only a copied in-memory PCM buffer, reports model progress, and returns the worker transcript', async () => {
  const worker = new FakeWorker();
  const progress: string[] = [];
  const recognizer = createLocalSpeechRecognizer({ workerFactory: () => worker, onProgress: item => progress.push(item.stage) });
  const original = speechSamples(48_000);
  const pending = recognizer.transcribeAudio(original, 48_000);
  assert.equal(worker.messages.length, 1);
  const request = worker.messages[0]!.message;
  assert.equal(request.type, 'transcribe');
  if (request.type !== 'transcribe') throw new Error('Expected transcription request.');
  assert.ok(request.samples instanceof ArrayBuffer);
  assert.equal(request.sampleRate, 48_000);
  assert.deepEqual(new Float32Array(request.samples), original);
  assert.equal(worker.messages[0]!.transfer[0], request.samples);
  assert.equal(Object.hasOwn(request, 'url'), false);
  assert.equal(Object.hasOwn(request, 'blob'), false);

  worker.emit({ type: 'progress', requestId: request.requestId, stage: 'model-downloading', progress: 35, loaded: 1, total: 3 });
  worker.emit({ type: 'progress', requestId: request.requestId, stage: 'model-ready' });
  worker.emit({ type: 'progress', requestId: request.requestId, stage: 'transcribing' });
  worker.emit({ type: 'result', requestId: request.requestId, text: '  open the project  ' });
  assert.deepEqual(await pending, { text: 'open the project' });
  assert.deepEqual(progress, ['model-downloading', 'model-ready', 'transcribing']);
  assert.equal(worker.terminated, false);
  recognizer.dispose();
  assert.equal(worker.terminated, true);
});

test('abort terminates in-flight local inference and a later request receives a fresh worker', async () => {
  const firstWorker = new FakeWorker();
  const secondWorker = new FakeWorker();
  const workers = [firstWorker, secondWorker];
  const recognizer = createLocalSpeechRecognizer({ workerFactory: () => workers.shift()! });
  const controller = new AbortController();
  const pending = recognizer.transcribeAudio(speechSamples(), LOCAL_SPEECH_SAMPLE_RATE, controller.signal);
  controller.abort();
  await assert.rejects(pending, error => error instanceof Error && error.name === 'AbortError');
  assert.equal(firstWorker.terminated, true);
  assert.equal(firstWorker.messages[1]?.message.type, 'cancel');

  const retry = recognizer.transcribeAudio(speechSamples(), LOCAL_SPEECH_SAMPLE_RATE);
  const request = secondWorker.messages[0]!.message;
  assert.equal(request.type, 'transcribe');
  if (request.type !== 'transcribe') throw new Error('Expected transcription request.');
  secondWorker.emit({ type: 'result', requestId: request.requestId, text: ' local result ' });
  assert.deepEqual(await retry, { text: 'local result' });
  assert.equal(secondWorker.terminated, false);
  recognizer.dispose();
  assert.equal(secondWorker.terminated, true);
});

test('stalled transcription terminates the worker and permits a fresh local retry', async () => {
  const stalled = new FakeWorker(), retry = new FakeWorker();
  const workers = [stalled, retry];
  const recognizer = createLocalSpeechRecognizer({ timeoutMs: 20, workerFactory: () => workers.shift()! });
  await assert.rejects(recognizer.transcribeAudio(speechSamples(), 16_000), /timed out/i);
  assert.equal(stalled.terminated, true);
  const pending = recognizer.transcribeAudio(speechSamples(), 16_000);
  const request = retry.messages[0]!.message;
  if (request.type !== 'transcribe') throw new Error('Expected transcription request.');
  stalled.emit({ type: 'result', requestId: request.requestId, text: 'stale result' });
  retry.emit({ type: 'result', requestId: request.requestId, text: 'new result' });
  assert.deepEqual(await pending, { text: 'new result' });
  recognizer.dispose();
});

test('cancelling a timed transcription clears the old deadline before a new turn', async () => {
  const old = new FakeWorker(), current = new FakeWorker();
  const workers = [old, current];
  const recognizer = createLocalSpeechRecognizer({ timeoutMs: 50, workerFactory: () => workers.shift()! });
  const controller = new AbortController();
  const first = recognizer.transcribeAudio(speechSamples(), 16_000, controller.signal);
  controller.abort();
  await assert.rejects(first, { name: 'AbortError' });
  const second = recognizer.transcribeAudio(speechSamples(), 16_000);
  const request = current.messages[0]!.message;
  if (request.type !== 'transcribe') throw new Error('Expected transcription request.');
  current.emit({ type: 'result', requestId: request.requestId, text: 'current' });
  assert.deepEqual(await second, { text: 'current' });
  await new Promise(resolve => setTimeout(resolve, 70));
  assert.equal(current.terminated, false);
  recognizer.dispose();
});

test('malformed and oversized worker transcripts are rejected and the worker is terminated', async () => {
  for (const text of ['x'.repeat(16_001), 'embedded\0null', null as unknown as string]) {
    const worker = new FakeWorker();
    const recognizer = createLocalSpeechRecognizer({ workerFactory: () => worker });
    const pending = recognizer.transcribeAudio(speechSamples(), 16_000);
    const request = worker.messages[0]!.message;
    if (request.type !== 'transcribe') throw new Error('Expected transcription request.');
    worker.emit({ type: 'result', requestId: request.requestId, text });
    await assert.rejects(pending, /transcription failed/i);
    assert.equal(worker.terminated, true);
    recognizer.dispose();
  }
});

test('late errors from a cancelled transcription cannot terminate the next turn', async () => {
  const old = new FakeWorker(), current = new FakeWorker();
  const workers = [old, current];
  const recognizer = createLocalSpeechRecognizer({ workerFactory: () => workers.shift()! });
  const controller = new AbortController();
  const first = recognizer.transcribeAudio(speechSamples(), 16_000, controller.signal);
  controller.abort();
  await assert.rejects(first, { name: 'AbortError' });
  const second = recognizer.transcribeAudio(speechSamples(), 16_000);
  old.onerror?.({} as ErrorEvent);
  old.onmessageerror?.({} as MessageEvent);
  old.emit({ type: 'result', requestId: 'speech-2', text: 'stale' });
  assert.equal(current.terminated, false);
  const request = current.messages[0]!.message;
  if (request.type !== 'transcribe') throw new Error('Expected transcription request.');
  current.emit({ type: 'result', requestId: request.requestId, text: 'current turn' });
  assert.deepEqual(await second, { text: 'current turn' });
  recognizer.dispose();
});

test('worker startup failures reject safely and allow a later retry', async () => {
  const worker = new FakeWorker();
  let starts = 0;
  const recognizer = createLocalSpeechRecognizer({ workerFactory: () => {
    if (++starts === 1) throw new Error('private browser detail');
    return worker;
  } });
  await assert.rejects(recognizer.transcribeAudio(speechSamples(), 16_000), /local speech model could not be loaded/i);
  const retry = recognizer.transcribeAudio(speechSamples(), 16_000);
  const request = worker.messages[0]!.message;
  if (request.type !== 'transcribe') throw new Error('Expected transcription request.');
  worker.emit({ type: 'result', requestId: request.requestId, text: 'retry succeeded' });
  assert.deepEqual(await retry, { text: 'retry succeeded' });
  recognizer.dispose();
});

test('recognizer bounds inputs, rejects overlapping runs, and maps worker errors without leaking internals', async () => {
  const worker = new FakeWorker();
  const recognizer = createLocalSpeechRecognizer({ workerFactory: () => worker });
  await assert.rejects(recognizer.transcribeAudio(speechSamples(16_000, 61), 16_000), /between 0.25 and 60 seconds/);
  await assert.rejects(recognizer.transcribeAudio(speechSamples(16_000, 0.1), 16_000), /between 0.25 and 60 seconds/);

  const pending = recognizer.transcribeAudio(speechSamples(), 16_000);
  await assert.rejects(recognizer.transcribeAudio(speechSamples(), 16_000), /already processing/);
  const request = worker.messages[0]!.message;
  if (request.type !== 'transcribe') throw new Error('Expected transcription request.');
  worker.emit({ type: 'error', requestId: request.requestId, code: 'MODEL_UNAVAILABLE' });
  await assert.rejects(pending, /local speech model could not be loaded/i);
  recognizer.dispose();
});
