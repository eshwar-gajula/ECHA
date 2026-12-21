import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStreamingResponseStore } from '../src/ui/streaming-response-store.js';

test('publishes only changed snapshots and clears the active streaming conversation', () => {
  const store = createStreamingResponseStore();
  let notifications = 0;
  const unsubscribe = store.subscribe(() => { notifications += 1; });
  const initial = store.getSnapshot();

  const owner = store.begin('conversation-a');
  const started = store.getSnapshot();
  assert.notEqual(started, initial);
  assert.deepEqual(started, { conversationId: 'conversation-a', text: '' });
  store.setText('## Partial', owner);
  assert.deepEqual(store.getSnapshot(), { conversationId: 'conversation-a', text: '## Partial' });
  store.setText('## Partial', owner);
  assert.equal(notifications, 2);
  store.clear();
  assert.deepEqual(store.getSnapshot(), { conversationId: null, text: '' });
  assert.equal(notifications, 3);
  unsubscribe();
  store.begin('conversation-b');
  assert.equal(notifications, 3);
});

test('late chunks and cleanup cannot overwrite a newer stream or revive a cleared one', () => {
  const store = createStreamingResponseStore();
  const first = store.begin('a');
  const second = store.begin('b');
  store.setText('current', second);
  store.setText('late', first);
  store.clear(first);
  assert.deepEqual(store.getSnapshot(), { conversationId: 'b', text: 'current' });
  store.clear();
  store.setText('after disconnect', second);
  assert.deepEqual(store.getSnapshot(), { conversationId: null, text: '' });
});
