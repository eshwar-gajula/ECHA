import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocalAudioPreview } from '../src/ui/local-audio-preview';

test('audio preview revokes old URLs on replacement and clear is idempotent', () => {
  const revoked: string[] = [];
  let counter = 0;
  const preview = createLocalAudioPreview({
    createObjectURL: () => `blob:audio-${++counter}`,
    revokeObjectURL: url => { revoked.push(url); },
  });
  assert.equal(preview.replace(new Blob(['one'])), 'blob:audio-1');
  assert.equal(preview.replace(new Blob(['two'])), 'blob:audio-2');
  assert.deepEqual(revoked, ['blob:audio-1']);
  preview.clear(); preview.clear();
  assert.equal(preview.current(), null);
  assert.deepEqual(revoked, ['blob:audio-1', 'blob:audio-2']);
});

test('failed URL creation preserves the active preview until released', () => {
  let fail = false;
  const revoked: string[] = [];
  const preview = createLocalAudioPreview({
    createObjectURL: () => { if (fail) throw new Error('unavailable'); return 'blob:audio'; },
    revokeObjectURL: url => { revoked.push(url); },
  });
  preview.replace(new Blob()); fail = true;
  assert.throws(() => preview.replace(new Blob()), /unavailable/u);
  assert.equal(preview.current(), 'blob:audio');
  preview.clear(); assert.deepEqual(revoked, ['blob:audio']);
});
