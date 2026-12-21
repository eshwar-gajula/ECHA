import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';

const workletSource = readFileSync(fileURLToPath(new URL('../public/local-speech-vad.worklet.js', import.meta.url)), 'utf8');

function createWorklet(rate = 16_000, speechPauseMs?: number) {
  const messages: Array<{ data: Record<string, unknown>; transfer: Transferable[] }> = [];
  let name = '';
  let Processor: (new (options?: { processorOptions: { speechPauseMs?: number } }) => { port: { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: Record<string, unknown>, transfer?: Transferable[]) => void }; process: (inputs: Float32Array[][], outputs: Float32Array[][]) => boolean; [key: string]: unknown }) | undefined;
  class FakeAudioWorkletProcessor {
    port = {
      onmessage: null as ((event: { data: unknown }) => void) | null,
      postMessage(data: Record<string, unknown>, transfer: Transferable[] = []) { messages.push({ data, transfer }); }
    };
  }
  runInNewContext(workletSource, {
    AudioWorkletProcessor: FakeAudioWorkletProcessor,
    sampleRate: rate,
    registerProcessor(processorName: string, processor: typeof FakeAudioWorkletProcessor) {
      name = processorName;
      Processor = processor as unknown as typeof Processor;
    }
  }, { filename: 'local-speech-vad.worklet.js' });
  assert.ok(Processor, 'the worklet registers a processor');
  const processor = new Processor!({ processorOptions: { speechPauseMs } });
  const process = (sample: number | ((index: number) => number), count = 128) => {
    const input = new Float32Array(count);
    for (let index = 0; index < count; index++) input[index] = typeof sample === 'number' ? sample : sample(index);
    const output = new Float32Array(count);
    const keepAlive = processor.process([[input]], [[output]]);
    assert.ok(output.every(value => value === 0), 'the worklet has no audible output');
    return keepAlive;
  };
  const send = (type: string) => processor.port.onmessage?.({ data: { type } });
  return { processor, messages, name, process, send };
}

function sendSamples(process: ReturnType<typeof createWorklet>['process'], value: number, count: number) {
  while (count > 0) {
    const block = Math.min(128, count);
    process(value, block);
    count -= block;
  }
}

function messagesOf(messages: ReturnType<typeof createWorklet>['messages'], type: string) {
  return messages.filter(message => message.data.type === type);
}

test('configurable pause keeps phrases together and rejects unsupported values', () => {
  const vad = createWorklet(16_000, 2_500);
  assert.equal(vad.processor.mergeFrames, 125);
  sendSamples(vad.process, 0.1, 16_000 * 0.32);
  sendSamples(vad.process, 0, 16_000 * 1.5);
  assert.equal(messagesOf(vad.messages, 'speech-segment').length, 0);
  sendSamples(vad.process, 0.1, 16_000 * 0.32);
  sendSamples(vad.process, 0, 16_000 * 2.6);
  assert.equal(messagesOf(vad.messages, 'speech-start').length, 1);
  assert.equal(messagesOf(vad.messages, 'speech-segment').length, 1);
  for (const value of [0, -1, 1_001, Number.NaN, Infinity, 1_800_000]) {
    assert.equal(createWorklet(16_000, value).processor.mergeFrames, 50);
  }
  assert.equal(createWorklet(16_000, 1_800).processor.mergeFrames, 90);
});

test('local audio level envelope is bounded, low-rate and silent on the output', () => {
  const vad = createWorklet();
  sendSamples(vad.process, 0.25, 16_000 * 0.5);
  const levels = messagesOf(vad.messages, 'audio-level');
  assert.equal(levels.length, 5);
  for (const entry of levels) {
    assert.ok(Math.abs(Number(entry.data.level) - 0.25) < 0.001);
    assert.deepEqual(Object.keys(entry.data).sort(), ['level', 'type'], 'the envelope contains no audio samples');
    assert.equal(entry.transfer.length, 0);
  }
  vad.send('discard');
  vad.process(0.5);
  assert.equal(messagesOf(vad.messages, 'audio-level').length, 5);
  const malformed = createWorklet();
  sendSamples(malformed.process, Number.NaN, 16_000 * 0.1);
  assert.equal(messagesOf(malformed.messages, 'audio-level')[0]?.data.level, 0);
});

test('registers a silent 20 ms local VAD and emits bounded speech segments after a short pause', () => {
  const vad = createWorklet();
  assert.equal(vad.name, 'echa-local-speech-vad');
  assert.equal(vad.processor.frameLength, 320);
  assert.equal(vad.processor.mergeFrames, 50, 'a phrase preview is held for about one second');
  assert.equal(vad.processor.maxSamples, 16_000 * 30);

  sendSamples(vad.process, 0.12, 16_000 * 0.32);
  assert.equal(messagesOf(vad.messages, 'speech-start').length, 1);
  assert.equal(messagesOf(vad.messages, 'speech-segment').length, 0);
  sendSamples(vad.process, 0, 16_000 * 1.1);

  const segment = messagesOf(vad.messages, 'speech-segment')[0];
  assert.ok(segment, 'a completed phrase is emitted');
  assert.equal(Object.prototype.toString.call(segment.data.samples), '[object ArrayBuffer]');
  assert.equal(segment.data.sampleRate, 16_000);
  assert.ok(Number(segment.data.durationMs) >= 250 && Number(segment.data.durationMs) <= 1_000);
  assert.equal(segment.transfer.length, 1, 'the segment is transferred instead of cloned');
  assert.equal(vad.processor.segmentCount, 1);
  assert.ok(messagesOf(vad.messages, 'speech-start').length === 1);
});

test('non-finite microphone input is sanitized and cannot poison later VAD frames', () => {
  const vad = createWorklet();
  vad.process(index => index === 0 ? Number.NaN : 0.1, 320);
  sendSamples(vad.process, 0.1, 16_000 * 0.32);
  sendSamples(vad.process, 0, 16_000 * 1.1);
  assert.ok(Number.isFinite(vad.processor.noiseFloor));
  assert.equal(messagesOf(vad.messages, 'speech-start').length, 1);
  assert.equal(messagesOf(vad.messages, 'speech-segment').length, 1);

  const infinity = createWorklet();
  infinity.process(index => index === 0 ? Number.POSITIVE_INFINITY : 0, 320);
  sendSamples(infinity.process, 0, 320);
  assert.ok(Number.isFinite(infinity.processor.frameSum));
  assert.ok(Number.isFinite(infinity.processor.noiseFloor));
});

test('flush emits the final phrase and zeros worklet-owned PCM; discard emits none and zeros PCM', () => {
  const flushed = createWorklet();
  sendSamples(flushed.process, 0.1, 16_000 * 0.32);
  flushed.send('flush');
  assert.equal(messagesOf(flushed.messages, 'speech-segment').length, 1);
  assert.equal(messagesOf(flushed.messages, 'flush-complete').length, 1);
  assert.equal(flushed.processor.finished, true);
  assert.ok((flushed.processor.samples as Float32Array).every(value => value === 0));
  assert.equal(flushed.process(0.1), false, 'a flushed processor cannot capture more audio');

  const discarded = createWorklet();
  sendSamples(discarded.process, 0.1, 16_000 * 0.32);
  discarded.send('discard');
  assert.equal(messagesOf(discarded.messages, 'speech-segment').length, 0);
  assert.equal(messagesOf(discarded.messages, 'discard-complete').length, 1);
  assert.equal(discarded.processor.totalSamples, 0);
  assert.ok((discarded.processor.samples as Float32Array).every(value => value === 0));
  assert.equal(discarded.process(0.1), false);
});

test('capture length, emitted sample bytes, and segment count have hard bounds', () => {
  const capped = createWorklet();
  capped.processor.maxSamples = 640;
  assert.equal(capped.process(0), true);
  assert.equal(capped.process(0), true);
  assert.equal(capped.process(0), true);
  assert.equal(capped.process(0), true);
  assert.equal(capped.process(0), false, 'processing stops at the configured PCM buffer bound');
  assert.equal(capped.processor.totalSamples, 640);
  assert.ok((capped.processor.samples as Float32Array).every(value => value === 0));

  const segmentCapped = createWorklet();
  segmentCapped.processor.segmentCount = 32;
  sendSamples(segmentCapped.process, 0.1, 16_000 * 0.32);
  segmentCapped.send('flush');
  assert.equal(messagesOf(segmentCapped.messages, 'speech-segment').length, 0);
  assert.equal(segmentCapped.processor.segmentCount, 32);

  const byteCapped = createWorklet();
  byteCapped.processor.segmentSamples = byteCapped.processor.maxSamples;
  sendSamples(byteCapped.process, 0.1, 16_000 * 0.32);
  byteCapped.send('flush');
  assert.equal(messagesOf(byteCapped.messages, 'speech-segment').length, 0);
});

test('unsupported worklet sample rates are rejected without allocating capture memory', () => {
  for (const rate of [7_999, 96_001, Number.NaN]) {
    const vad = createWorklet(rate);
    assert.equal(vad.processor.finished, true);
    assert.equal((vad.processor.samples as Float32Array).length, 0);
    assert.equal(messagesOf(vad.messages, 'unavailable').length, 1);
    assert.equal(vad.process(0.1), false);
  }
});
