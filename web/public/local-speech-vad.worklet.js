const FRAME_MS = 20;
const MIN_SPEECH_MS = 250;
// Emit short, useful previews shortly after a phrase ends while preserving
// conversational context across natural pauses.
const MERGE_PAUSE_MS = 1_000;
const PADDING_MS = 120;
const MAX_CAPTURE_SECONDS = 30;
const MAX_SEGMENTS = 32;
const MIN_SAMPLE_RATE = 8_000;
const MAX_SAMPLE_RATE = 96_000;

class EchaLocalSpeechVad extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.sampleRateIsSupported = Number.isFinite(sampleRate) && sampleRate >= MIN_SAMPLE_RATE && sampleRate <= MAX_SAMPLE_RATE;
    this.frameLength = Math.max(1, Math.round(sampleRate * FRAME_MS / 1_000));
    this.minimumFrames = Math.ceil(MIN_SPEECH_MS / FRAME_MS);
    const requestedPause = options?.processorOptions?.speechPauseMs;
    // Accept only the bounded choices exposed by the microphone settings.
    const pauseMs = [1_000, 1_800, 2_500].includes(requestedPause) ? requestedPause : MERGE_PAUSE_MS;
    this.mergeFrames = Math.ceil(pauseMs / FRAME_MS);
    this.paddingSamples = Math.round(sampleRate * PADDING_MS / 1_000);
    this.maxSamples = this.sampleRateIsSupported ? Math.floor(sampleRate * MAX_CAPTURE_SECONDS) : 0;
    this.samples = new Float32Array(this.maxSamples);
    this.totalSamples = 0;
    this.frameStartSample = 0;
    this.frameSum = 0;
    this.frameCount = 0;
    this.frameIndex = 0;
    this.noiseFloor = 0.002;
    this.candidateStartSample = -1;
    this.candidateFrames = 0;
    this.activeStartSample = -1;
    this.lastActiveFrame = -1;
    this.segmentCount = 0;
    this.segmentSamples = 0;
    this.finished = false;
    // Publish a bounded, low-rate amplitude envelope for the local UI only.
    this.levelFrames = 0;
    this.levelEnergy = 0;

    if (!this.sampleRateIsSupported) {
      this.finished = true;
      this.port.postMessage({ type: 'unavailable', reason: 'unsupported-sample-rate' });
    }

    this.port.onmessage = event => {
      if (event.data?.type === 'flush') {
        this.flush();
        this.port.postMessage({ type: 'flush-complete' });
      } else if (event.data?.type === 'discard') {
        this.discard();
        this.port.postMessage({ type: 'discard-complete' });
      }
    };
  }

  process(inputs, outputs) {
    for (const output of outputs) for (const channel of output) channel.fill(0);
    if (this.finished) return false;
    const channels = inputs[0];
    if (!channels?.length) return true;
    const frameLength = channels.reduce((length, channel) => Math.min(length, channel.length), Infinity);
    if (!Number.isFinite(frameLength) || frameLength <= 0) return true;

    for (let index = 0; index < frameLength; index++) {
      if (this.totalSamples >= this.maxSamples) {
        this.flush();
        return false;
      }
      if (this.frameCount === 0) this.frameStartSample = this.totalSamples;
      let mono = 0;
      for (const channel of channels) mono += channel[index] ?? 0;
      mono /= channels.length;
      // Sanitize before both storage and RMS calculation so one malformed
      // sample cannot poison every later frame with NaN or Infinity.
      mono = Number.isFinite(mono) ? Math.max(-1, Math.min(1, mono)) : 0;
      this.samples[this.totalSamples++] = mono;
      this.frameSum += mono * mono;
      this.frameCount++;
      if (this.frameCount >= this.frameLength) this.processFrame(this.frameStartSample);
      if (this.totalSamples >= this.maxSamples) {
        this.flush();
        return false;
      }
    }
    return true;
  }

  processFrame(startSample) {
    const rms = Math.sqrt(this.frameSum / Math.max(1, this.frameCount));
    const threshold = Math.max(0.008, this.noiseFloor * 2.4);
    const releaseThreshold = threshold * 0.62;
    const frame = this.frameIndex++;
    this.frameSum = 0;
    this.frameCount = 0;
    this.levelEnergy += rms * rms;
    this.levelFrames++;
    if (this.levelFrames >= 5) {
      const level = Math.min(1, Math.sqrt(this.levelEnergy / this.levelFrames));
      this.port.postMessage({ type: 'audio-level', level: Number.isFinite(level) ? level : 0 });
      this.levelFrames = 0;
      this.levelEnergy = 0;
    }

    if (rms >= threshold) {
      if (this.candidateStartSample < 0) this.candidateStartSample = startSample;
      this.candidateFrames++;
      this.lastActiveFrame = frame;
      if (this.activeStartSample < 0 && this.candidateFrames >= this.minimumFrames) {
        this.activeStartSample = this.candidateStartSample;
        this.port.postMessage({ type: 'speech-start' });
      }
    } else if (this.activeStartSample >= 0 && rms >= releaseThreshold) {
      this.lastActiveFrame = frame;
    } else if (this.activeStartSample >= 0 && frame - this.lastActiveFrame >= this.mergeFrames) {
      this.emitSegment();
    } else if (this.activeStartSample < 0) {
      this.noiseFloor = Math.min(0.05, this.noiseFloor * 0.98 + rms * 0.02);
      this.candidateStartSample = -1;
      this.candidateFrames = 0;
    }
  }

  emitSegment() {
    const start = Math.max(0, this.activeStartSample - this.paddingSamples);
    const end = Math.min(this.totalSamples, (this.lastActiveFrame + 1) * this.frameLength + this.paddingSamples);
    const length = end - start;
    if (length >= sampleRate * MIN_SPEECH_MS / 1_000 && this.segmentCount < MAX_SEGMENTS && this.segmentSamples + length <= this.maxSamples) {
      const segment = this.samples.slice(start, end);
      const buffer = segment.buffer;
      this.port.postMessage({ type: 'speech-segment', samples: buffer, sampleRate,
        durationMs: Math.round(length * 1_000 / sampleRate) }, [buffer]);
      this.segmentCount++;
      this.segmentSamples += length;
    }
    this.candidateStartSample = -1;
    this.candidateFrames = 0;
    this.activeStartSample = -1;
    this.lastActiveFrame = -1;
  }

  flush() {
    if (this.finished) return;
    if (this.frameCount > 0) this.processFrame(this.frameStartSample);
    if (this.activeStartSample >= 0) this.emitSegment();
    this.samples.fill(0);
    this.finished = true;
  }

  discard() {
    if (this.finished) return;
    this.samples.fill(0);
    this.frameSum = 0;
    this.frameCount = 0;
    this.totalSamples = 0;
    this.candidateStartSample = -1;
    this.candidateFrames = 0;
    this.activeStartSample = -1;
    this.lastActiveFrame = -1;
    this.finished = true;
  }
}

registerProcessor('echa-local-speech-vad', EchaLocalSpeechVad);
