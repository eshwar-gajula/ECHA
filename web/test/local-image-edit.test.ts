import assert from 'node:assert/strict';
import test from 'node:test';
import { initialLocalImageEditDraft, MAX_LOCAL_EDIT_SOURCE_BYTES, validateLocalImageEditDraft,
  validateLocalImageEditSource } from '../src/ui/local-image-edit-validation.js';

test('image edit validates endpoint bounds and optional seed', () => {
  const draft = { ...initialLocalImageEditDraft, prompt: '  Change the sky  ', width: '256', height: '1024', steps: '50', seed: '2147483647' };
  assert.deepEqual(validateLocalImageEditDraft(draft).input, {
    prompt: 'Change the sky', width: 256, height: 1024, steps: 50, denoising: 0.5, seed: 2147483647
  });
  for (const denoising of ['0', '1', '.25', '0.75']) assert.ok(validateLocalImageEditDraft({ ...draft, denoising }).input);
  for (const denoising of ['', '-0.1', '1.01', 'Infinity', '1e0', 'NaN']) {
    const result = validateLocalImageEditDraft({ ...draft, denoising });
    assert.equal(result.input, null); assert.ok(result.errors.denoising);
  }
  const invalid = validateLocalImageEditDraft({ ...draft, prompt: '', width: '257', steps: '51', seed: '-1' });
  assert.deepEqual(Object.keys(invalid.errors).sort(), ['prompt', 'seed', 'steps', 'width']);
});

test('image edit source accepts bounded PNG and JPEG envelopes and rejects mismatches', async () => {
  const png = pngHeader(256, 256);
  const jpeg = jpegHeader(256, 256);
  assert.equal(await validateLocalImageEditSource(new Blob([png], { type: 'image/png' })), true);
  assert.equal(await validateLocalImageEditSource(new Blob([jpeg], { type: 'image/jpeg' })), true);
  assert.equal(await validateLocalImageEditSource(new Blob([png], { type: 'image/jpeg' })), false);
  assert.equal(await validateLocalImageEditSource(new Blob([png], { type: 'text/plain' })), false);
  assert.equal(await validateLocalImageEditSource(new Blob([png.slice(0, 8)], { type: 'image/png' })), false);
  assert.equal(await validateLocalImageEditSource(new Blob([png, new Uint8Array(MAX_LOCAL_EDIT_SOURCE_BYTES)], { type: 'image/png' })), false);
});

function pngHeader(width: number, height: number, animated = false): Uint8Array {
  const bytes = new Uint8Array(animated ? 69 : 57);
  const view = new DataView(bytes.buffer);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  view.setUint32(8, 13); view.setUint32(12, 0x49484452);
  view.setUint32(16, width); view.setUint32(20, height);
  bytes[24] = 8; bytes[25] = 6;
  let offset = 33;
  if (animated) { view.setUint32(offset + 4, 0x6163544c); offset += 12; }
  // One byte of synthetic IDAT and an IEND envelope.
  const result = new Uint8Array(bytes.length + 1);
  result.set(bytes);
  const out = new DataView(result.buffer);
  out.setUint32(offset, 1); out.setUint32(offset + 4, 0x49444154); result[offset + 8] = 1;
  out.setUint32(offset + 13, 0); out.setUint32(offset + 17, 0x49454e44);
  for (let at = 8; at + 12 <= result.length;) {
    const size = out.getUint32(at);
    let crc = 0xffffffff;
    for (let i = at + 4; i < at + 8 + size; i++) {
      crc ^= result[i]!;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    out.setUint32(at + 8 + size, (crc ^ 0xffffffff) >>> 0);
    at += size + 12;
  }
  return result;
}

function jpegHeader(width: number, height: number): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255,
    1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 1, 0xff, 0xd9]);
}

test('image source rejects oversized dimensions, animation, malformed chunks and JPEG headers', async () => {
  const validate = (bytes: Uint8Array, type: string) => validateLocalImageEditSource(new Blob([Uint8Array.from(bytes)], { type }));
  for (const [make, type] of [[pngHeader, 'image/png'], [jpegHeader, 'image/jpeg']] as const) {
    assert.equal(await validate(make(4000, 3000), type), true);
    for (const [width, height] of [[4097, 1], [4000, 3001], [0, 256], [256, 0]]) {
      assert.equal(await validate(make(width, height), type), false);
    }
    assert.equal(await validate(make(256, 256).slice(0, 15), type), false);
  }
  assert.equal(await validate(pngHeader(256, 256, true), 'image/png'), false);
  const malformedPng = pngHeader(256, 256); malformedPng[8] = 0xff;
  assert.equal(await validate(malformedPng, 'image/png'), false);
  const malformedJpeg = jpegHeader(256, 256); malformedJpeg[4] = 0xff;
  assert.equal(await validate(malformedJpeg, 'image/jpeg'), false);
  const noEoi = jpegHeader(256, 256); noEoi[noEoi.length - 1] = 0;
  assert.equal(await validate(noEoi, 'image/jpeg'), false);
  const noSof = jpegHeader(256, 256); noSof[3] = 0xe1;
  assert.equal(await validate(noSof, 'image/jpeg'), false);
});
