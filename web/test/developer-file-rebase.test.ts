import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rebaseDeveloperFileDraft } from '../src/ui/developer-file-rebase';
import { createDeveloperFileDraftStore } from '../src/ui/developer-file-draft-store';

test('rebase merges independent line edits and preserves line endings', () => {
  const base = 'one\r\ntwo\r\nthree\r\n';
  assert.equal(rebaseDeveloperFileDraft(base, 'ONE\r\ntwo\r\nthree\r\n', 'one\r\ntwo\r\nTHREE\r\n'), 'ONE\r\ntwo\r\nTHREE\r\n');
  assert.equal(rebaseDeveloperFileDraft(base, 'one\r\ninsert\r\ntwo\r\nthree\r\n', 'one\r\ntwo\r\nTHREE\r\n'), 'one\r\ninsert\r\ntwo\r\nTHREE\r\n');
  assert.equal(rebaseDeveloperFileDraft(base, 'one\r\ntwo\r\n', 'ONE\r\ntwo\r\nthree\r\n'), 'ONE\r\ntwo\r\n');
});

test('overlaps, competing insertions, binary and oversized drafts are preserved for manual review', () => {
  assert.equal(rebaseDeveloperFileDraft('a\nb\n', 'a\nB\n', 'a\nother\n'), null);
  assert.equal(rebaseDeveloperFileDraft('a\nb\n', 'a\nx\nb\n', 'a\ny\nb\n'), null);
  assert.equal(rebaseDeveloperFileDraft('a', 'a\0', 'b'), null);
  assert.equal(rebaseDeveloperFileDraft('a', 'x'.repeat(65_537), 'b'), null);
  assert.equal(rebaseDeveloperFileDraft('a', 'b', 'b'), 'b');
});

test('accepting a rebase is bound to the exact draft and cannot race a submission', () => {
  const store = createDeveloperFileDraftStore();
  const draft = { key: 'key', path: 'a.ts', originalText: 'a\nb\n', originalSha256: 'a'.repeat(64), text: 'A\nb\n' };
  store.edit(draft, draft.text);
  const original = store.snapshot().key!;
  const saved = { text: 'a\nB\n', sha256: 'b'.repeat(64) };
  store.edit(draft, 'newer draft');
  assert.equal(store.rebase('key', original, saved, 'merged'), false);
  const current = store.snapshot().key!;
  const pending = store.begin('key')!;
  assert.equal(store.rebase('key', current, saved, 'merged'), false);
  store.finish('key', pending, false);
  assert.equal(store.rebase('key', current, saved, 'merged'), true);
  assert.deepEqual(store.snapshot().key, { ...current, text: 'merged', originalText: saved.text, originalSha256: saved.sha256 });
});
