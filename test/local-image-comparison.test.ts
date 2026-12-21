import assert from 'node:assert/strict';
import test from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { compareLocalImages } from '../src/local-image-comparison.js';
import { inspectLocalImage } from '../src/local-image-transform.js';

function image(changed = false, width = 4) {
  const canvas = createCanvas(width, 2);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, width, 2);
  if (changed) { ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 1, 1); }
  return canvas.toBuffer('image/png');
}

test('comparison measures exact RGBA differences and optionally returns a grayscale PNG', async () => {
  const signal = new AbortController().signal;
  const same = await compareLocalImages(image(), image(), {}, signal);
  assert.deepEqual(same, { width: 4, height: 2, pixels: 8, changedPixels: 0, changedFraction: 0,
    meanAbsoluteChannelDifference: 0, maxChannelDifference: 0 });
  const result = await compareLocalImages(image(), image(true), { difference: true }, signal);
  assert.equal(result.changedPixels, 1); assert.equal(result.changedFraction, 1 / 8);
  assert.equal(result.meanAbsoluteChannelDifference, 255 / 32); assert.equal(result.maxChannelDifference, 255);
  assert.equal(result.difference?.mediaType, 'image/png');
  assert.deepEqual(inspectLocalImage(result.difference!.bytes), { format: 'png', width: 4, height: 2 });
  const jpeg = createCanvas(4, 2).toBuffer('image/jpeg');
  assert.equal((await compareLocalImages(jpeg, jpeg, {}, signal)).changedPixels, 0);
});

test('comparison rejects mismatched dimensions, invalid bytes, and cancellation', async () => {
  const signal = new AbortController().signal;
  await assert.rejects(compareLocalImages(image(), image(false, 5), {}, signal), /IMAGE_DIMENSIONS_MISMATCH/u);
  await assert.rejects(compareLocalImages(image(), Buffer.from('<svg/>'), {}, signal), /IMAGE_INPUT_INVALID/u);
  const abort = new AbortController(); abort.abort(new Error('cancelled'));
  await assert.rejects(compareLocalImages(image(), image(), {}, abort.signal), /cancelled/u);
  const during = new AbortController();
  const work = compareLocalImages(image(), image(true), {}, during.signal);
  during.abort(new Error('cancelled'));
  await assert.rejects(work, /cancelled/u);
});
