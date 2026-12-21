import assert from 'node:assert/strict';
import test from 'node:test';
import { readBrowserTimingFile } from '../src/ui/browser-timing-file';
import { compareBrowserTiming } from '../src/ui/browser-timing-comparison.mjs';

const sample = { format: 1, capturedAt: '2026-12-15T12:00:00.000Z', sampleDurationMs: 60_000,
  navigation: { domContentLoadedMs: 100, loadMs: 200 }, interactions: { count: 20, p50Ms: 20, p95Ms: 40 },
  longTasks: { count: 1, totalMs: 60 }, supported: { events: true, longTasks: true } } as const;

test('local timing files use the same comparison as the command line', async () => {
  const baseline = await readBrowserTimingFile(new Blob([JSON.stringify(sample)]));
  const candidate = await readBrowserTimingFile(new Blob([JSON.stringify({ ...sample,
    interactions: { count: 20, p50Ms: 16, p95Ms: 32 } })]));
  assert.deepEqual(compareBrowserTiming(baseline, candidate).metrics.eventP95Ms,
    { baseline: 40, candidate: 32, delta: -8, percent: -20 });
});

test('local timing files reject empty, oversized, malformed and private fields', async () => {
  for (const content of ['', 'x'.repeat(65_537), '{bad', JSON.stringify({ ...sample, url: 'private' })]) {
    await assert.rejects(readBrowserTimingFile(new Blob([content])), /INVALID_BROWSER_TIMING_FILE/u);
  }
});
