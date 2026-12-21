import assert from 'node:assert/strict';
import test from 'node:test';
import { captureDimensions, createCaptureReview, createCaptureSession, MAX_CAPTURE_BYTES, watchCapturePageVisibility } from '../src/ui/media-capture-session.js';

class Track extends EventTarget {
  stopped = 0;
  stop() { this.stopped++; }
}
function fixture() {
  const track = new Track();
  return { track, stream: { getTracks: () => [track] } };
}

test('review owns a bounded PNG until explicit acceptance or discard and revokes replaced URLs', () => {
  const revoked: string[] = [];
  let sequence = 0;
  const review = createCaptureReview({ createObjectURL: () => `blob:${++sequence}`, revokeObjectURL: url => revoked.push(url) });
  const png = new Blob(['pixels'], { type: 'image/png' });
  assert.equal(review.get(), null);
  assert.equal(review.stage(png, 'camera'), 'blob:1');
  assert.deepEqual(review.get(), { blob: png, kind: 'camera', url: 'blob:1' });
  assert.throws(() => review.stage(new Blob(['wrong'], { type: 'image/jpeg' }), 'screen'), /CAPTURE_TOO_LARGE/);
  assert.throws(() => review.stage(new Blob([new Uint8Array(MAX_CAPTURE_BYTES + 1)], { type: 'image/png' }), 'screen'), /CAPTURE_TOO_LARGE/);
  assert.equal(review.get()?.url, 'blob:1', 'Invalid replacement preserves the current review.');
  assert.equal(review.stage(png, 'screen'), 'blob:2');
  review.discard(); review.discard();
  assert.equal(review.get(), null);
  assert.deepEqual(revoked, ['blob:1', 'blob:2']);
});

test('capture owns one stream, returns one PNG and releases tracks', async () => {
  const { track, stream } = fixture();
  const kinds: string[] = [];
  const session = createCaptureSession({ acquire: async kind => { kinds.push(kind); return stream; },
    frame: async () => new Blob(['pixels'], { type: 'image/png' }) }, () => assert.fail('Unexpected ended event'));
  assert.deepEqual(kinds, []);
  assert.equal(await session.start('camera'), stream);
  assert.equal((await session.capture())?.type, 'image/png');
  assert.equal(await session.capture(), null);
  session.stop();
  assert.equal(track.stopped, 1); assert.deepEqual(kinds, ['camera']);
});

test('late permission and late frames are discarded after cancellation', async () => {
  const { track, stream } = fixture();
  let resolvePermission!: (value: typeof stream) => void;
  const session = createCaptureSession({ acquire: () => new Promise(resolve => { resolvePermission = resolve; }),
    frame: async () => new Blob(['pixels'], { type: 'image/png' }) }, () => {});
  const pending = session.start('screen'); session.stop(); resolvePermission(stream);
  assert.equal(await pending, null); assert.equal(track.stopped, 1);
  const second = fixture();
  let resolveFrame!: (value: Blob) => void;
  const frames = createCaptureSession({ acquire: async () => second.stream,
    frame: () => new Promise(resolve => { resolveFrame = resolve; }) }, () => {});
  await frames.start('screen'); const frame = frames.capture(); frames.stop();
  resolveFrame(new Blob(['pixels'], { type: 'image/png' }));
  assert.equal(await frame, null); assert.equal(second.track.stopped, 1);
});

test('track ending and invalid output release resources', async () => {
  const { track, stream } = fixture(); let ended = 0;
  const session = createCaptureSession({ acquire: async () => stream,
    frame: async () => new Blob([new Uint8Array(MAX_CAPTURE_BYTES + 1)], { type: 'image/png' }) }, () => { ended++; });
  await session.start('screen'); track.dispatchEvent(new Event('ended'));
  assert.equal(ended, 1); assert.equal(track.stopped, 1);
  const next = fixture();
  const oversized = createCaptureSession({ acquire: async () => next.stream,
    frame: async () => new Blob([new Uint8Array(MAX_CAPTURE_BYTES + 1)], { type: 'image/png' }) }, () => {});
  await oversized.start('camera'); await assert.rejects(oversized.capture(), /CAPTURE_TOO_LARGE/u);
  assert.equal(next.track.stopped, 1);
});

test('capture dimensions preserve aspect and reject unavailable video', () => {
  assert.deepEqual(captureDimensions(3840, 2160), { width: 1600, height: 900 });
  assert.deepEqual(captureDimensions(640, 480), { width: 640, height: 480 });
  assert.equal(captureDimensions(0, 100), null); assert.equal(captureDimensions(Infinity, 100), null);
});

test('page backgrounding and exit release capture and discard pending permission', async () => {
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
  const window = new EventTarget();
  const { track, stream } = fixture();
  let resolvePermission!: (value: typeof stream) => void;
  const session = createCaptureSession({ acquire: () => new Promise(resolve => { resolvePermission = resolve; }),
    frame: async () => new Blob(['pixels'], { type: 'image/png' }) }, () => {});
  let hidden = 0;
  const detach = watchCapturePageVisibility(page as unknown as Document, window as unknown as Window, () => { hidden++; session.stop(); });
  const pending = session.start('camera');
  page.dispatchEvent(new Event('visibilitychange'));
  assert.equal(hidden, 0);
  page.visibilityState = 'hidden';
  page.dispatchEvent(new Event('visibilitychange'));
  resolvePermission(stream);
  assert.equal(await pending, null);
  assert.equal(track.stopped, 1);
  assert.equal(hidden, 1);
  const started = session.start('screen'); resolvePermission(stream); await started;
  window.dispatchEvent(new Event('pagehide'));
  assert.equal(track.stopped, 2);
  assert.equal(hidden, 2);
  detach();
  window.dispatchEvent(new Event('pagehide'));
  page.dispatchEvent(new Event('visibilitychange'));
  assert.equal(hidden, 2);
});

test('backgrounding during image encoding prevents a late image from being staged', async () => {
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
  const window = new EventTarget();
  const { track, stream } = fixture();
  let resolveFrame!: (value: Blob) => void;
  const session = createCaptureSession({ acquire: async () => stream,
    frame: () => new Promise(resolve => { resolveFrame = resolve; }) }, () => {});
  const detach = watchCapturePageVisibility(page as unknown as Document, window as unknown as Window, session.stop);
  await session.start('screen');
  const frame = session.capture();
  page.visibilityState = 'hidden'; page.dispatchEvent(new Event('visibilitychange'));
  resolveFrame(new Blob(['pixels'], { type: 'image/png' }));
  assert.equal(await frame, null);
  assert.equal(track.stopped, 1);
  detach();
});
