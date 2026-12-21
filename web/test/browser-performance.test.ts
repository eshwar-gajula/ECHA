import assert from 'node:assert/strict';
import test from 'node:test';
import { createBrowserPerformanceMonitor, summarizeBrowserDurations } from '../src/ui/browser-performance';

test('browser timing summaries bound samples and reject invalid values', () => {
  const input = Array.from({ length: 205 }, (_, i) => i);
  const result = summarizeBrowserDurations([NaN, -1, ...input, Infinity]);
  assert.deepEqual(result, { count: 200, p50Ms: 104, p95Ms: 194 });
  assert.equal(input[0], 0);
  assert.deepEqual(summarizeBrowserDurations([]), { count: 0, p50Ms: null, p95Ms: null });
});

test('browser timing observers retain timing only and disconnect on stop', () => {
  const original = globalThis.PerformanceObserver;
  const callbacks = new Map<string, (list: { getEntries: () => unknown[] }) => void>();
  let disconnected = 0;
  class Observer {
    static supportedEntryTypes = ['event', 'longtask'];
    constructor(private callback: (list: { getEntries: () => unknown[] }) => void) {}
    observe(options: { type: string }) { callbacks.set(options.type, this.callback); }
    disconnect() { disconnected++; }
  }
  Object.defineProperty(globalThis, 'PerformanceObserver', { configurable: true, writable: true, value: Observer });
  try {
    const monitor = createBrowserPerformanceMonitor();
    callbacks.get('event')!({ getEntries: () => [{ duration: 24, name: 'private target' }, { duration: 40 }] });
    callbacks.get('longtask')!({ getEntries: () => [{ duration: 60, name: 'private URL' }] });
    const sample = monitor.snapshot();
    assert.deepEqual(sample.interactions, { count: 2, p50Ms: 24, p95Ms: 40 });
    assert.deepEqual(sample.longTasks, { count: 1, totalMs: 60 });
    assert.deepEqual(sample.supported, { events: true, longTasks: true });
    assert.doesNotMatch(JSON.stringify(sample), /private/u);
    monitor.stop();
    assert.equal(disconnected, 2);
  } finally { Object.defineProperty(globalThis, 'PerformanceObserver', { configurable: true, writable: true, value: original }); }
});
