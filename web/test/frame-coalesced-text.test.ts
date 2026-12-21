import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFrameCoalescedTextSink, type FrameScheduler } from '../src/ui/frame-coalesced-text.js';

function createManualScheduler() {
  let nextHandle = 1;
  const callbacks = new Map<number, () => void>();
  const scheduler: FrameScheduler = {
    request(callback) {
      const handle = nextHandle++;
      callbacks.set(handle, callback);
      return handle;
    },
    cancel(handle) { callbacks.delete(handle); }
  };
  return {
    scheduler,
    runFrame() {
      const [handle, callback] = callbacks.entries().next().value ?? [];
      if (handle === undefined || !callback) return false;
      callbacks.delete(handle);
      callback();
      return true;
    },
    get pendingFrames() { return callbacks.size; }
  };
}

test('coalesces rapid full-text deltas into one frame and flushes the final value', () => {
  const scheduler = createManualScheduler();
  const updates: string[] = [];
  const sink = createFrameCoalescedTextSink(text => updates.push(text), scheduler.scheduler);

  sink.push('#');
  sink.push('# Live');
  sink.push('# Live heading');
  assert.equal(scheduler.pendingFrames, 1);
  assert.deepEqual(updates, []);
  assert.equal(scheduler.runFrame(), true);
  assert.deepEqual(updates, ['# Live heading']);

  sink.push('## Completed heading');
  sink.flush();
  assert.equal(scheduler.pendingFrames, 0);
  assert.deepEqual(updates, ['# Live heading', '## Completed heading']);
});

test('cancelling a pending frame suppresses stale output after abort or cleanup', () => {
  const scheduler = createManualScheduler();
  const updates: string[] = [];
  const sink = createFrameCoalescedTextSink(text => updates.push(text), scheduler.scheduler);

  sink.push('partial provider output');
  sink.cancel();
  assert.equal(scheduler.pendingFrames, 0);
  assert.equal(scheduler.runFrame(), false);
  assert.deepEqual(updates, []);
});

test('long responses throttle parsing and flush or cancel delayed snapshots', () => {
  let now = 0, sequence = 0;
  const frames = new Map<number, () => void>();
  const timers = new Map<number, { at: number; callback: () => void }>();
  const scheduler: FrameScheduler = {
    request(callback) { const id = ++sequence; frames.set(id, callback); return id; },
    cancel(id) { frames.delete(id); }, now: () => now,
    delay(callback, milliseconds) { const id = ++sequence; timers.set(id, { at: now + milliseconds, callback }); return id; },
    cancelDelay(id) { timers.delete(id); }
  };
  const paint = () => { const pending = [...frames.values()]; frames.clear(); pending.forEach(callback => callback()); };
  const advance = (time: number) => {
    now = time;
    for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.callback(); }
  };
  const updates: string[] = [];
  const sink = createFrameCoalescedTextSink(text => updates.push(text), scheduler);
  sink.push('a'.repeat(16_000)); paint();
  sink.push('b'.repeat(16_000)); sink.push('c'.repeat(64_000));
  advance(119); paint(); assert.equal(updates.length, 1);
  advance(120); paint(); assert.equal(updates.length, 1);
  advance(250); paint(); assert.equal(updates[1]?.[0], 'c');
  sink.push('d'.repeat(64_000)); sink.flush();
  assert.equal(updates[2]?.[0], 'd'); assert.equal(timers.size, 0);
  sink.push('e'.repeat(64_000)); sink.cancel(); advance(1000); paint();
  assert.equal(updates.length, 3); assert.equal(timers.size, 0);
});
