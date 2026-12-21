import assert from 'node:assert/strict';
import test from 'node:test';
import { canAddVideoFrame, isTimestampWithinVideo, isVideoFramePreview, isVideoFrameSource, MAX_VIDEO_FRAME_DRAFT_BYTES, MAX_VIDEO_FRAME_PREVIEW_BYTES, MAX_VIDEO_FRAME_SOURCE_BYTES, parseVideoFrameSeconds, videoFrameDuration, videoPositionTimestamp } from '../src/ui/video-frame-validation.js';

test('local preview seeks require finite metadata and exclude the end of the video', () => {
  for (const duration of [NaN, Infinity, -1, 0]) assert.equal(videoFrameDuration(duration), null);
  assert.equal(videoFrameDuration(12.5), 12.5);
  assert.equal(isTimestampWithinVideo(12.499, 12.5), true);
  assert.equal(isTimestampWithinVideo(12.5, 12.5), false);
  assert.equal(videoPositionTimestamp(1.23456, 12.5), '1.235');
  assert.equal(videoPositionTimestamp(12.4999, 12.5), null, 'Rounding must not seek past the final frame.');
  for (const position of [NaN, Infinity, -1, 3601]) assert.equal(videoPositionTimestamp(position, 4000), null);
});

test('timestamps are bounded decimal seconds', () => {
  for (const [value, expected] of [['0', 0], ['3600', 3600], ['12.25', 12.25], ['0.5', 0.5], ['3599.999', 3599.999]] as const)
    assert.equal(parseVideoFrameSeconds(value), expected);
  for (const value of ['', '-1', '3600.1', 'Infinity', '1e2', '0x10', 'NaN', '.5', '1.', '01', ' 1', '1.0001']) assert.equal(parseVideoFrameSeconds(value), null);
});

test('preview and chat attachment byte limits are independent', async () => {
  const header = new Uint8Array(24); header.set([137, 80, 78, 71, 13, 10, 26, 10]);
  header.set([73, 72, 68, 82], 12); const view = new DataView(header.buffer);
  view.setUint32(16, 768); view.setUint32(20, 768);
  const image = (size: number) => new Blob([header, new Uint8Array(size - header.length)], { type: 'image/png' });
  assert.equal(canAddVideoFrame(image(MAX_VIDEO_FRAME_DRAFT_BYTES)), true);
  const large = image(MAX_VIDEO_FRAME_DRAFT_BYTES + 1);
  assert.equal(await isVideoFramePreview(large), true); assert.equal(canAddVideoFrame(large), false);
  assert.equal(await isVideoFramePreview(image(MAX_VIDEO_FRAME_PREVIEW_BYTES)), true);
  assert.equal(await isVideoFramePreview(image(MAX_VIDEO_FRAME_PREVIEW_BYTES + 1)), false);
});

test('video source requires a bounded MP4 file type box', async () => {
  const header = new Uint8Array([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0]);
  assert.equal(await isVideoFrameSource(new Blob([header], { type: 'video/mp4' })), true);
  assert.equal(await isVideoFrameSource(new Blob([header], { type: 'text/plain' })), false);
  assert.equal(await isVideoFrameSource(new Blob([header, new Uint8Array(MAX_VIDEO_FRAME_SOURCE_BYTES)], { type: 'video/mp4' })), false);
  const invalid = header.slice(); invalid[4] = 0;
  assert.equal(await isVideoFrameSource(new Blob([invalid], { type: 'video/mp4' })), false);
});

test('frame preview requires a bounded PNG with expected dimensions', async () => {
  const header = new Uint8Array(24); header.set([137, 80, 78, 71, 13, 10, 26, 10]);
  header.set([73, 72, 68, 82], 12); const view = new DataView(header.buffer);
  view.setUint32(16, 768); view.setUint32(20, 432);
  assert.equal(await isVideoFramePreview(new Blob([header], { type: 'image/png' })), true);
  assert.equal(await isVideoFramePreview(new Blob([header], { type: 'image/jpeg' })), false);
  view.setUint32(16, 769);
  assert.equal(await isVideoFramePreview(new Blob([header], { type: 'image/png' })), false);
  view.setUint32(16, 0);
  assert.equal(await isVideoFramePreview(new Blob([header], { type: 'image/png' })), false);
});
