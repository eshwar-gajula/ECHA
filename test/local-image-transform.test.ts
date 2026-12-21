import assert from 'node:assert/strict';
import test from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { inspectLocalImage, transformLocalImage } from '../src/local-image-transform.js';

function fixture() {
  const canvas = createCanvas(12, 8);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#dd2211'; ctx.fillRect(0, 0, 6, 8);
  return canvas;
}

test('local image conversion resizes real pixels and flattens transparency for JPEG', async () => {
  const png = fixture().toBuffer('image/png', { title: 'PRIVATE METADATA', comment: 'PRIVATE COMMENT' });
  assert.deepEqual(inspectLocalImage(png), { format: 'png', width: 12, height: 8 });
  const jpeg = await transformLocalImage(png, { format: 'jpeg', width: 6, height: 4, quality: 85 }, new AbortController().signal);
  assert.equal(jpeg.mediaType, 'image/jpeg');
  assert.deepEqual(inspectLocalImage(jpeg.bytes), { format: 'jpeg', width: 6, height: 4 });
  assert.doesNotMatch(Buffer.from(jpeg.bytes).toString('latin1'), /PRIVATE METADATA|PRIVATE COMMENT/u);
  const decoded = await loadImage(Buffer.from(jpeg.bytes));
  assert.equal(decoded.width, 6); assert.equal(decoded.height, 4);
  const result = await transformLocalImage(jpeg.bytes, { format: 'png' }, new AbortController().signal);
  assert.deepEqual(inspectLocalImage(result.bytes), { format: 'png', width: 6, height: 4 });
});

test('local image transform rejects invalid formats, bounds, options and cancellation', async () => {
  const png = fixture().toBuffer('image/png');
  for (const input of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), png.subarray(0, 24),
    Buffer.concat([png, Buffer.from('trailing')]), Buffer.alloc(8 * 1024 * 1024 + 1)]) {
    assert.throws(() => inspectLocalImage(input), /IMAGE_INPUT_INVALID/u);
  }
  const oversized = Buffer.from(png); oversized.writeUInt32BE(4097, 16);
  assert.throws(() => inspectLocalImage(oversized), /IMAGE_DIMENSIONS_EXCEEDED/u);
  for (const options of [{ format: 'png' as const, width: 3 }, { format: 'jpeg' as const, quality: 101 },
    { format: 'png' as const, quality: 90 }, { format: 'png' as const, width: 4096, height: 4096 }]) {
    await assert.rejects(transformLocalImage(png, options, new AbortController().signal), /IMAGE_OPTIONS_INVALID/u);
  }
  const abort = new AbortController(); abort.abort(new Error('cancelled'));
  await assert.rejects(transformLocalImage(png, { format: 'png' }, abort.signal), /cancelled/u);
  const during = new AbortController();
  const operation = transformLocalImage(png, { format: 'png' }, during.signal);
  during.abort(new Error('cancelled'));
  await assert.rejects(operation, /cancelled/u);
});
