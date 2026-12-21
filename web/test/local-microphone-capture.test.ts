import assert from 'node:assert/strict';
import { test } from 'node:test';
import { beginMicrophoneCapture, MicrophoneCaptureError, type LiveSpeechMonitorCallbacks, type LiveSpeechSegment } from '../src/ui/local-microphone-capture.js';

class FakeTrack extends EventTarget {
  stops = 0;
  echoCancellation: boolean | string | undefined;
  constructor(private readonly order: string[] = []) { super(); }
  getSettings() { return { echoCancellation: this.echoCancellation }; }
  stop() { this.stops++; this.order.push('track-stop'); this.dispatchEvent(new Event('ended')); }
  disconnect() { this.dispatchEvent(new Event('ended')); }
}

test('capture reports applied echo cancellation conservatively before live speech starts', async () => {
  for (const [setting, expected] of [[true, true], ['all', true], ['remote-only', false], [false, false], [undefined, false]] as const) {
    const env = harness({ liveMonitor: true });
    env.track.echoCancellation = setting;
    const observed: boolean[] = [];
    const session = await beginMicrophoneCapture({ platform: env.platform,
      onEchoCancellation: enabled => observed.push(enabled),
      onSpeechStart: () => assert.deepEqual(observed, [expected])
    });
    env.monitor?.emitSpeechStart();
    assert.deepEqual(observed, [expected]);
    session.cancel();
  }
});

class FakeStream {
  constructor(readonly tracks: FakeTrack[]) {}
  getTracks() { return this.tracks; }
  getAudioTracks() { return this.tracks; }
  getVideoTracks() { return []; }
}

class FakeRecorder extends EventTarget {
  state: RecordingState = 'inactive';
  startArguments: number | undefined;
  finalChunk: Blob | null = null;
  constructor(private readonly order: string[] = []) { super(); }
  start(timeslice?: number) { this.order.push('recorder-start'); this.state = 'recording'; this.startArguments = timeslice; }
  stop() {
    if (this.state === 'inactive') return;
    this.order.push('recorder-stop');
    if (this.finalChunk) this.emitChunk(this.finalChunk);
    this.state = 'inactive';
    this.dispatchEvent(new Event('stop'));
  }
  emitChunk(blob: Blob) {
    const event = new Event('dataavailable') as BlobEvent;
    Object.defineProperty(event, 'data', { value: blob });
    this.dispatchEvent(event);
  }
  fail() { this.dispatchEvent(new Event('error')); }
}

class FakeLiveSpeechMonitor {
  cancelled = false;
  attached = false;
  flushes = 0;
  constructor(
    private readonly callbacks: LiveSpeechMonitorCallbacks,
    private readonly order: string[],
    private readonly attachResult = true,
    private readonly flushSegment?: LiveSpeechSegment,
    private readonly flushGate?: Promise<void>
  ) {}
  async attach(_stream: MediaStream) { this.order.push('monitor-attach'); this.attached = this.attachResult; return this.attachResult; }
  async flush() {
    this.order.push('monitor-flush');
    this.flushes++;
    await this.flushGate;
    if (this.flushSegment) this.callbacks.onSegment(this.flushSegment);
  }
  cancel() { if (this.cancelled) return; this.cancelled = true; this.order.push('monitor-cancel'); }
  emitSpeechStart() { this.callbacks.onSpeechStart(); }
  emitLevel(level: number) { this.callbacks.onLevel?.(level); }
  emitSegment(segment: LiveSpeechSegment) { this.callbacks.onSegment(segment); }
}

test('local input levels reach the UI independently of speech transcription and stop after cancellation', async () => {
  const env = harness({ liveMonitor: true });
  const levels: number[] = [];
  const session = await beginMicrophoneCapture({ platform: env.platform, onAudioLevel: level => levels.push(level) });
  env.monitor?.emitLevel(0.12);
  assert.deepEqual(levels, [0.12]);
  session.cancel();
  env.monitor?.emitLevel(0.9);
  assert.deepEqual(levels, [0.12], 'late messages cannot update a cancelled capture');
  assert.equal(env.monitor?.cancelled, true);
});

class FakeAudioContext {
  closed = false;
  decodedBytes = -1;
  constructor(private readonly buffer: AudioBuffer, private readonly decode?: () => Promise<AudioBuffer>) {}
  async decodeAudioData(data: ArrayBuffer) { this.decodedBytes = data.byteLength; return this.decode ? await this.decode() : this.buffer; }
  async close() { this.closed = true; }
}

function audioBuffer(channels: number[][], sampleRate = 16_000) {
  const typedChannels = channels.map(values => Float32Array.from(values));
  return {
    duration: typedChannels[0]!.length / sampleRate,
    length: typedChannels[0]!.length,
    numberOfChannels: typedChannels.length,
    sampleRate,
    getChannelData(channel: number) { return typedChannels[channel]!; }
  } as unknown as AudioBuffer;
}

function harness(options: {
  permissionError?: Error;
  decoded?: AudioBuffer;
  decode?: () => Promise<AudioBuffer>;
  liveMonitor?: boolean;
  attachResult?: boolean;
  flushSegment?: LiveSpeechSegment;
  flushGate?: Promise<void>;
} = {}) {
  const order: string[] = [];
  const track = new FakeTrack(order);
  const stream = new FakeStream([track]);
  const recorder = new FakeRecorder(order);
  const context = new FakeAudioContext(options.decoded ?? audioBuffer([[0.2, 0.4], [0.6, 0.8]]), options.decode);
  let requestedConstraints: MediaStreamConstraints | undefined;
  let requestedSpeechPauseMs: number | undefined;
  let timerCallback: (() => void) | null = null;
  let monitor: FakeLiveSpeechMonitor | null = null;
  const platform = {
    mediaDevices: {
      async getUserMedia(constraints: MediaStreamConstraints) {
        order.push('permission');
        requestedConstraints = constraints;
        if (options.permissionError) throw options.permissionError;
        return stream as unknown as MediaStream;
      }
    },
    createRecorder() { return recorder as never; },
    createAudioContext() { return context as never; },
    prepareLiveSpeechMonitor(callbacks: LiveSpeechMonitorCallbacks, speechPauseMs?: number) {
      order.push('monitor-prepare');
      requestedSpeechPauseMs = speechPauseMs;
      if (!options.liveMonitor) return null;
      monitor = new FakeLiveSpeechMonitor(callbacks, order, options.attachResult, options.flushSegment, options.flushGate);
      return monitor;
    },
    setTimeout(callback: () => void) { timerCallback = callback; return 1 as ReturnType<typeof setTimeout>; },
    clearTimeout() { timerCallback = null; }
  };
  return {
    track, stream, recorder, context, platform, order,
    get monitor() { return monitor; },
    get requestedConstraints() { return requestedConstraints; },
    get requestedSpeechPauseMs() { return requestedSpeechPauseMs; },
    fireDurationLimit() { const callback = timerCallback; timerCallback = null; callback?.(); }
  };
}

test('passes the chosen spoken-turn pause to the live monitor', async () => {
  const env = harness({ liveMonitor: true });
  const session = await beginMicrophoneCapture({ platform: env.platform, speechPauseMs: 2_500 });
  assert.equal(env.requestedSpeechPauseMs, 2_500);
  session.cancel();
});

test('selected microphone is requested using an exact device constraint', async () => {
  const env = harness();
  const session = await beginMicrophoneCapture({ platform: env.platform, deviceId: 'selected-mic' });
  assert.deepEqual((env.requestedConstraints?.audio as MediaTrackConstraints).deviceId, { exact: 'selected-mic' });
  session.cancel();
});

test('permission failure never starts a recorder or retains audio', async () => {
  const denied = new Error('permission denied'); denied.name = 'NotAllowedError';
  const env = harness({ permissionError: denied });
  await assert.rejects(beginMicrophoneCapture({ platform: env.platform }), error =>
    error instanceof MicrophoneCaptureError && error.code === 'PERMISSION_DENIED');
  assert.equal(env.requestedConstraints?.video, false);
});

test('unavailable, busy and security-restricted microphones have distinct recovery codes', async t => {
  for (const [name, code] of [
    ['NotFoundError', 'DEVICE_UNAVAILABLE'], ['OverconstrainedError', 'DEVICE_UNAVAILABLE'],
    ['NotReadableError', 'DEVICE_BUSY'], ['AbortError', 'DEVICE_BUSY'], ['SecurityError', 'PERMISSION_DENIED']
  ] as const) await t.test(name, async () => {
    const error = new Error('private browser detail'); error.name = name;
    const env = harness({ permissionError: error });
    await assert.rejects(beginMicrophoneCapture({ platform: env.platform, deviceId: 'selected-mic' }), failure =>
      failure instanceof MicrophoneCaptureError && failure.code === code && !failure.message.includes('private browser detail'));
    assert.ok(!env.order.includes('recorder-start'));
  });
});

test('recording requests browser processing controls, decodes mono samples locally, and stops tracks', async () => {
  const env = harness();
  const session = await beginMicrophoneCapture({ platform: env.platform });
  const audio = env.requestedConstraints?.audio as MediaTrackConstraints;
  assert.equal(audio.echoCancellation, true);
  assert.equal(audio.noiseSuppression, true);
  assert.equal(audio.autoGainControl, true);
  assert.equal(env.recorder.startArguments, 250);
  env.recorder.finalChunk = new Blob([new Uint8Array([1, 2, 3])]);
  const result = await session.stop();
  assert.ok(Math.abs(result.samples[0]! - 0.4) < 0.000001);
  assert.ok(Math.abs(result.samples[1]! - 0.6) < 0.000001);
  assert.equal(result.sampleRate, 16_000);
  assert.equal(result.durationMs, 0.125);
  assert.equal(env.track.stops, 1);
  assert.equal(env.context.decodedBytes, 3);
  assert.equal(env.context.closed, true);
  assert.equal(session.active, false);
});

test('prepares live speech during the activation and forwards validated segments and the buffered tail', async () => {
  const liveSegment: LiveSpeechSegment = { samples: new Float32Array(4_000).fill(0.1), sampleRate: 16_000, durationMs: 250 };
  const env = harness({ liveMonitor: true, flushSegment: liveSegment });
  const received: LiveSpeechSegment[] = [];
  let speechStarts = 0;
  const session = await beginMicrophoneCapture({
    platform: env.platform,
    onSpeechStart: () => { speechStarts++; },
    onLiveSpeechSegment: segment => received.push(segment)
  });
  assert.ok(env.order.indexOf('monitor-prepare') < env.order.indexOf('permission'));
  assert.ok(env.order.indexOf('permission') < env.order.indexOf('recorder-start'));
  assert.equal(env.monitor?.attached, true);
  env.monitor?.emitSpeechStart();
  const streamed: LiveSpeechSegment = { samples: new Float32Array(4_000).fill(0.2), sampleRate: 16_000, durationMs: 250 };
  env.monitor?.emitSegment(streamed);
  env.recorder.finalChunk = new Blob([new Uint8Array([1, 2, 3])]);
  const result = await session.stop();
  assert.equal(speechStarts, 1);
  assert.deepEqual(received, [streamed, liveSegment]);
  assert.equal(result.sampleRate, 16_000);
  assert.ok(env.order.indexOf('monitor-flush') < env.order.indexOf('recorder-stop'));
  assert.ok(env.order.indexOf('recorder-stop') < env.order.indexOf('track-stop'));
  assert.equal(env.monitor?.flushes, 1);
});

test('Stop releases the microphone immediately while a worklet flush is pending', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const tail: LiveSpeechSegment = { samples: new Float32Array(4_000).fill(0.1), sampleRate: 16_000, durationMs: 250 };
  const env = harness({ liveMonitor: true, flushGate: gate, flushSegment: tail });
  const received: LiveSpeechSegment[] = [];
  const session = await beginMicrophoneCapture({ platform: env.platform, onLiveSpeechSegment: segment => received.push(segment) });
  env.recorder.finalChunk = new Blob(['audio']);
  const stopping = session.stop();
  assert.equal(env.track.stops, 1);
  assert.equal(env.recorder.state, 'inactive');
  assert.deepEqual(received, []);
  assert.equal(env.context.decodedBytes, -1);
  release();
  const audio = await stopping;
  assert.deepEqual(received, [tail]);
  assert.equal(audio.sampleRate, 16_000);
  assert.equal(env.track.stops, 1);
});

test('Stop waits for the asynchronous final recorder data even after its state becomes inactive', async () => {
  const env = harness();
  let finishRecorder!: () => void;
  env.recorder.stop = () => {
    env.recorder.state = 'inactive';
    finishRecorder = () => {
      env.recorder.emitChunk(new Blob(['final audio']));
      env.recorder.dispatchEvent(new Event('stop'));
    };
  };
  const session = await beginMicrophoneCapture({ platform: env.platform });
  const stopping = session.stop();
  assert.equal(env.track.stops, 1);
  await Promise.resolve();
  assert.equal(env.context.decodedBytes, -1);
  finishRecorder();
  assert.equal((await stopping).sampleRate, 16_000);
  assert.equal(env.context.decodedBytes, 11);
});

test('recorder stop failure releases tracks and discards the recording', async () => {
  const env = harness();
  env.recorder.stop = () => { throw new Error('private browser detail'); };
  const session = await beginMicrophoneCapture({ platform: env.platform });
  await assert.rejects(session.stop(), error => error instanceof MicrophoneCaptureError &&
    error.code === 'CAPTURE_FAILED' && !error.message.includes('private browser detail'));
  assert.equal(env.track.stops, 1);
  assert.equal(env.context.decodedBytes, -1);
});

test('a recorder that omits its stop event times out after releasing the microphone', async () => {
  const env = harness();
  env.recorder.stop = () => { env.recorder.state = 'inactive'; };
  const session = await beginMicrophoneCapture({ platform: env.platform });
  const stopping = session.stop();
  assert.equal(env.track.stops, 1);
  env.fireDurationLimit(); // The fixture exposes the most recently scheduled timer.
  await assert.rejects(stopping, error => error instanceof MicrophoneCaptureError && error.code === 'CAPTURE_FAILED');
  assert.equal(env.context.decodedBytes, -1);
});

test('unavailable live worklet falls back to the ordinary local recording and transcription path', async () => {
  const env = harness({ liveMonitor: true, attachResult: false });
  let unavailable = 0;
  const session = await beginMicrophoneCapture({ platform: env.platform, onLiveSpeechUnavailable: () => { unavailable++; } });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(unavailable, 1);
  assert.equal(env.monitor?.cancelled, true);
  env.recorder.finalChunk = new Blob([new Uint8Array([7])]);
  const audio = await session.stop();
  assert.equal(audio.sampleRate, 16_000);
  assert.equal(env.recorder.state, 'inactive');
});

test('invalid live PCM is zeroed, disables the preview path, and preserves final local capture', async () => {
  const env = harness({ liveMonitor: true });
  const received: LiveSpeechSegment[] = [];
  let unavailable = 0;
  const session = await beginMicrophoneCapture({
    platform: env.platform,
    onLiveSpeechSegment: segment => received.push(segment),
    onLiveSpeechUnavailable: () => { unavailable++; }
  });
  const invalid: LiveSpeechSegment = { samples: new Float32Array(4_000).fill(Number.NaN), sampleRate: 16_000, durationMs: 250 };
  env.monitor?.emitSegment(invalid);
  assert.deepEqual([...invalid.samples], new Array(4_000).fill(0));
  assert.equal(env.monitor?.cancelled, true);
  assert.equal(unavailable, 1);
  assert.deepEqual(received, []);
  env.recorder.finalChunk = new Blob([new Uint8Array([9])]);
  assert.equal((await session.stop()).sampleRate, 16_000);
});

test('live PCM is zeroed when the caller has no preview consumer', async () => {
  const env = harness({ liveMonitor: true });
  const session = await beginMicrophoneCapture({ platform: env.platform });
  const unclaimed: LiveSpeechSegment = { samples: new Float32Array(4_000).fill(0.1), sampleRate: 16_000, durationMs: 250 };
  env.monitor?.emitSegment(unclaimed);
  assert.deepEqual([...unclaimed.samples], new Array(4_000).fill(0));
  env.recorder.finalChunk = new Blob([new Uint8Array([8])]);
  assert.equal((await session.stop()).sampleRate, 16_000);
});

test('duration, size, and device failures cancel prepared live speech buffers', async t => {
  await t.test('duration limit', async () => {
    const env = harness({ liveMonitor: true });
    const session = await beginMicrophoneCapture({ platform: env.platform, maxDurationMs: 1_000 });
    env.fireDurationLimit();
    assert.equal(env.monitor?.cancelled, true);
    await assert.rejects(session.stop(), error => error instanceof MicrophoneCaptureError && error.code === 'MAX_DURATION');
  });
  await t.test('size limit', async () => {
    const env = harness({ liveMonitor: true });
    const session = await beginMicrophoneCapture({ platform: env.platform, maxBytes: 1_024 });
    env.recorder.emitChunk(new Blob([new Uint8Array(1_025)]));
    assert.equal(env.monitor?.cancelled, true);
    await assert.rejects(session.stop(), error => error instanceof MicrophoneCaptureError && error.code === 'MAX_SIZE');
  });
  await t.test('device disconnect', async () => {
    const env = harness({ liveMonitor: true });
    const session = await beginMicrophoneCapture({ platform: env.platform });
    env.track.disconnect();
    assert.equal(env.monitor?.cancelled, true);
    await assert.rejects(session.stop(), error => error instanceof MicrophoneCaptureError && error.code === 'DEVICE_DISCONNECTED');
  });
});

test('duration limit stops the mic and discards buffered audio', async () => {
  const env = harness();
  let failure: MicrophoneCaptureError | undefined;
  const session = await beginMicrophoneCapture({ platform: env.platform, maxDurationMs: 1_000, onFailure: error => { failure = error; } });
  env.recorder.emitChunk(new Blob([new Uint8Array([1, 2]) ]));
  env.fireDurationLimit();
  assert.equal(failure?.code, 'MAX_DURATION');
  assert.equal(session.active, false);
  assert.equal(env.track.stops, 1);
  await assert.rejects(session.stop(), error => error instanceof MicrophoneCaptureError && error.code === 'MAX_DURATION');
  assert.equal(env.context.decodedBytes, -1);
});

test('size limit discards buffered audio and reports a bounded failure', async () => {
  const env = harness();
  let failure: MicrophoneCaptureError | undefined;
  const session = await beginMicrophoneCapture({ platform: env.platform, maxBytes: 1_024, onFailure: error => { failure = error; } });
  env.recorder.emitChunk(new Blob([new Uint8Array(1_025)]));
  assert.equal(failure?.code, 'MAX_SIZE');
  assert.equal(env.track.stops, 1);
  await assert.rejects(session.stop(), error => error instanceof MicrophoneCaptureError && error.code === 'MAX_SIZE');
  assert.equal(env.context.decodedBytes, -1);
});

test('device disconnect and recorder errors stop tracks and discard the recording', async t => {
  await t.test('device disconnect', async () => {
    const env = harness();
    let failure: MicrophoneCaptureError | undefined;
    const session = await beginMicrophoneCapture({ platform: env.platform, onFailure: error => { failure = error; } });
    env.recorder.emitChunk(new Blob([new Uint8Array([1]) ]));
    env.track.disconnect();
    assert.equal(failure?.code, 'DEVICE_DISCONNECTED');
    assert.equal(env.track.stops, 1);
    await assert.rejects(session.stop(), error => error instanceof MicrophoneCaptureError && error.code === 'DEVICE_DISCONNECTED');
    assert.equal(env.context.decodedBytes, -1);
  });
  await t.test('recorder error', async () => {
    const env = harness();
    let failure: MicrophoneCaptureError | undefined;
    const session = await beginMicrophoneCapture({ platform: env.platform, onFailure: error => { failure = error; } });
    env.recorder.fail();
    assert.equal(failure?.code, 'CAPTURE_FAILED');
    assert.equal(env.track.stops, 1);
    await assert.rejects(session.stop(), error => error instanceof MicrophoneCaptureError && error.code === 'CAPTURE_FAILED');
  });
});

test('explicit cancellation stops all tracks and makes stop fail without decoding audio', async () => {
  const env = harness();
  const session = await beginMicrophoneCapture({ platform: env.platform });
  env.recorder.emitChunk(new Blob([new Uint8Array([1, 2, 3]) ]));
  session.cancel();
  assert.equal(session.active, false);
  assert.equal(env.track.stops, 1);
  await assert.rejects(session.stop(), error => error instanceof MicrophoneCaptureError && error.code === 'CANCELLED');
  assert.equal(env.context.decodedBytes, -1);
});

test('cancellation during local decoding closes the context and zeroes decoded audio', async () => {
  let releaseDecode!: (buffer: AudioBuffer) => void;
  const env = harness({ decode: () => new Promise(resolve => { releaseDecode = resolve; }) });
  const session = await beginMicrophoneCapture({ platform: env.platform });
  env.recorder.finalChunk = new Blob([new Uint8Array([1, 2])]);
  const stopping = session.stop();
  while (!releaseDecode) await new Promise<void>(resolve => setImmediate(resolve));
  const decoded = audioBuffer([[0.3, 0.6]]) as AudioBuffer;
  const source = decoded.getChannelData(0);
  session.cancel();
  releaseDecode(decoded);
  await assert.rejects(stopping, error => error instanceof MicrophoneCaptureError && error.code === 'CANCELLED');
  assert.deepEqual([...source], [0, 0]);
  assert.equal(env.context.closed, true);
  assert.equal(env.track.stops, 1);
});

test('abort after Stop fences worklet tails and discards the pending recording', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const env = harness({ liveMonitor: true, flushGate: gate });
  const controller = new AbortController();
  const segments: LiveSpeechSegment[] = [];
  let speechStarts = 0;
  const session = await beginMicrophoneCapture({ platform: env.platform, signal: controller.signal,
    onLiveSpeechSegment: segment => segments.push(segment), onSpeechStart: () => { speechStarts++; } });
  env.recorder.finalChunk = new Blob(['private audio']);
  const stopping = session.stop();
  controller.abort();
  const late = { samples: new Float32Array(4_000).fill(0.2), sampleRate: 16_000, durationMs: 250 };
  env.monitor?.emitSegment(late); env.monitor?.emitSpeechStart();
  release();
  await assert.rejects(stopping, error => error instanceof MicrophoneCaptureError && error.code === 'CANCELLED');
  assert.deepEqual(segments, []); assert.equal(speechStarts, 0);
  assert.ok(late.samples.every(sample => sample === 0));
  assert.equal(env.context.decodedBytes, -1); assert.equal(env.track.stops, 1);
});

test('abort during local decoding closes the context and zeroes the returned buffer', async () => {
  let releaseDecode!: (buffer: AudioBuffer) => void;
  const env = harness({ decode: () => new Promise(resolve => { releaseDecode = resolve; }) });
  const controller = new AbortController();
  const session = await beginMicrophoneCapture({ platform: env.platform, signal: controller.signal });
  env.recorder.finalChunk = new Blob(['private audio']);
  const stopping = session.stop();
  while (!releaseDecode) await new Promise<void>(resolve => setImmediate(resolve));
  controller.abort();
  assert.equal(env.context.closed, true);
  const decoded = audioBuffer([[0.3, 0.6]]);
  const source = decoded.getChannelData(0);
  releaseDecode(decoded);
  await assert.rejects(stopping, error => error instanceof MicrophoneCaptureError && error.code === 'CANCELLED');
  assert.deepEqual([...source], [0, 0]);
});

test('an abort while permission is pending stops the returned stream immediately', async () => {
  const base = harness({ liveMonitor: true });
  const track = new FakeTrack();
  const stream = new FakeStream([track]);
  let releasePermission!: (value: MediaStream) => void;
  const platform = {
    ...base.platform,
    mediaDevices: { getUserMedia: () => new Promise<MediaStream>(resolve => { releasePermission = resolve; }) }
  };
  const controller = new AbortController();
  const pending = beginMicrophoneCapture({ platform, signal: controller.signal });
  controller.abort();
  assert.equal(base.monitor?.cancelled, true);
  releasePermission(stream as unknown as MediaStream);
  await assert.rejects(pending, error => error instanceof MicrophoneCaptureError && error.code === 'CANCELLED');
  assert.equal(track.stops, 1);
});
