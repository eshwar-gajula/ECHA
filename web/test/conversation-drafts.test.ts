import assert from 'node:assert/strict';
import test from 'node:test';
import { conversationDraftKey, createConversationDraftStore } from '../src/conversation-drafts.js';

test('drafts are isolated across projects, conversations and unsaved conversations', () => {
  const store = createConversationDraftStore().getState();
  const first = conversationDraftKey('project-a', 'chat-1')!;
  const second = conversationDraftKey('project-a', 'chat-2')!;
  const other = conversationDraftKey('project-b', 'chat-1')!;
  const fresh = conversationDraftKey('project-a', null)!;
  assert.equal(conversationDraftKey(null, 'chat-1'), null);
  store.update(first, 'first');
  store.update(second, 'second');
  store.update(other, 'other');
  store.update(fresh, 'new');
  store.update(null, 'discard');
  store.update(first, current => current + ' draft');
  assert.deepEqual(store.drafts, {}); // The store snapshot is immutable.
  const live = createConversationDraftStore();
  live.getState().update(first, 'first');
  live.getState().update(second, 'second');
  live.getState().update(other, 'other');
  live.getState().update(fresh, 'new');
  assert.deepEqual(live.getState().drafts, { [first]: 'first', [second]: 'second', [other]: 'other', [fresh]: 'new' });
  live.getState().clear();
  assert.deepEqual(live.getState().drafts, {});
});

test('moving a newly created conversation draft preserves existing edits and clears only its scope', () => {
  const store = createConversationDraftStore();
  const fresh = conversationDraftKey('p', null)!;
  const created = conversationDraftKey('p', 'c')!;
  const other = conversationDraftKey('p', 'other')!;
  store.getState().update(fresh, 'pending');
  store.getState().update(other, 'unrelated');
  store.getState().move(fresh, created);
  assert.deepEqual(store.getState().drafts, { [created]: 'pending', [other]: 'unrelated' });
  store.getState().update(fresh, 'new');
  store.getState().move(fresh, created);
  assert.deepEqual(store.getState().drafts, { [created]: 'pending', [other]: 'unrelated', [fresh]: 'new' });
  store.getState().update(created, '');
  assert.deepEqual(store.getState().drafts, { [other]: 'unrelated', [fresh]: 'new' });
});

test('a confirmed save never clears a newer draft or another scope', () => {
  const store = createConversationDraftStore();
  const target = conversationDraftKey('p', 'c')!;
  const other = conversationDraftKey('other', 'c')!;
  store.getState().update(target, 'submitted');
  store.getState().update(other, 'private');
  store.getState().update(target, 'new edit');
  store.getState().clearIfUnchanged(target, 'submitted');
  assert.deepEqual(store.getState().drafts, { [target]: 'new edit', [other]: 'private' });
  store.getState().clearIfUnchanged(target, 'new edit');
  assert.deepEqual(store.getState().drafts, { [other]: 'private' });
  store.getState().clearIfUnchanged(null, 'private');
});

test('conversation creation moves the submitted snapshot while retaining edits made during creation', () => {
  const store = createConversationDraftStore();
  const source = conversationDraftKey('p', null)!;
  const target = conversationDraftKey('p', 'created')!;
  store.getState().update(source, 'new draft');
  store.getState().moveSnapshot(source, target, 'submitted');
  assert.deepEqual(store.getState().drafts, { [source]: 'new draft', [target]: 'submitted' });
  store.getState().update(target, 'edited after navigation');
  store.getState().clearIfUnchanged(target, 'submitted');
  assert.equal(store.getState().drafts[target], 'edited after navigation');
});

test('moving a snapshot clears an unchanged source and preserves an existing destination', () => {
  const store = createConversationDraftStore();
  const source = conversationDraftKey('p', null)!;
  const target = conversationDraftKey('p', 'created')!;
  store.getState().update(source, 'first');
  store.getState().update(target, 'existing');
  store.getState().moveSnapshot(source, target, 'first');
  assert.deepEqual(store.getState().drafts, { [source]: 'first', [target]: 'existing' });
  store.getState().clearIfUnchanged(target, 'existing');
  store.getState().moveSnapshot(source, target, 'first');
  assert.deepEqual(store.getState().drafts, { [target]: 'first' });
});
