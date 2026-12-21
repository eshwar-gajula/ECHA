import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { parseProjectEventCursor, parseProjectEventPageQuery, projectEventHistorySchema, projectEventListSchema, projectEventSchema,
  projectEventOpenApiPaths } from '../src/project-event-contracts.js';

test('event query parser rejects ambiguous limits and unsafe or noncanonical cursors', () => {
  assert.equal(parseProjectEventCursor('0'), 0);
  assert.equal(parseProjectEventCursor(String(Number.MAX_SAFE_INTEGER)), Number.MAX_SAFE_INTEGER);
  for (const cursor of ['01', '-1', '1.5', '9007199254740992', '1e3', '']) assert.equal(parseProjectEventCursor(cursor), undefined);
  assert.deepEqual(parseProjectEventPageQuery(new URLSearchParams(), true), { limit: 50 });
  assert.deepEqual(parseProjectEventPageQuery(new URLSearchParams('limit=100&beforeSequence=42'), true), { limit: 100, beforeSequence: 42 });
  for (const query of ['limit=0', 'limit=01', 'limit=101', 'limit=2&limit=3']) {
    assert.deepEqual(parseProjectEventPageQuery(new URLSearchParams(query), true), { error: 'INVALID_LIMIT' });
  }
  for (const query of ['beforeSequence=0', 'beforeSequence=01', 'beforeSequence=1&beforeSequence=2']) {
    assert.deepEqual(parseProjectEventPageQuery(new URLSearchParams(query), true), { error: 'INVALID_CURSOR' });
  }
});

test('real SSE replay spans batches in order, resumes from Last-Event-ID and excludes other projects', { timeout: 15000 }, async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const app = createApi(store, token);
  const controller = new AbortController();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const alpha = store.createProject('Replay'), beta = store.createProject('Other');
    for (let index = 0; index < 125; index++) {
      store.createTask(alpha.id, `Task ${index}`);
      store.createTask(beta.id, `Other ${index}`);
    }
    const expected = store.events(alpha.id, 0, 200);
    assert.equal(expected.length, 126);
    const after = expected[12]!.sequence;
    const response = await app.request(`/v1/projects/${alpha.id}/events/stream`, {
      headers: { authorization: `Bearer ${token}`, 'Last-Event-ID': String(after) }, signal: controller.signal
    });
    assert.equal(response.status, 200);
    reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const received: unknown[] = [];
    while (received.length < expected.length - 13) {
      const chunk = await reader.read();
      assert.equal(chunk.done, false);
      buffer += decoder.decode(chunk.value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/u);
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        const data = frame.split(/\r?\n/u).find(line => line.startsWith('data:'))?.slice(5).trim();
        if (!data) continue;
        const event: unknown = JSON.parse(data);
        assert.ok(Value.Check(projectEventSchema, event));
        assert.equal(event.scopeId, alpha.id);
        assert.ok(frame.split(/\r?\n/u).includes(`id: ${event.sequence}`));
        received.push(event);
      }
    }
    assert.deepEqual(received, expected.slice(13));
  } finally {
    controller.abort();
    await reader?.cancel().catch(() => {});
    app.dispose(); store.close();
  }
});

test('published event schemas validate real isolated gateway pages and reject malformed envelopes', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const app = createApi(store, token);
  try {
    const alpha = store.createProject('Alpha'), beta = store.createProject('Beta');
    store.createTask(alpha.id, 'First'); store.createTask(alpha.id, 'Second'); store.createTask(beta.id, 'Other');
    const headers = { authorization: `Bearer ${token}` };
    const base = `/v1/projects/${alpha.id}/events`;
    assert.equal((await app.request(base + '/history')).status, 401);
    for (const suffix of ['', '/recent?limit=2']) {
      const response = await app.request(base + suffix, { headers }); assert.equal(response.status, 200);
      const body: unknown = await response.json();
      assert.equal(Value.Check(projectEventListSchema, body), true);
      assert.ok((body as { events: Array<{ scopeId: string }> }).events.every(event => event.scopeId === alpha.id));
    }
    const response = await app.request(base + '/history?limit=1', { headers }); assert.equal(response.status, 200);
    const body = await response.json() as { events: Array<{ sequence: number }>; nextCursor: number; hasMore: boolean };
    assert.equal(Value.Check(projectEventHistorySchema, body), true);
    assert.equal(body.nextCursor, body.events[0]?.sequence);
    assert.equal(body.hasMore, true);
    assert.equal(Value.Check(projectEventHistorySchema, { ...body, events: [{ ...body.events[0], version: 2 }] }), false);
    assert.equal(Value.Check(projectEventHistorySchema, { ...body, nextCursor: '1' }), false);
    const paths = projectEventOpenApiPaths;
    assert.equal(paths['/v1/projects/{projectId}/events/history'].get.responses[200].content['application/json'].schema, projectEventHistorySchema);
    assert.equal(paths['/v1/projects/{projectId}/events/recent'].get.responses[200].content['application/json'].schema, projectEventListSchema);
    assert.ok(paths['/v1/projects/{projectId}/events/stream'].get.responses[200].content['text/event-stream']);
  } finally { app.dispose(); store.close(); }
});
