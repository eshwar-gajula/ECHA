import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createNewFileDraftStore, MAX_NEW_FILE_DRAFTS, newFileDraftScope, newFileDraftValid } from '../src/ui/developer-new-file-drafts';

test('new file drafts are scoped to project and task and keep their original directory', () => {
  const store = createNewFileDraftStore(), first = newFileDraftScope('p', 'a'), second = newFileDraftScope('p', 'b');
  assert.notEqual(first, newFileDraftScope('other', 'a'));
  assert.equal(store.open(first, 'src'), true);
  store.edit(first, { name: 'new.ts', content: 'export {};' });
  assert.equal(store.open(first, 'other'), false);
  assert.equal(store.open(second, ''), true);
  assert.equal(store.snapshot()[first]?.directory, 'src');
  assert.equal(store.snapshot()[first]?.content, 'export {};');
  assert.equal(store.snapshot()[second]?.directory, '');
});

test('late submissions cannot clear another scope or a draft opened after logout', () => {
  const store = createNewFileDraftStore(), key = newFileDraftScope('p', 'a'), other = newFileDraftScope('p', 'b');
  store.open(key, 'src'); store.edit(key, { name: 'a.ts' });
  const pending = store.begin(key); assert.ok(pending);
  assert.equal(store.begin(key), undefined); store.discard(key); assert.ok(store.snapshot()[key]);
  store.open(other, 'tests'); store.finish(key, pending, 'Retry');
  assert.equal(store.snapshot()[key]?.error, 'Retry'); assert.ok(store.snapshot()[other]);
  const retry = store.begin(key); assert.ok(retry); store.clear(); store.open(key, 'new');
  store.finish(key, retry); assert.equal(store.snapshot()[key]?.directory, 'new');
});

test('drafts validate filenames and UTF-8 size and never evict unsaved work', () => {
  const store = createNewFileDraftStore();
  for (let i = 0; i < MAX_NEW_FILE_DRAFTS; i++) assert.ok(store.open(String(i), ''));
  assert.equal(store.open('overflow', ''), false);
  const base = store.snapshot()['0']!;
  for (const name of ['', '.', '..', 'a/b', 'a\\b', 'C:foo', 'x\0y']) assert.equal(newFileDraftValid({ ...base, name }), false);
  assert.equal(newFileDraftValid({ ...base, name: 'valid.ts', content: 'é'.repeat(32768) }), true);
  assert.equal(newFileDraftValid({ ...base, name: 'valid.ts', content: 'é'.repeat(32769) }), false);
});

test('discard confirmation is bound to the exact draft and cannot remove a newer or submitting draft', () => {
  const store = createNewFileDraftStore();
  store.open('key', 'src');
  const original = store.snapshot().key!;
  store.edit('key', { name: 'new.ts' });
  assert.equal(store.discardConfirmed('key', original), false);
  const current = store.snapshot().key!;
  const pending = store.begin('key')!;
  assert.equal(store.discardConfirmed('key', current), false);
  assert.equal(store.discardConfirmed('key', pending), false);
  store.finish('key', pending, 'Retry');
  assert.equal(store.discardConfirmed('key', store.snapshot().key!), true);
  assert.equal(store.snapshot().key, undefined);
});
