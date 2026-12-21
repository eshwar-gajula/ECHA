import assert from 'node:assert/strict';
import test from 'node:test';
import { createWakeListener, isEchaWakePhrase, WAKE_FOLLOWUP_MS, type WakeListenerState } from '../src/voice/wake-listener';
import type { BeginMicrophoneCaptureOptions, LiveSpeechSegment, MicrophoneCaptureSession } from '../src/ui/local-microphone-capture';

const segment = (): LiveSpeechSegment => ({ samples: new Float32Array([.2, .3]), sampleRate: 16000, durationMs: 1 });
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
function fixture(transcribe: (samples: Float32Array) => Promise<{ text: string }>) {
  let captureOptions: BeginMicrophoneCaptureOptions | undefined, cancelled = 0, disposed = 0, ended = 0, wakes = 0;
  const states: WakeListenerState[] = [];
  const capture: MicrophoneCaptureSession = { active: true, cancel() { cancelled++; }, async stop() { throw new Error('Unexpected recording retrieval'); } };
  const listener = createWakeListener({ apiToken: 'fixture', onState: state => states.push(state), onWake: () => { wakes++; }, dependencies: {
    async capture(options) { captureOptions = options; return capture; },
    recognizer: () => ({ transcribeAudio: transcribe, cancel() {}, dispose() { disposed++; } }),
    beginCapture: () => true, endCapture: () => { ended++; }
  } });
  return { listener, states, get options() { return captureOptions!; }, get counts() { return { cancelled, disposed, ended, wakes }; } };
}

test('wake phrase matching requires a standalone phrase', () => {
  for (const value of ['Hey ECHA', 'hey, echa!', ' HEY ECHA. ']) assert.equal(isEchaWakePhrase(value), true);
  for (const value of ['hey', 'ECHA', 'hey ECHA delete files', 'say hey ECHA', 'hey echo', '']) assert.equal(isEchaWakePhrase(value), false);
});

test('listening checks locally, discards unrelated audio and stops on wake', async () => {
  const results = ['ordinary conversation', 'Hey ECHA!'];
  const f = fixture(async () => ({ text: results.shift()! }));
  await f.listener.start();
  assert.equal(f.options.maxDurationMs, 30_000);
  const first = segment(); f.options.onLiveSpeechSegment!(first); await tick();
  assert.deepEqual([...first.samples], [0, 0]);
  assert.equal(f.counts.wakes, 0);
  const second = segment(); f.options.onLiveSpeechSegment!(second); await tick();
  assert.deepEqual([...second.samples], [0, 0]);
  assert.deepEqual(f.counts, { cancelled: 1, disposed: 1, ended: 1, wakes: 1 });
  assert.equal(f.states.at(-1), 'detected');
  f.listener.dispose();
});

test('stopping cancels capture, zeroes queued and in-flight audio, and ignores late results', async () => {
  let complete!: (value: { text: string }) => void;
  const f = fixture(() => new Promise(resolve => { complete = resolve; }));
  await f.listener.start();
  const first = segment(), queued = segment();
  f.options.onLiveSpeechSegment!(first); f.options.onLiveSpeechSegment!(queued);
  f.listener.stop();
  assert.deepEqual([...first.samples], [0, 0]);
  assert.deepEqual([...queued.samples], [0, 0]);
  assert.equal(f.options.signal?.aborted, true);
  complete({ text: 'Hey ECHA' }); await tick();
  assert.deepEqual([...first.samples], [0, 0]);
  assert.equal(f.counts.wakes, 0);
  assert.equal(f.states.at(-1), 'idle');
  const late = segment(); f.options.onLiveSpeechSegment!(late);
  assert.deepEqual([...late.samples], [0, 0]);
});

test('unavailable detection and permission errors release capture ownership', async () => {
  const f = fixture(async () => ({ text: '' }));
  await f.listener.start(); f.options.onLiveSpeechUnavailable!();
  assert.equal(f.states.at(-1), 'error');
  assert.equal(f.counts.ended, 1);
  const states: WakeListenerState[] = []; let released = 0;
  const listener = createWakeListener({ apiToken: 'fixture', onState: state => states.push(state), onWake() {}, dependencies: {
    async capture() { throw new Error('Permission denied'); }, beginCapture: () => true, endCapture: () => { released++; }
  } });
  await listener.start();
  assert.equal(states.at(-1), 'error'); assert.equal(released, 1);
  listener.dispose();
});

test('a pending permission request is cancelled on disposal and late capture is stopped', async () => {
  let resolveCapture!: (value: MicrophoneCaptureSession) => void, stopped = 0, released = 0;
  const states: WakeListenerState[] = [];
  const listener = createWakeListener({ apiToken: 'fixture', onState: state => states.push(state), onWake() {}, dependencies: {
    capture: () => new Promise(resolve => { resolveCapture = resolve; }), beginCapture: () => true, endCapture: () => { released++; }
  } });
  const pending = listener.start(); listener.dispose();
  resolveCapture({ active: true, cancel() { stopped++; }, async stop() { throw new Error(); } });
  await pending;
  assert.equal(stopped, 1); assert.equal(released, 1); assert.equal(states.at(-1), 'idle');
});

test('consented follow-up releases wake capture first, transcribes once, and clears audio', async () => {
  const captures: BeginMicrophoneCaptureOptions[] = [], states: WakeListenerState[] = [], transcripts: string[] = [];
  const audio = segment().samples;
  let owned = false, stopped = 0, calls = 0;
  const listener = createWakeListener({ apiToken: 'fixture', onState: state => states.push(state), onWake() {},
    onTranscript: text => transcripts.push(text), dependencies: {
      beginCapture() { assert.equal(owned, false); owned = true; return true; },
      endCapture() { owned = false; },
      async capture(options) {
        captures.push(options);
        return { active: true, cancel() {}, async stop() { stopped++; return { samples: audio, sampleRate: 16000, durationMs: 1 }; } };
      },
      recognizer: () => ({ async transcribeAudio() { return { text: ++calls === 1 ? 'Hey ECHA' : 'Review the report' }; },
        cancel() {}, dispose() {} })
    } });
  await listener.start(true);
  captures[0]!.onLiveSpeechSegment!(segment()); await tick();
  assert.equal(captures.length, 2);
  assert.equal(captures[1]!.maxDurationMs, WAKE_FOLLOWUP_MS);
  const tail = segment(); captures[1]!.onLiveSpeechSegment!(tail); await tick();
  assert.equal(stopped, 1);
  assert.deepEqual(transcripts, ['Review the report']);
  assert.deepEqual([...audio], [0, 0]);
  assert.deepEqual([...tail.samples], [0, 0]);
  assert.equal(owned, false);
  assert.equal(states.at(-1), 'ready');
  const late = segment(); captures[1]!.onLiveSpeechSegment!(late);
  assert.deepEqual([...late.samples], [0, 0]);
  assert.equal(transcripts.length, 1);
  listener.dispose();
});

test('stopping during follow-up transcription prevents a late draft and clears samples', async () => {
  const captures: BeginMicrophoneCaptureOptions[] = [], transcripts: string[] = [];
  const audio = segment().samples;
  let resolveResult!: (value: { text: string }) => void, calls = 0;
  const listener = createWakeListener({ apiToken: 'fixture', onState() {}, onWake() {},
    onTranscript: text => transcripts.push(text), dependencies: {
      beginCapture: () => true, endCapture() {},
      async capture(options) {
        captures.push(options);
        return { active: true, cancel() {}, async stop() { return { samples: audio, sampleRate: 16000, durationMs: 1 }; } };
      },
      recognizer: () => ({ async transcribeAudio() {
        if (++calls === 1) return { text: 'Hey ECHA' };
        return new Promise(resolve => { resolveResult = resolve; });
      }, cancel() {}, dispose() {} })
    } });
  await listener.start(true);
  captures[0]!.onLiveSpeechSegment!(segment()); await tick();
  captures[1]!.onLiveSpeechSegment!(segment()); await tick();
  listener.stop();
  assert.equal(captures[1]!.signal?.aborted, true);
  resolveResult({ text: 'Late transcript' }); await tick();
  assert.deepEqual(transcripts, []);
  assert.deepEqual([...audio], [0, 0]);
  listener.dispose();
});

test('wake-only remains the default and a stop in the wake callback prevents follow-up', async () => {
  const captures: BeginMicrophoneCaptureOptions[] = [];
  const listener = createWakeListener({ apiToken: 'fixture', onState() {}, onWake() { listener.stop(); },
    onTranscript() { throw new Error('Unexpected transcript'); }, dependencies: {
      beginCapture: () => true, endCapture() {},
      async capture(options) { captures.push(options); return { active: true, cancel() {}, async stop() { throw new Error(); } }; },
      recognizer: () => ({ async transcribeAudio() { return { text: 'Hey ECHA' }; }, cancel() {}, dispose() {} })
    } });
  await listener.start(true);
  captures[0]!.onLiveSpeechSegment!(segment()); await tick();
  assert.equal(captures.length, 1);
  await listener.start();
  captures[1]!.onLiveSpeechSegment!(segment()); await tick();
  assert.equal(captures.length, 2);
  listener.dispose();
});
