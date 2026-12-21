import assert from 'node:assert/strict';
import test from 'node:test';
import { localImageDownloadName, MAX_LOCAL_IMAGE_BYTES, validateLocalImageFile, validateLocalImageOptions } from '../src/image-transform';

test('local image input limits accept only nonempty PNG and JPEG files', () => {
  assert.equal(validateLocalImageFile({ type: 'image/png', size: MAX_LOCAL_IMAGE_BYTES }), null);
  assert.equal(validateLocalImageFile({ type: 'image/jpeg', size: 1 }), null);
  for (const file of [{ type: 'image/gif', size: 1 }, { type: 'image/png', size: 0 },
    { type: 'image/png', size: MAX_LOCAL_IMAGE_BYTES + 1 }, { type: '', size: 20 }]) assert.ok(validateLocalImageFile(file));
});

test('resize requires paired bounded integer dimensions and JPEG-only quality', () => {
  assert.equal(validateLocalImageOptions({ format: 'png' }), null);
  assert.equal(validateLocalImageOptions({ format: 'jpeg', width: 4000, height: 3000, quality: 100 }), null);
  for (const options of [{ format: 'png', width: 10 }, { format: 'png', width: 4096, height: 4096 },
    { format: 'png', width: 0, height: 1 }, { format: 'png', width: 1.5, height: 1 },
    { format: 'png', width: 4097, height: 1 }, { format: 'png', quality: 90 },
    { format: 'jpeg', quality: 101 }, { format: 'jpeg', quality: Number.NaN }] as const) {
    assert.ok(validateLocalImageOptions(options));
  }
});

test('download names cannot contain paths and use the selected output extension', () => {
  assert.equal(localImageDownloadName('photo.png', 'jpeg'), 'photo.jpg');
  assert.equal(localImageDownloadName('..\\folder/photo.jpeg', 'png'), '_folder_photo.png');
  assert.equal(localImageDownloadName('...', 'png'), 'image.png');
});
