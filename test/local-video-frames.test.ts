import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { readFile } from 'node:fs/promises';
import { createCanvas } from '@napi-rs/canvas';
import { createLocalVideoFrameExtractor } from '../src/local-video-frames.js';

const mp4 = Buffer.from([0, 0, 0, 20, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 105, 115, 111, 109]);
const png = createCanvas(8, 4).toBuffer('image/png', { title: 'private metadata' });

test('video extraction is opt-in and rejects unsafe inputs before spawning', async () => {
  assert.equal(createLocalVideoFrameExtractor(undefined).configured, false);
  assert.throws(() => createLocalVideoFrameExtractor('ffmpeg'), /VIDEO_EXTRACTOR_CONFIG_INVALID/u);
  const extractor = createLocalVideoFrameExtractor(process.execPath);
  assert.ok(extractor.configured);
  const signal = new AbortController().signal;
  for (const input of [{ bytes: Buffer.from('https://example.test/playlist'), seconds: 0 },
    { bytes: mp4, seconds: -1 }, { bytes: mp4, seconds: Infinity }, { bytes: Buffer.alloc(32 * 1024 * 1024 + 1), seconds: 0 }]) {
    await assert.rejects(extractor.extract(input, signal), /VIDEO_FRAME_INPUT_INVALID/u);
  }
  const abort = new AbortController(); abort.abort(new Error('cancelled'));
  await assert.rejects(extractor.extract({ bytes: mp4, seconds: 0 }, abort.signal), /cancelled/u);
});

test('fixed ffmpeg arguments use only isolated input and bounded sanitized PNG output', async () => {
  let args: string[] = [], input: Buffer | undefined, cwd = '';
  const launch = ((_exe: string, argv: string[], options: { cwd: string; shell: boolean }) => {
    args = argv; cwd = options.cwd; assert.equal(options.shell, false);
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), kill: () => true });
    const path = argv[argv.indexOf('-i') + 1]!;
    void readFile(path).then(bytes => { input = bytes; child.stdout.end(png); child.emit('close', 0); });
    return child as unknown as ChildProcess;
  }) as typeof spawn;
  const extractor = createLocalVideoFrameExtractor(process.execPath, launch); assert.ok(extractor.configured);
  const frame = await extractor.extract({ bytes: mp4, seconds: 2.5 }, new AbortController().signal);
  assert.deepEqual(input, mp4);
  assert.ok(cwd.includes('echa-video-frame-'));
  assert.equal(args[args.indexOf('-protocol_whitelist') + 1], 'file,pipe');
  assert.equal(args[args.indexOf('-f') + 1], 'mov');
  assert.equal(args[args.indexOf('-enable_drefs') + 1], '0');
  assert.equal(args[args.indexOf('-ss') + 1], '2.5');
  assert.equal(args.at(-1), 'pipe:1');
  assert.equal(frame.width, 8); assert.equal(frame.height, 4); assert.equal(frame.seconds, 2.5);
  assert.doesNotMatch(Buffer.from(frame.bytes).toString('latin1'), /private metadata/u);
});

test('cancellation terminates the child and malformed output fails closed', async () => {
  let started!: () => void, killed = false;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const launch = (() => {
    const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null, stdout: new PassThrough(), kill: () => { killed = true; child.emit('close', null); return true; } });
    started(); return child;
  }) as unknown as typeof spawn;
  const extractor = createLocalVideoFrameExtractor(process.execPath, launch); assert.ok(extractor.configured);
  const abort = new AbortController();
  const pending = extractor.extract({ bytes: mp4, seconds: 0 }, abort.signal);
  await ready; abort.abort(new Error('cancelled'));
  await assert.rejects(pending, /cancelled/u); assert.equal(killed, true);
  const invalid = (() => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), kill: () => true });
    setImmediate(() => { child.stdout.end(Buffer.from('invalid')); child.emit('close', 0); });
    return child;
  }) as unknown as typeof spawn;
  const broken = createLocalVideoFrameExtractor(process.execPath, invalid); assert.ok(broken.configured);
  await assert.rejects(broken.extract({ bytes: mp4, seconds: 0 }, new AbortController().signal), /VIDEO_FRAME_EXTRACTION_FAILED/u);
});

test('cancellation remains bounded when a child fails to close', async () => {
  let started!: () => void, kills = 0, detached = false;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const launch = (() => {
    const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null, stdout: new PassThrough(),
      kill: () => { kills++; return false; }, unref: () => { detached = true; } });
    started(); return child;
  }) as unknown as typeof spawn;
  const extractor = createLocalVideoFrameExtractor(process.execPath, launch); assert.ok(extractor.configured);
  const abort = new AbortController();
  const pending = extractor.extract({ bytes: mp4, seconds: 0 }, abort.signal);
  await ready; abort.abort(new Error('cancelled'));
  await assert.rejects(pending, /cancelled/u);
  assert.equal(kills, 1); assert.equal(detached, true);
});

test('real extractor subprocess closes before cancellation releases its temporary input', async () => {
  let started!: () => void, closed = false;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const launch = ((_: string, _args: string[], options: object) => {
    const child = spawn(process.execPath, ['-e', 'process.stdout.write("ready"); setInterval(() => {}, 1000)'], options);
    child.once('close', () => { closed = true; });
    child.stdout?.once('data', started);
    return child;
  }) as unknown as typeof spawn;
  const extractor = createLocalVideoFrameExtractor(process.execPath, launch); assert.ok(extractor.configured);
  const controller = new AbortController();
  const pending = extractor.extract({ bytes: mp4, seconds: 0 }, controller.signal);
  await ready;
  controller.abort(new Error('cancelled'));
  await assert.rejects(pending, /cancelled/u);
  assert.equal(closed, true);
});
