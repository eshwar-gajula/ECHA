import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { ProjectEventStreamAdmission } from '../src/project-event-stream-admission.js';
import { Store } from '../src/storage.js';

test('event subscriptions enforce total and project limits and release idempotently', () => {
  const admission = new ProjectEventStreamAdmission(3, 2);
  const first = admission.reserve('a'), second = admission.reserve('a'), third = admission.reserve('b');
  assert.notEqual(typeof first, 'string'); assert.notEqual(typeof second, 'string'); assert.notEqual(typeof third, 'string');
  if (typeof first === 'string' || typeof second === 'string' || typeof third === 'string') throw new Error('reservation failed');
  assert.equal(admission.reserve('a'), 'limit'); assert.equal(admission.reserve('c'), 'limit');
  let aborted = 0;
  first.bind(() => aborted++); second.bind(() => aborted++); third.bind(() => aborted++);
  first.release(); first.release();
  const replacement = admission.reserve('c');
  if (typeof replacement === 'string') throw new Error('replacement failed');
  admission.close(); admission.close();
  assert.equal(aborted, 2);
  replacement.bind(() => aborted++);
  assert.equal(aborted, 3); assert.equal(admission.reserve('a'), 'closed');
  assert.throws(() => new ProjectEventStreamAdmission(0, 1));
});

test('authenticated streams recover capacity on disconnect and close on API disposal', { timeout: 10000 }, async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const app = createApi(store, token);
  const readers: ReadableStreamDefaultReader<Uint8Array>[] = [];
  const controllers: AbortController[] = [];
  try {
    const project = store.createProject('Streams');
    const headers = { authorization: `Bearer ${token}` };
    const open = () => {
      const controller = new AbortController(); controllers.push(controller);
      return app.request(`/v1/projects/${project.id}/events/stream`, { headers, signal: controller.signal });
    };
    for (let index = 0; index < 4; index++) {
      const response = await open(); assert.equal(response.status, 200);
      const reader = response.body!.getReader(); readers.push(reader);
      assert.equal((await reader.read()).done, false);
    }
    const limited = await open(); assert.equal(limited.status, 429); assert.equal(limited.headers.get('retry-after'), '3');
    await readers[0]!.cancel();
    let replacement: Response | undefined;
    for (let attempt = 0; attempt < 50; attempt++) {
      replacement = await open();
      if (replacement.status === 200) break;
      await delay(20);
    }
    assert.equal(replacement?.status, 200);
    const reader = replacement!.body!.getReader(); readers.push(reader);
    assert.equal((await reader.read()).done, false);
    await app.dispose();
    assert.equal((await reader.read()).done, true);
    assert.equal((await open()).status, 503);
  } finally {
    for (const controller of controllers) controller.abort();
    await Promise.all(readers.map(reader => reader.cancel().catch(() => {})));
    await app.dispose(); store.close();
  }
});
