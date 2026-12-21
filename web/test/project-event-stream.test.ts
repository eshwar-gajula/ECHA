import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readProjectEventStream } from '../src/project-event-stream.js';

function stream(parts: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({ start(controller) {
    for (const part of parts) controller.enqueue(encoder.encode(part));
    controller.close();
  } });
}

test('project stream decodes split frames, multiline JSON and heartbeats', async () => {
  const events: unknown[] = [];
  await readProjectEventStream(stream(['event: task\r\ndata: {"id":', '"one"}\r\n\r\nevent: heartbeat\ndata: {}\n\n',
    'data: {"id":\ndata: "two"}\n\n']), event => events.push(event));
  assert.deepEqual(events, [{ id: 'one' }, { id: 'two' }]);
});

test('malformed and truncated frames fail the stream so reconnect can replay', async () => {
  await assert.rejects(readProjectEventStream(stream(['data: {broken}\n\n']), () => {}), /ECHA_EVENT_FRAME_INVALID/u);
  await assert.rejects(readProjectEventStream(stream(['data: {"id":1}']), () => {}), /ECHA_EVENT_STREAM_TRUNCATED/u);
  await assert.rejects(readProjectEventStream(stream(['data: {}\n\n']), () => { throw new Error('consumer failed'); }), /consumer failed/u);
});

test('scoped streams reject mismatched event names, cursors and projects before delivery', async () => {
  const event = { version: 1, id: 'event-1', sequence: 1, scopeId: 'project', correlationId: 'task',
    type: 'task.created', payload: {}, createdAt: '2026-12-19T12:00:00Z' };
  const frame = (name: string, id: string, value: unknown) => `event: ${name}\nid: ${id}\ndata: ${JSON.stringify(value)}\n\n`;
  const received: unknown[] = [];
  await readProjectEventStream(stream([frame('task.created', '1', event), 'event: heartbeat\ndata: {}\n\n']),
    value => received.push(value), 'project');
  assert.deepEqual(received, [event]);
  for (const bad of [frame('task.updated', '1', event), frame('task.created', '2', event),
    frame('task.created', '1', { ...event, scopeId: 'other' }),
    `event: task.created\nid: 1\nid: 2\ndata: ${JSON.stringify(event)}\n\n`, 'event: heartbeat\nid: 1\ndata: {}\n\n',
    'event: heartbeat\ndata: {"event":"hidden"}\n\n', 'event: heartbeat\n\n']) {
    await assert.rejects(readProjectEventStream(stream([bad]), () => assert.fail('invalid event delivered'), 'project'), /ECHA_EVENT_FRAME_INVALID/u);
  }
});

test('invalid UTF-8 fails the stream before delivering corrupted events', async () => {
  const body = new ReadableStream<Uint8Array>({ start(controller) {
    controller.enqueue(new Uint8Array([0x64, 0x61, 0x74, 0x61, 0x3a, 0xc3, 0x28]));
    controller.close();
  } });
  await assert.rejects(readProjectEventStream(body, () => assert.fail('corrupted event delivered'), 'project'), /ECHA_EVENT_FRAME_INVALID/u);
});

test('a stalled transport cancellation does not prevent project stream recovery', async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new TextEncoder().encode('data: {broken}\n\n')); },
    cancel() { cancelled = true; return new Promise<void>(() => {}); }
  });
  await assert.rejects(readProjectEventStream(body, () => {}), /ECHA_EVENT_FRAME_INVALID/u);
  assert.equal(cancelled, true);
  assert.equal(body.locked, false);
});
