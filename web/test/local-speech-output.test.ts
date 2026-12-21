import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalSpeechOutput, encodePcm16Wav, toSpeechText } from '../src/voice/local-speech-output';
import type { LocalSpeechOutputWorkerPort, LocalSpeechOutputWorkerRequest, LocalSpeechOutputWorkerResponse } from '../src/voice/speech-output-protocol';

class FakeWorker implements LocalSpeechOutputWorkerPort {
  onmessage: LocalSpeechOutputWorkerPort['onmessage'] = null;
  onerror: LocalSpeechOutputWorkerPort['onerror'] = null;
  onmessageerror: LocalSpeechOutputWorkerPort['onmessageerror'] = null;
  requests: LocalSpeechOutputWorkerRequest[] = [];
  terminated = false;
  postMessage(message: LocalSpeechOutputWorkerRequest) { this.requests.push(message); }
  terminate() { this.terminated = true; }
  respond(data: LocalSpeechOutputWorkerResponse) { this.onmessage?.({ data } as MessageEvent<LocalSpeechOutputWorkerResponse>); }
}

test('speech rendering keeps answer text, speaks link labels and omits fenced code', () => {
  assert.equal(toSpeechText('# Summary\nHere is [the report](https://example.test).\n```ts\nsecretCode()\n```'),
    'Summary\nHere is the report.\n Code example omitted.');
});

test('local speech output encodes bounded valid mono PCM WAV and clamps samples', () => {
  const wav = encodePcm16Wav(new Float32Array([-2, -1, 0, 1, 2]), 24_000);
  const view = new DataView(wav);
  assert.equal(Buffer.from(wav, 0, 4).toString(), 'RIFF');
  assert.equal(view.getUint32(24, true), 24_000);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(40, true), 10);
  assert.deepEqual([-32768, -32768, 0, 32767, 32767], Array.from({ length: 5 }, (_, i) => view.getInt16(44 + i * 2, true)));
  assert.throws(() => encodePcm16Wav(new Float32Array([Number.NaN])), /invalid samples/i);
});

test('local speech output transfers only answer text and resolves validated local audio', async () => {
  const worker = new FakeWorker();
  const output = createLocalSpeechOutput({ apiToken: 'x'.repeat(40), workerFactory: () => worker });
  const result = output.synthesize('A local answer.');
  const request = worker.requests.find(item => item.type === 'synthesize');
  assert.equal(request?.type, 'synthesize');
  if (request?.type !== 'synthesize') throw new Error('Expected local speech request.');
  assert.equal(request.text, 'A local answer.');
  const samples = new Float32Array([0.1, -0.1]);
  worker.respond({ type: 'result', requestId: request.requestId, samples: samples.buffer, sampleRate: 24_000 });
  const decoded = Array.from((await result).samples);
  assert.equal(decoded.length, 2);
  assert.ok(Math.abs(decoded[0]! - 0.1) < 1e-6);
  assert.ok(Math.abs(decoded[1]! + 0.1) < 1e-6);
  output.dispose();
  assert.equal(worker.terminated, true);
});

test('local speech output cancels the worker and rejects oversized text before posting', async () => {
  const worker = new FakeWorker();
  const output = createLocalSpeechOutput({ workerFactory: () => worker });
  await assert.rejects(output.synthesize('x'.repeat(6_001)), /6,000 characters/i);
  assert.equal(worker.requests.length, 0);
  const abort = new AbortController();
  const pending = output.synthesize('Stop this audio.', abort.signal);
  abort.abort();
  await assert.rejects(pending, error => error instanceof Error && error.name === 'AbortError');
  assert.equal(worker.terminated, true);
  output.dispose();
});

test('late synthesis events cannot interrupt a newer turn and discarded audio is cleared', async () => {
  const old = new FakeWorker(), current = new FakeWorker();
  const workers = [old, current];
  const output = createLocalSpeechOutput({ workerFactory: () => workers.shift()! });
  const controller = new AbortController();
  const first = output.synthesize('First turn.', controller.signal);
  controller.abort();
  await assert.rejects(first, { name: 'AbortError' });
  const second = output.synthesize('Second turn.');
  old.onerror?.({} as ErrorEvent);
  old.onmessageerror?.({} as MessageEvent);
  const discarded = new Float32Array([0.5, -0.5]);
  old.respond({ type: 'result', requestId: 'speech-output-2', samples: discarded.buffer, sampleRate: 24_000 });
  assert.deepEqual([...discarded], [0, 0]);
  assert.equal(current.terminated, false);
  const request = current.requests.find(item => item.type === 'synthesize');
  if (request?.type !== 'synthesize') throw new Error('Expected synthesis request.');
  current.respond({ type: 'result', requestId: request.requestId, samples: new Float32Array([0.25]).buffer, sampleRate: 24_000 });
  assert.equal((await second).samples[0], 0.25);
  output.dispose();
});

test('local speech output turns synchronous worker creation failures into a safe rejected promise', async () => {
  const output = createLocalSpeechOutput({ workerFactory: () => { throw new Error('worker-src denied by host CSP'); } });
  await assert.rejects(output.synthesize('A short answer.'), /local speech model is unavailable/i);
  output.dispose();
});

test('local speech output rejects invalid sample rate and worker errors without leaking details', async () => {
  const worker = new FakeWorker();
  const output = createLocalSpeechOutput({ workerFactory: () => worker });
  const pending = output.synthesize('An answer.');
  const request = worker.requests.find(item => item.type === 'synthesize');
  assert.equal(request?.type, 'synthesize');
  if (request?.type !== 'synthesize') throw new Error('Expected local speech request.');
  worker.respond({ type: 'result', requestId: request.requestId, samples: new Float32Array([1]).buffer, sampleRate: 16_000 });
  await assert.rejects(pending, /generation failed/i);
  output.dispose();
});

test('a stalled local synthesis times out, terminates its worker and permits a fresh attempt', async () => {
  const stalled = new FakeWorker(), retry = new FakeWorker();
  const workers = [stalled, retry];
  const output = createLocalSpeechOutput({ timeoutMs: 20, workerFactory: () => workers.shift()! });
  await assert.rejects(output.synthesize('A stalled answer.'), /timed out/i);
  assert.equal(stalled.terminated, true);
  const pending = output.synthesize('A retry.');
  const request = retry.requests.find(item => item.type === 'synthesize');
  if (request?.type !== 'synthesize') throw new Error('Expected synthesis request.');
  retry.respond({ type: 'result', requestId: request.requestId, samples: new Float32Array([0.25]).buffer, sampleRate: 24_000 });
  assert.equal((await pending).samples[0], 0.25);
  output.dispose();
});

test('invalid returned audio is erased before rejecting', async () => {
  const worker = new FakeWorker();
  const output = createLocalSpeechOutput({ workerFactory: () => worker });
  const pending = output.synthesize('An answer.');
  const request = worker.requests.find(item => item.type === 'synthesize');
  if (request?.type !== 'synthesize') throw new Error('Expected synthesis request.');
  const samples = new Float32Array([0.5, -0.5]);
  worker.respond({ type: 'result', requestId: request.requestId, samples: samples.buffer, sampleRate: 16_000 });
  await assert.rejects(pending, /generation failed/i);
  assert.deepEqual([...samples], [0, 0]);
  output.dispose();
});
