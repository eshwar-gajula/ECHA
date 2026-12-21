export type LocalAudioSamples = Readonly<{
  samples: Float32Array;
  sampleRate: number;
  durationMs: number;
}>;

export type LiveSpeechSegment = LocalAudioSamples;

export type LiveSpeechMonitorCallbacks = Readonly<{
  onSpeechStart(): void;
  onSegment(segment: LiveSpeechSegment): void;
  onLevel?(level: number): void;
  onUnavailable?(): void;
}>;

export interface LiveSpeechMonitor {
  /** Connects the prepared, silent monitor to the authorized microphone stream. */
  attach(stream: MediaStream): Promise<boolean>;
  /** Emits the final speech segment and zeros the worklet's capture buffer. */
  flush(): Promise<void>;
  /** Stops processing and discards all audio still held by the monitor. */
  cancel(): void;
}

export type MicrophoneCaptureFailureCode =
  | 'UNAVAILABLE'
  | 'PERMISSION_DENIED'
  | 'DEVICE_UNAVAILABLE'
  | 'DEVICE_BUSY'
  | 'CAPTURE_FAILED'
  | 'MAX_DURATION'
  | 'MAX_SIZE'
  | 'DEVICE_DISCONNECTED'
  | 'INVALID_AUDIO'
  | 'CANCELLED';

export class MicrophoneCaptureError extends Error {
  constructor(readonly code: MicrophoneCaptureFailureCode, message: string) {
    super(message);
    this.name = 'MicrophoneCaptureError';
  }
}

export type MicrophoneCaptureSession = Readonly<{
  /** Stops the microphone, decodes audio in memory, and returns mono float samples. */
  stop(): Promise<LocalAudioSamples>;
  /** Immediately stops all tracks and discards every buffered audio chunk. */
  cancel(): void;
  readonly active: boolean;
}>;

type RecorderEventName = 'dataavailable' | 'stop' | 'error';

interface RecorderPort {
  readonly state: RecordingState;
  start(timeslice?: number): void;
  stop(): void;
  addEventListener(type: RecorderEventName, listener: EventListener): void;
  removeEventListener(type: RecorderEventName, listener: EventListener): void;
}

interface AudioContextPort {
  decodeAudioData(data: ArrayBuffer): Promise<AudioBuffer>;
  close(): Promise<void>;
}

interface LiveAudioContextPort extends AudioContextPort {
  readonly audioWorklet?: { addModule(url: string): Promise<void> };
  resume(): Promise<void>;
  createMediaStreamSource(stream: MediaStream): { connect(destination: unknown): unknown; disconnect(): void };
  createGain(): { gain: { value: number }; connect(destination: unknown): unknown; disconnect(): void };
}

interface AudioWorkletNodePort {
  readonly port: {
    onmessage: ((event: MessageEvent) => void) | null;
    postMessage(message: unknown): void;
  };
  connect(destination: unknown): unknown;
  disconnect(): void;
}

export type MicrophoneCapturePlatform = Readonly<{
  mediaDevices: Pick<MediaDevices, 'getUserMedia'>;
  createRecorder(stream: MediaStream): RecorderPort;
  createAudioContext(): AudioContextPort;
  /** Called before getUserMedia so the AudioContext can resume in the click activation. */
  prepareLiveSpeechMonitor?(callbacks: LiveSpeechMonitorCallbacks, speechPauseMs?: number): LiveSpeechMonitor | null;
  setTimeout(callback: () => void, delayMs: number): ReturnType<typeof setTimeout>;
  clearTimeout(timer: ReturnType<typeof setTimeout>): void;
}>;

export type BeginMicrophoneCaptureOptions = Readonly<{
  signal?: AbortSignal;
  deviceId?: string;
  onFailure?: (error: MicrophoneCaptureError) => void;
  maxDurationMs?: number;
  maxBytes?: number;
  /** Silence required before a detected phrase ends. Unsupported values use the default. */
  speechPauseMs?: number;
  platform?: MicrophoneCapturePlatform;
  onSpeechStart?: () => void;
  /** Local amplitude envelope from the silent worklet, bounded to 0–1. */
  onAudioLevel?: (level: number) => void;
  /** Reports the browser's applied echo cancellation setting before the live monitor starts. */
  onEchoCancellation?: (enabled: boolean) => void;
  onLiveSpeechSegment?: (segment: LiveSpeechSegment) => void;
  onLiveSpeechUnavailable?: () => void;
}>;

export const MAX_MICROPHONE_CAPTURE_DURATION_MS = 30_000;
export const MAX_MICROPHONE_CAPTURE_BYTES = 15_000_000;
const MAX_SUPPORTED_CAPTURE_SAMPLE_RATE = 96_000;
const RECORDER_TIMESLICE_MS = 250;
const MAX_LIVE_SPEECH_SEGMENTS = 32;
const MAX_LIVE_SPEECH_PCM_BYTES = 15_000_000;
const MAX_LIVE_SEGMENT_DURATION_MS = 30_000;
const LIVE_WORKLET_FLUSH_TIMEOUT_MS = 1_000;
const RECORDER_STOP_TIMEOUT_MS = 5_000;

function createLiveSpeechMonitor(
  context: LiveAudioContextPort,
  resumePromise: Promise<boolean>,
  callbacks: LiveSpeechMonitorCallbacks,
  platform: Pick<MicrophoneCapturePlatform, 'setTimeout' | 'clearTimeout'>,
  speechPauseMs?: number
): LiveSpeechMonitor {
  let worklet: AudioWorkletNodePort | null = null;
  let source: ReturnType<LiveAudioContextPort['createMediaStreamSource']> | null = null;
  let silence: ReturnType<LiveAudioContextPort['createGain']> | null = null;
  let attached = false;
  let disposed = false;
  let modulePromise: Promise<void> | null = null;
  let flushWaiter: (() => void) | null = null;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let closePromise: Promise<void> | null = null;
  const closeContext = () => {
    if (closePromise) return closePromise;
    closePromise = context.close().catch(() => {});
    return closePromise;
  };
  const disconnect = () => {
    worklet?.port && (worklet.port.onmessage = null);
    try { source?.disconnect(); } catch { /* The browser may already have disconnected the source. */ }
    try { worklet?.disconnect(); } catch { /* Best-effort audio graph cleanup. */ }
    try { silence?.disconnect(); } catch { /* Best-effort audio graph cleanup. */ }
    source = null;
    worklet = null;
    silence = null;
    attached = false;
  };
  const stopFlushTimer = () => {
    if (flushTimer !== null) platform.clearTimeout(flushTimer);
    flushTimer = null;
  };
  const settleFlush = () => {
    stopFlushTimer();
    const resolve = flushWaiter;
    flushWaiter = null;
    resolve?.();
  };
  const receive = (event: MessageEvent) => {
    if (disposed) return;
    const data = event.data as { type?: unknown; samples?: unknown; sampleRate?: unknown; durationMs?: unknown; level?: unknown } | null;
    if (data?.type === 'audio-level') {
      if (typeof data.level === 'number' && Number.isFinite(data.level) && data.level >= 0 && data.level <= 1) {
        try { callbacks.onLevel?.(data.level); } catch { /* UI observers cannot interrupt capture. */ }
      }
      return;
    }
    if (data?.type === 'speech-start') {
      try { callbacks.onSpeechStart(); } catch { /* UI callbacks cannot interrupt capture cleanup. */ }
      return;
    }
    if (data?.type === 'unavailable') {
      try { callbacks.onUnavailable?.(); } catch { /* UI callbacks cannot interrupt capture cleanup. */ }
      return;
    }
    if (data?.type === 'speech-segment') {
      const samples = data.samples instanceof ArrayBuffer ? new Float32Array(data.samples) : null;
      if (!samples) return;
      const sampleRate = data.sampleRate;
      const durationMs = data.durationMs;
      if (typeof sampleRate !== 'number' || typeof durationMs !== 'number') {
        samples.fill(0);
        return;
      }
      const expectedDuration = samples.length * 1_000 / sampleRate;
      const valid = Number.isSafeInteger(sampleRate) && sampleRate >= 8_000 && sampleRate <= MAX_SUPPORTED_CAPTURE_SAMPLE_RATE
        && Number.isFinite(durationMs) && durationMs > 0 && durationMs <= MAX_LIVE_SEGMENT_DURATION_MS
        && samples.length > 0 && samples.byteLength <= MAX_LIVE_SPEECH_PCM_BYTES
        && Math.abs(durationMs - expectedDuration) <= 100
        && samples.every(value => Number.isFinite(value) && Math.abs(value) <= 1);
      if (!valid) {
        samples.fill(0);
        return;
      }
      try { callbacks.onSegment({ samples, sampleRate, durationMs }); }
      catch {
        samples.fill(0);
      }
      return;
    }
    if (data?.type === 'flush-complete' || data?.type === 'discard-complete') settleFlush();
  };

  const monitor: LiveSpeechMonitor = {
    async attach(stream) {
      if (disposed || attached || !context.audioWorklet || typeof AudioWorkletNode === 'undefined') return false;
      try {
        const resumed = await resumePromise;
        if (!resumed || disposed) return false;
        modulePromise ??= context.audioWorklet.addModule(new URL('/local-speech-vad.worklet.js', location.origin).href);
        await modulePromise;
        if (disposed) return false;
        const node = new AudioWorkletNode(context as unknown as AudioContext, 'echa-local-speech-vad', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [1],
          channelCountMode: 'max',
          processorOptions: { speechPauseMs }
        }) as unknown as AudioWorkletNodePort;
        const input = context.createMediaStreamSource(stream);
        const output = context.createGain();
        output.gain.value = 0;
        node.port.onmessage = receive;
        input.connect(node);
        node.connect(output);
        output.connect((context as unknown as AudioContext).destination);
        source = input;
        worklet = node;
        silence = output;
        attached = true;
        return true;
      } catch {
        return false;
      }
    },
    async flush() {
      if (disposed) return;
      if (!attached || !worklet) {
        disposed = true;
        disconnect();
        await closeContext();
        return;
      }
      const node = worklet;
      const waitForFlush = new Promise<void>(resolve => {
        flushWaiter = resolve;
        flushTimer = platform.setTimeout(settleFlush, LIVE_WORKLET_FLUSH_TIMEOUT_MS);
      });
      try { node.port.postMessage({ type: 'flush' }); }
      catch { settleFlush(); }
      await waitForFlush;
      if (disposed) return;
      disposed = true;
      disconnect();
      await closeContext();
    },
    cancel() {
      if (disposed) return;
      disposed = true;
      settleFlush();
      const node = worklet;
      if (!node || !attached) {
        disconnect();
        void closeContext();
        return;
      }
      try { source?.disconnect(); } catch { /* Stop reading new microphone frames before the discard acknowledgement. */ }
      source = null;
      let completed = false;
      let discardTimer: ReturnType<typeof setTimeout> | null = null;
      const finishDiscard = () => {
        if (completed) return;
        completed = true;
        if (discardTimer !== null) platform.clearTimeout(discardTimer);
        disconnect();
        void closeContext();
      };
      node.port.onmessage = event => {
        const data = event.data as { type?: unknown; samples?: unknown } | null;
        // A segment can already be queued on the MessagePort when cancellation
        // arrives. Take ownership and zero it instead of allowing a late event to
        // outlive the capture session.
        if (data?.type === 'speech-segment' && data.samples instanceof ArrayBuffer) {
          new Float32Array(data.samples).fill(0);
        }
        if (data?.type === 'discard-complete') finishDiscard();
      };
      discardTimer = platform.setTimeout(finishDiscard, 150);
      try { node.port.postMessage({ type: 'discard' }); }
      catch { finishDiscard(); }
    }
  };
  return monitor;
}

function defaultPlatform(): MicrophoneCapturePlatform {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined' || typeof AudioContext === 'undefined') {
    throw new MicrophoneCaptureError('UNAVAILABLE', 'Microphone capture is unavailable in this browser.');
  }
  return {
    mediaDevices: navigator.mediaDevices,
    createRecorder: stream => new MediaRecorder(stream),
    createAudioContext: () => new AudioContext(),
    prepareLiveSpeechMonitor: (callbacks, speechPauseMs) => {
      if (!globalThis.isSecureContext || typeof AudioWorkletNode === 'undefined' || !('audioWorklet' in AudioContext.prototype)) return null;
      try {
        const context = new AudioContext({ sampleRate: 48_000 }) as unknown as LiveAudioContextPort;
        // Starting resume() synchronously preserves the user's push-to-talk activation.
        const resumePromise = context.resume().then(() => true, () => false);
        return createLiveSpeechMonitor(context, resumePromise, callbacks, {
          setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
          clearTimeout: timer => globalThis.clearTimeout(timer)
        }, speechPauseMs);
      } catch {
        return null;
      }
    },
    setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
    clearTimeout: timer => globalThis.clearTimeout(timer)
  };
}

function failureFromPermission(error: unknown): MicrophoneCaptureError {
  const name = error && typeof error === 'object' && 'name' in error ? error.name : undefined;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return new MicrophoneCaptureError('PERMISSION_DENIED', 'Microphone permission was denied. Allow access in your browser settings to use push to talk.');
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return new MicrophoneCaptureError('DEVICE_UNAVAILABLE', 'The selected microphone is unavailable. Check the connection or choose another input in Microphone settings.');
  }
  if (name === 'NotReadableError' || name === 'AbortError') {
    return new MicrophoneCaptureError('DEVICE_BUSY', 'The microphone could not be read. Check whether another application is using it, then try again or choose another input.');
  }
  return new MicrophoneCaptureError('CAPTURE_FAILED', 'The microphone could not be started. Check that a microphone is connected and available.');
}

function zeroAudioBuffer(buffer: AudioBuffer) {
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) buffer.getChannelData(channel).fill(0);
}

function isValidLiveSpeechSegment(value: LiveSpeechSegment, maxDurationMs: number): boolean {
  if (!value || !(value.samples instanceof Float32Array)) return false;
  const { samples, sampleRate, durationMs } = value;
  if (!Number.isSafeInteger(sampleRate) || sampleRate < 8_000 || sampleRate > MAX_SUPPORTED_CAPTURE_SAMPLE_RATE
    || !Number.isFinite(durationMs) || durationMs <= 0 || durationMs > Math.min(maxDurationMs, MAX_LIVE_SEGMENT_DURATION_MS)
    || samples.length === 0 || samples.byteLength > MAX_LIVE_SPEECH_PCM_BYTES) return false;
  if (Math.abs(durationMs - samples.length * 1_000 / sampleRate) > 100) return false;
  for (const sample of samples) if (!Number.isFinite(sample) || Math.abs(sample) > 1) return false;
  return true;
}

/**
 * Starts an explicit, short-lived microphone capture. The returned PCM samples are
 * decoded locally; this module never uploads, logs, stores, or persists audio.
 */
export async function beginMicrophoneCapture(options: BeginMicrophoneCaptureOptions = {}): Promise<MicrophoneCaptureSession> {
  if (options.deviceId !== undefined && (typeof options.deviceId !== 'string' || !options.deviceId || options.deviceId.length > 1024)) {
    throw new MicrophoneCaptureError('CAPTURE_FAILED', 'The selected microphone is invalid.');
  }
  const platform = options.platform ?? defaultPlatform();
  const requestedDurationMs = options.maxDurationMs ?? MAX_MICROPHONE_CAPTURE_DURATION_MS;
  const requestedBytes = options.maxBytes ?? MAX_MICROPHONE_CAPTURE_BYTES;
  const maxDurationMs = Number.isFinite(requestedDurationMs)
    ? Math.max(1_000, Math.floor(Math.min(requestedDurationMs, MAX_MICROPHONE_CAPTURE_DURATION_MS)))
    : MAX_MICROPHONE_CAPTURE_DURATION_MS;
  const maxBytes = Number.isSafeInteger(requestedBytes)
    ? Math.max(1_024, Math.min(requestedBytes, MAX_MICROPHONE_CAPTURE_BYTES))
    : MAX_MICROPHONE_CAPTURE_BYTES;
  const signal = options.signal;
  if (signal?.aborted) throw new MicrophoneCaptureError('CANCELLED', 'Microphone capture was cancelled.');

  let unavailableReported = false;
  const reportLiveUnavailable = () => {
    if (unavailableReported) return;
    unavailableReported = true;
    try { options.onLiveSpeechUnavailable?.(); } catch { /* UI observers cannot interrupt cleanup. */ }
  };
  let liveSegmentCount = 0;
  let livePcmBytes = 0;
  let liveMonitor: LiveSpeechMonitor | null = null;
  try {
    liveMonitor = platform.prepareLiveSpeechMonitor?.({
      onSpeechStart: () => {
        if (!liveMonitor || signal?.aborted) return;
        try { options.onSpeechStart?.(); } catch { /* UI callbacks cannot interrupt capture. */ }
      },
      onLevel: level => {
        if (!liveMonitor || signal?.aborted || !Number.isFinite(level) || level < 0 || level > 1) return;
        try { options.onAudioLevel?.(level); } catch { /* UI observers cannot interrupt capture. */ }
      },
      onUnavailable: reportLiveUnavailable,
      onSegment: segment => {
        // MessagePort events can arrive after the user cancelled or the
        // monitor was detached. Never deliver their audio to the caller.
        if (!liveMonitor || signal?.aborted) {
          if (segment?.samples instanceof Float32Array) segment.samples.fill(0);
          return;
        }
        if (!isValidLiveSpeechSegment(segment, maxDurationMs)) {
          if (segment?.samples instanceof Float32Array) segment.samples.fill(0);
          try { liveMonitor?.cancel(); } catch { /* The recording remains available for the final local transcription. */ }
          liveMonitor = null;
          reportLiveUnavailable();
          return;
        }
        liveSegmentCount++;
        const bytes = segment.samples.byteLength;
        livePcmBytes += bytes;
        if (liveSegmentCount > MAX_LIVE_SPEECH_SEGMENTS || livePcmBytes > MAX_LIVE_SPEECH_PCM_BYTES
          || segment.durationMs > Math.min(maxDurationMs, MAX_LIVE_SEGMENT_DURATION_MS)) {
          segment.samples.fill(0);
          try { liveMonitor?.cancel(); } catch { /* The recording remains available for the final local transcription. */ }
          liveMonitor = null;
          reportLiveUnavailable();
          return;
        }
        if (!options.onLiveSpeechSegment) {
          segment.samples.fill(0);
          return;
        }
        try { options.onLiveSpeechSegment(segment); }
        catch {
          segment.samples.fill(0);
          try { liveMonitor?.cancel(); } catch { /* The recording remains available for the final local transcription. */ }
          liveMonitor = null;
          reportLiveUnavailable();
        }
      }
    }, options.speechPauseMs) ?? null;
  } catch {
    liveMonitor = null;
  }
  if (!liveMonitor) reportLiveUnavailable();

  let stream: MediaStream;
  const cancelPreparedMonitor = () => {
    liveMonitor?.cancel();
    liveMonitor = null;
  };
  signal?.addEventListener('abort', cancelPreparedMonitor, { once: true });
  try {
    stream = await platform.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true,
        ...(options.deviceId ? { deviceId: { exact: options.deviceId } } : {}) },
      video: false
    });
  } catch (error) {
    signal?.removeEventListener('abort', cancelPreparedMonitor);
    liveMonitor?.cancel();
    liveMonitor = null;
    if (signal?.aborted) throw new MicrophoneCaptureError('CANCELLED', 'Microphone capture was cancelled.');
    throw failureFromPermission(error);
  }
  signal?.removeEventListener('abort', cancelPreparedMonitor);

  if (signal?.aborted) {
    liveMonitor?.cancel();
    liveMonitor = null;
    for (const track of stream.getTracks()) track.stop();
    throw new MicrophoneCaptureError('CANCELLED', 'Microphone capture was cancelled.');
  }

  const chunks: Blob[] = [];
  if (stream.getVideoTracks().length > 0 || stream.getAudioTracks().length === 0) {
    liveMonitor?.cancel();
    for (const track of stream.getTracks()) track.stop();
    throw new MicrophoneCaptureError('CAPTURE_FAILED', 'The browser did not provide an audio-only microphone stream.');
  }
  // Requesting echo cancellation is only a preference. Check the applied
  // setting before allowing local playback to overlap microphone capture.
  let echoCancellation = false;
  try {
    const setting = stream.getAudioTracks()[0]?.getSettings?.().echoCancellation;
    echoCancellation = setting === true || (setting as unknown) === 'all';
  } catch { /* Unknown settings are treated as unavailable. */ }
  try { options.onEchoCancellation?.(echoCancellation); } catch { /* Observers cannot interrupt capture. */ }
  let bufferedBytes = 0;
  let active = true;
  let stopping = false;
  let terminalFailure: MicrophoneCaptureError | null = null;
  let finishPromise: Promise<LocalAudioSamples> | null = null;
  let durationTimer: ReturnType<typeof setTimeout> | null = null;
  let stopTimer: ReturnType<typeof setTimeout> | null = null;
  let stopWaiter: { resolve: () => void; reject: (error: MicrophoneCaptureError) => void } | null = null;
  let recorder: RecorderPort | null = null;
  let context: AudioContextPort | null = null;
  let contextClosePromise: Promise<void> | null = null;
  let tracksStopped = false;

  const tracks = stream.getTracks();
  const removeTrackListeners = () => {
    for (const track of tracks) track.removeEventListener('ended', onDeviceEnded);
  };
  const stopTracks = () => {
    if (tracksStopped) return;
    tracksStopped = true;
    removeTrackListeners();
    for (const track of tracks) {
      try { track.stop(); } catch { /* Best-effort cleanup for browser-owned tracks. */ }
    }
  };
  const clearTimer = () => {
    if (durationTimer !== null) platform.clearTimeout(durationTimer);
    durationTimer = null;
    if (stopTimer !== null) platform.clearTimeout(stopTimer);
    stopTimer = null;
  };
  const clearChunks = () => {
    chunks.length = 0;
    bufferedBytes = 0;
  };
  const removeRecorderListeners = () => {
    if (!recorder) return;
    recorder.removeEventListener('dataavailable', onData);
    recorder.removeEventListener('error', onRecorderError);
    recorder.removeEventListener('stop', onRecorderStop);
  };
  const stopRecorder = () => {
    if (!recorder || recorder.state === 'inactive') return;
    try { recorder.stop(); } catch { /* The stop event or cancellation path owns cleanup. */ }
  };
  const fail = (error: MicrophoneCaptureError) => {
    if ((!active && !stopping) || terminalFailure) return;
    terminalFailure = error;
    active = false;
    clearTimer();
    liveMonitor?.cancel();
    liveMonitor = null;
    stopRecorder();
    stopTracks();
    clearChunks();
    signal?.removeEventListener('abort', cancelFromSignal);
    removeRecorderListeners();
    if (stopWaiter) {
      stopWaiter.reject(error);
      stopWaiter = null;
    }
    try { options.onFailure?.(error); } catch { /* UI observers must not interrupt cleanup. */ }
  };
  function onDeviceEnded() {
    fail(new MicrophoneCaptureError('DEVICE_DISCONNECTED', 'The microphone disconnected. The recording was discarded.'));
  }
  const onData = (event: Event) => {
    if (terminalFailure) return;
    const blob = (event as BlobEvent).data;
    if (!(blob instanceof Blob) || blob.size === 0) return;
    bufferedBytes += blob.size;
    if (bufferedBytes > maxBytes) {
      fail(new MicrophoneCaptureError('MAX_SIZE', 'The recording reached its local size limit and was discarded.'));
      return;
    }
    chunks.push(blob);
  };
  const onRecorderError = () => fail(new MicrophoneCaptureError('CAPTURE_FAILED', 'The microphone recorder stopped unexpectedly. The recording was discarded.'));
  const cancelFromSignal = () => {
    fail(new MicrophoneCaptureError('CANCELLED', 'Microphone capture was cancelled.'));
    // Stop may already be flushing or decoding. Close the decoder promptly and
    // retain the cancellation fence until its pending operation settles.
    if (stopping) detach();
  };
  const onRecorderStop = () => {
    if (stopTimer !== null) platform.clearTimeout(stopTimer);
    stopTimer = null;
    stopTracks();
    if (!stopWaiter) return;
    const waiter = stopWaiter;
    stopWaiter = null;
    if (terminalFailure) waiter.reject(terminalFailure);
    else waiter.resolve();
  };

  try {
    recorder = platform.createRecorder(stream);
    recorder.addEventListener('dataavailable', onData);
    recorder.addEventListener('error', onRecorderError);
    recorder.addEventListener('stop', onRecorderStop);
    for (const track of tracks) track.addEventListener('ended', onDeviceEnded);
    recorder.start(RECORDER_TIMESLICE_MS);
    if (!active) throw terminalFailure ?? new MicrophoneCaptureError('CAPTURE_FAILED', 'The microphone recorder could not start.');
    if (liveMonitor) {
      const monitor = liveMonitor;
      void monitor.attach(stream).then(attached => {
        if (!attached && liveMonitor === monitor) {
          monitor.cancel();
          liveMonitor = null;
          reportLiveUnavailable();
        }
      }, () => {
        if (liveMonitor === monitor) {
          monitor.cancel();
          liveMonitor = null;
          reportLiveUnavailable();
        }
      });
    }
  } catch {
    liveMonitor?.cancel();
    liveMonitor = null;
    if (recorder) {
      removeRecorderListeners();
      try { if (recorder.state !== 'inactive') recorder.stop(); } catch { /* The stream release below remains authoritative. */ }
    }
    stopTracks();
    clearChunks();
    throw new MicrophoneCaptureError('CAPTURE_FAILED', 'The microphone recorder could not start. No audio was retained.');
  }

  signal?.addEventListener('abort', cancelFromSignal, { once: true });
  durationTimer = platform.setTimeout(() => fail(new MicrophoneCaptureError('MAX_DURATION', 'The 30-second limit was reached. The recording was discarded.')), maxDurationMs);

  const detach = () => {
    signal?.removeEventListener('abort', cancelFromSignal);
    removeRecorderListeners();
    stopTracks();
    clearTimer();
    liveMonitor?.cancel();
    liveMonitor = null;
    if (context) {
      const closing = context;
      context = null;
      contextClosePromise = closing.close().catch(() => {});
    }
    clearChunks();
  };

  return {
    get active() { return active; },
    cancel() {
      if (!active && !stopping) return;
      active = false;
      terminalFailure = new MicrophoneCaptureError('CANCELLED', 'Microphone capture was cancelled.');
      clearTimer();
      signal?.removeEventListener('abort', cancelFromSignal);
      liveMonitor?.cancel();
      liveMonitor = null;
      stopRecorder();
      stopTracks();
      if (stopWaiter) {
        stopWaiter.reject(terminalFailure);
        stopWaiter = null;
      }
      detach();
    },
    stop() {
      if (finishPromise) return finishPromise;
      if (!active) return Promise.reject(terminalFailure ?? new MicrophoneCaptureError('CANCELLED', 'Microphone capture is no longer active.'));
      active = false;
      stopping = true;
      clearTimer();
      finishPromise = (async () => {
        try {
          const monitor = liveMonitor;
          // Request the worklet's buffered tail, then release the physical
          // microphone immediately. A slow worklet must never extend capture
          // beyond the user's Stop action.
          const flushing = (async () => {
            if (!monitor) return;
            try { await monitor.flush(); }
            catch {
              monitor.cancel();
              reportLiveUnavailable();
            } finally { if (liveMonitor === monitor) liveMonitor = null; }
          })();
          if (terminalFailure) throw terminalFailure;
          await new Promise<void>((resolve, reject) => {
            stopWaiter = { resolve, reject };
            try {
              if (!recorder || recorder.state === 'inactive') throw new Error('RECORDER_INACTIVE');
              recorder.stop();
            } catch {
              stopWaiter = null;
              reject(new MicrophoneCaptureError('CAPTURE_FAILED', 'The microphone recorder could not stop safely. The recording was discarded.'));
            } finally { stopTracks(); }
            // MediaRecorder becomes inactive before its final dataavailable
            // and stop events are dispatched. Wait for stop to receive the tail.
            if (stopWaiter) {
              stopTimer = platform.setTimeout(() => fail(new MicrophoneCaptureError('CAPTURE_FAILED',
                'The microphone recorder did not stop safely. The recording was discarded.')), RECORDER_STOP_TIMEOUT_MS);
            }
          });
          await flushing;
          if (terminalFailure) throw terminalFailure;
          const blob = new Blob(chunks);
          if (blob.size === 0 || blob.size > maxBytes) throw new MicrophoneCaptureError('INVALID_AUDIO', 'No usable audio was recorded.');
          const bytes = await blob.arrayBuffer();
          if (terminalFailure) { new Uint8Array(bytes).fill(0); throw terminalFailure; }
          context = platform.createAudioContext();
          const buffer = await context.decodeAudioData(bytes);
          if (terminalFailure) {
            zeroAudioBuffer(buffer);
            throw terminalFailure;
          }
          if (!Number.isFinite(buffer.duration) || buffer.duration <= 0 || buffer.duration * 1000 > maxDurationMs || buffer.length < 1 || buffer.numberOfChannels < 1) {
            zeroAudioBuffer(buffer);
            throw new MicrophoneCaptureError('INVALID_AUDIO', 'The recording could not be decoded within the allowed duration.');
          }
          const samples = new Float32Array(buffer.length);
          for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
            const source = buffer.getChannelData(channel);
            for (let index = 0; index < source.length; index++) {
              samples[index] = Math.max(-1, Math.min(1, (samples[index] ?? 0) + source[index]! / buffer.numberOfChannels));
            }
          }
          zeroAudioBuffer(buffer);
          let invalidSample = false;
          for (let index = 0; index < samples.length; index++) {
            if (!Number.isFinite(samples[index])) { invalidSample = true; break; }
          }
          if (terminalFailure || !Number.isFinite(buffer.sampleRate) || buffer.sampleRate < 8_000 || buffer.sampleRate > MAX_SUPPORTED_CAPTURE_SAMPLE_RATE || invalidSample) {
            samples.fill(0);
            if (terminalFailure) throw terminalFailure;
            throw new MicrophoneCaptureError('INVALID_AUDIO', 'The microphone returned an unsupported audio format.');
          }
          return { samples, sampleRate: buffer.sampleRate, durationMs: buffer.duration * 1000 };
        } catch (error) {
          if (terminalFailure) throw terminalFailure;
          if (error instanceof MicrophoneCaptureError) throw error;
          throw new MicrophoneCaptureError('INVALID_AUDIO', 'The recording could not be decoded. Audio was discarded.');
        } finally {
          stopping = false;
          detach();
          if (contextClosePromise) await contextClosePromise;
        }
      })();
      return finishPromise;
    }
  };
}
