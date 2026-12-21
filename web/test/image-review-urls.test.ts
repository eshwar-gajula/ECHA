import assert from 'node:assert/strict';
import test from 'node:test';
import { createImageReviewUrls } from '../src/ui/image-review-urls';

test('image review owns independent previews and revokes replacements and both slots', () => {
  const revoked: string[] = [];
  let next = 0;
  const urls = createImageReviewUrls({
    createObjectURL: () => `blob:fixture-${++next}`,
    revokeObjectURL: url => { revoked.push(url); },
  });
  const image = new Blob(['fixture'], { type: 'image/png' });
  assert.equal(urls.replace(0, image), 'blob:fixture-1');
  assert.equal(urls.replace(1, image), 'blob:fixture-2');
  assert.equal(urls.replace(0, image), 'blob:fixture-3');
  assert.equal(urls.current(1), 'blob:fixture-2');
  assert.deepEqual(revoked, ['blob:fixture-1']);
  urls.clear();
  urls.clear();
  assert.deepEqual(revoked, ['blob:fixture-1', 'blob:fixture-3', 'blob:fixture-2']);
  assert.equal(urls.current(0), null);
  assert.equal(urls.current(1), null);
});

test('failed preview creation leaves the prior URL available for explicit cleanup', () => {
  const revoked: string[] = [];
  let fail = false;
  const urls = createImageReviewUrls({
    createObjectURL: () => { if (fail) throw new Error('unavailable'); return 'blob:fixture'; },
    revokeObjectURL: url => { revoked.push(url); },
  });
  urls.replace(0, new Blob(['first']));
  fail = true;
  assert.throws(() => urls.replace(0, new Blob(['second'])), /unavailable/);
  assert.equal(urls.current(0), 'blob:fixture');
  urls.replace(0, null);
  assert.deepEqual(revoked, ['blob:fixture']);
});
