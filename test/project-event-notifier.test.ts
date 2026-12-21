import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { ProjectEventNotifier } from '../src/project-event-notifier.js';
import { Store } from '../src/storage.js';

test('project notifications wake only matching waiters and close or abort releases them', async () => {
  const notifier = new ProjectEventNotifier(), a = new AbortController(), b = new AbortController();
  let first = false, second = false;
  const one = notifier.wait('a', a.signal).then(() => { first = true; });
  const two = notifier.wait('b', b.signal).then(() => { second = true; });
  notifier.notify('a'); await one;
  assert.equal(first, true); assert.equal(second, false);
  b.abort(); await two; assert.equal(second, true);
  const pending = notifier.wait('c', a.signal);
  notifier.close(); await pending;
  assert.equal(notifier.isClosed, true);
  await notifier.wait('d', a.signal);
});

test('notification timeout provides a bounded fallback for other database connections', async () => {
  const notifier = new ProjectEventNotifier();
  const controller = new AbortController();
  await notifier.wait('external-writer', controller.signal, 10);
  notifier.close();
});

test('persisted events wake an authenticated stream without waiting for the polling fallback', { timeout: 10000 }, async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex'), api = createApi(store, token);
  const controller = new AbortController();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const project = store.createProject('Notifications'), other = store.createProject('Other');
    const cursor = store.events(project.id).at(-1)!.sequence;
    const response = await api.request(`/v1/projects/${project.id}/events/stream?after=${cursor}`, {
      headers: { authorization: `Bearer ${token}` }, signal: controller.signal
    });
    assert.equal(response.status, 200); reader = response.body!.getReader();
    const received = reader.read();
    await delay(25);
    store.createTask(other.id, 'Other task');
    const task = store.createTask(project.id, 'Wake stream');
    const chunk = await Promise.race([received, delay(1000).then(() => { throw new Error('notification timed out'); })]);
    assert.match(new TextDecoder().decode(chunk.value), new RegExp(task.id, 'u'));
  } finally {
    controller.abort(); await reader?.cancel().catch(() => {}); await api.dispose(); store.close();
  }
});
