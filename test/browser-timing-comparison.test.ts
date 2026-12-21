import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { compareBrowserTiming, validateBrowserTiming } from '../scripts/compare-browser-timing.mjs';

function sample() {
  return { format: 1, capturedAt: '2026-12-15T12:00:00.000Z', sampleDurationMs: 60_000,
    navigation: { domContentLoadedMs: 100, loadMs: 200 },
    interactions: { count: 30, p50Ms: 24, p95Ms: 48 },
    longTasks: { count: 2, totalMs: 120 }, supported: { events: true, longTasks: true } };
}

test('browser timing comparison reports descriptive deltas and normalized long-task time', () => {
  const baseline = sample();
  const candidate = { ...sample(), sampleDurationMs: 120_000,
    interactions: { count: 40, p50Ms: 16, p95Ms: 36 }, longTasks: { count: 3, totalMs: 180 } };
  const result = compareBrowserTiming(baseline, candidate);
  assert.equal(result.comparability, 'unverified');
  assert.deepEqual(result.metrics.eventP95Ms, { baseline: 48, candidate: 36, delta: -12, percent: -25 });
  assert.deepEqual(result.metrics.longTaskMsPerMinute, { baseline: 120, candidate: 90, delta: -30, percent: -25 });
  assert.ok(result.warnings.some(warning => warning.includes('durations differ')));
  assert.ok(result.warnings.some(warning => warning.includes('hardware')));
  assert.equal(baseline.interactions.p95Ms, 48);
});

test('unavailable and empty measurements do not become zero-duration improvements', () => {
  const unavailable = { ...sample(), sampleDurationMs: 0, navigation: { domContentLoadedMs: null, loadMs: null },
    interactions: { count: 0, p50Ms: null, p95Ms: null }, longTasks: { count: 0, totalMs: 0 },
    supported: { events: false, longTasks: false } };
  const result = compareBrowserTiming(unavailable, sample());
  assert.equal(result.metrics.eventP95Ms, null);
  assert.equal(result.metrics.longTaskTotalMs, null);
  assert.equal(result.metrics.longTaskMsPerMinute, null);
  assert.equal(result.metrics.loadMs, null);
  assert.ok(result.warnings.some(warning => warning.includes('zero-duration')));
  const zero = { ...sample(), longTasks: { count: 0, totalMs: 0 } };
  assert.equal(compareBrowserTiming(zero, sample()).metrics.longTaskTotalMs.percent, null);
});

test('browser timing validator rejects malformed, inconsistent or extra sensitive metadata', () => {
  const invalid = [null, {}, { ...sample(), format: 2 }, { ...sample(), capturedAt: 'yesterday' },
    { ...sample(), url: 'private' }, { ...sample(), navigation: { domContentLoadedMs: -1, loadMs: 2 } },
    { ...sample(), sampleDurationMs: Infinity }, { ...sample(), interactions: { count: 201, p50Ms: 1, p95Ms: 2 } },
    { ...sample(), interactions: { count: 1, p50Ms: 10, p95Ms: 2 } },
    { ...sample(), interactions: { count: 0, p50Ms: null, p95Ms: 2 } },
    { ...sample(), supported: { events: false, longTasks: true } },
    { ...sample(), longTasks: { count: 0, totalMs: 50 } },
    { ...sample(), longTasks: { count: 1, totalMs: NaN } }];
  for (const value of invalid) assert.throws(() => validateBrowserTiming(value), /INVALID_BROWSER_TIMING_SAMPLE/u);
});

test('comparison warns about retained limits and missing event samples', () => {
  const capped = { ...sample(), interactions: { count: 200, p50Ms: 20, p95Ms: 40 },
    longTasks: { count: 10_000, totalMs: 600_000 } };
  const empty = { ...sample(), interactions: { count: 0, p50Ms: null, p95Ms: null } };
  const result = compareBrowserTiming(capped, empty);
  assert.equal(result.metrics.eventP50Ms, null);
  assert.ok(result.warnings.some(warning => warning.includes('event retention')));
  assert.ok(result.warnings.some(warning => warning.includes('long-task retention')));
  assert.ok(result.warnings.some(warning => warning.includes('unstable')));
});

test('CLI reads bounded exports and redacts file and parse errors', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'echa-timing-'));
  try {
    const first = join(directory, 'baseline.json'); const second = join(directory, 'candidate.json');
    const script = resolve('scripts/compare-browser-timing.mjs');
    await writeFile(first, JSON.stringify(sample())); await writeFile(second, JSON.stringify(sample()));
    const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
    const valid = run(first, second);
    assert.equal(valid.status, 0); assert.equal(JSON.parse(valid.stdout).metrics.eventP95Ms.delta, 0);
    await writeFile(second, 'x'.repeat(65_537));
    const oversized = run(first, second);
    assert.equal(oversized.status, 1); assert.equal(oversized.stdout, ''); assert.ok(!oversized.stderr.includes(directory));
    await writeFile(second, '{private invalid');
    const malformed = run(first, second);
    assert.equal(malformed.status, 1); assert.ok(!malformed.stderr.includes('private'));
    assert.match(run().stderr, /Usage:/u); assert.equal(run('--bad', first).status, 1);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
