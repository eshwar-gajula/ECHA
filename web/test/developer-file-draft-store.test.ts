import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDeveloperFileDraftStore, developerFileDraftKey } from '../src/ui/developer-file-draft-store';
import { MAX_DEVELOPER_FILE_DRAFTS, type DeveloperFileDraft } from '../src/ui/developer-file-drafts';

function base(project: string, task: string, path: string): DeveloperFileDraft {
  return { key: developerFileDraftKey(project, task, path), path, text: 'saved', originalText: 'saved', originalSha256: 'a'.repeat(64) };
}

test('drafts survive task switching with original content and identity scoped to project and task', () => {
  const store = createDeveloperFileDraftStore(), a = base('p', 'a', 'src/a.ts'), b = base('p', 'b', 'src/a.ts'), c = base('q', 'a', 'src/a.ts');
  let notifications = 0; const unsubscribe = store.subscribe(() => notifications++);
  store.edit(a, 'edited A'); store.edit(b, 'edited B'); store.edit(c, 'edited C');
  store.edit({ ...a, originalText: 'new saved', originalSha256: 'b'.repeat(64) }, 'edited again');
  assert.equal(store.snapshot()[a.key]?.originalSha256, a.originalSha256);
  assert.equal(store.snapshot()[b.key]?.text, 'edited B'); assert.equal(store.snapshot()[c.key]?.text, 'edited C');
  store.discard(a.key, 'edited A'); assert.ok(store.snapshot()[a.key]);
  store.discard(a.key, 'edited again'); assert.equal(store.snapshot()[a.key], undefined);
  unsubscribe(); assert.equal(notifications, 5);
});

test('submission completion preserves newer edits and cannot affect a new session', () => {
  const store = createDeveloperFileDraftStore(), a = base('p', 'a', 'a.ts'), b = base('p', 'b', 'a.ts');
  store.edit(a, 'first'); const first = store.begin(a.key); assert.ok(first);
  assert.equal(store.begin(a.key), undefined); store.discard(a.key, 'first'); assert.ok(store.snapshot()[a.key]);
  store.edit(a, 'second'); store.edit(b, 'other'); store.finish(a.key, first, true);
  assert.equal(store.snapshot()[a.key]?.text, 'second'); assert.equal(store.snapshot()[b.key]?.text, 'other');
  const second = store.begin(a.key); assert.ok(second); store.clear(); store.edit(a, 'new session');
  store.finish(a.key, second, true); assert.equal(store.snapshot()[a.key]?.text, 'new session');
  const third = store.begin(a.key); assert.ok(third); store.finish(a.key, third, false);
  assert.equal(store.snapshot()[a.key]?.text, 'new session'); assert.equal(store.isSubmitting(a.key), false);
  const fourth = store.begin(a.key); assert.ok(fourth); store.finish(a.key, fourth, true);
  assert.equal(store.snapshot()[a.key], undefined);
});

test('retention is bounded without evicting drafts and reverting releases capacity', () => {
  const store = createDeveloperFileDraftStore();
  for (let i = 0; i < MAX_DEVELOPER_FILE_DRAFTS; i++) store.edit(base('p', 'a', `${i}.ts`), 'edited');
  const overflow = base('p', 'a', 'overflow.ts'); store.edit(overflow, 'edited');
  assert.equal(store.snapshot()[overflow.key], undefined);
  store.edit(base('p', 'a', '0.ts'), 'saved'); store.edit(overflow, 'edited');
  assert.equal(store.snapshot()[overflow.key]?.text, 'edited');
});
