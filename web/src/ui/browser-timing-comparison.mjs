const MAX_MS = 24 * 60 * 60 * 1000;
const objectWith = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const ms = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_MS;
const optionalMs = value => value === null || ms(value);
const count = (value, maximum) => Number.isSafeInteger(value) && value >= 0 && value <= maximum;

/** Validate the exact format exported by the browser. Reject unknown fields to avoid copying sensitive metadata. */
export function validateBrowserTiming(value) {
  const invalid = () => { throw new Error('INVALID_BROWSER_TIMING_SAMPLE'); };
  if (!objectWith(value, ['format', 'capturedAt', 'sampleDurationMs', 'navigation', 'interactions', 'longTasks', 'supported']) ||
      value.format !== 1 || typeof value.capturedAt !== 'string' || value.capturedAt.length !== 24 ||
      !Number.isFinite(Date.parse(value.capturedAt)) || new Date(value.capturedAt).toISOString() !== value.capturedAt ||
      !ms(value.sampleDurationMs) || !objectWith(value.navigation, ['domContentLoadedMs', 'loadMs']) ||
      !optionalMs(value.navigation.domContentLoadedMs) || !optionalMs(value.navigation.loadMs) ||
      !objectWith(value.interactions, ['count', 'p50Ms', 'p95Ms']) || !count(value.interactions.count, 200) ||
      !optionalMs(value.interactions.p50Ms) || !optionalMs(value.interactions.p95Ms) ||
      !objectWith(value.longTasks, ['count', 'totalMs']) || !count(value.longTasks.count, 10_000) ||
      !ms(value.longTasks.totalMs) || !objectWith(value.supported, ['events', 'longTasks']) ||
      typeof value.supported.events !== 'boolean' || typeof value.supported.longTasks !== 'boolean') invalid();
  const { interactions, longTasks, supported } = value;
  if ((interactions.count === 0) !== (interactions.p50Ms === null && interactions.p95Ms === null) ||
      (interactions.count > 0 && (interactions.p50Ms === null || interactions.p95Ms === null || interactions.p50Ms > interactions.p95Ms)) ||
      (!supported.events && interactions.count !== 0) || (!supported.longTasks && longTasks.count !== 0) ||
      (longTasks.count === 0 && longTasks.totalMs !== 0)) invalid();
  return value;
}

/** Descriptive differences only. Exports cannot establish that browser, hardware or workload match. */
export function compareBrowserTiming(baseline, candidate) {
  validateBrowserTiming(baseline);
  validateBrowserTiming(candidate);
  const round = number => Math.round(number * 1000) / 1000;
  const delta = (before, after) => before === null || after === null ? null : {
    baseline: before, candidate: after, delta: round(after - before),
    percent: before === 0 ? null : round((after - before) / before * 100)
  };
  const rate = sample => sample.supported.longTasks && sample.sampleDurationMs > 0
    ? round(sample.longTasks.totalMs / sample.sampleDurationMs * 60_000) : null;
  const warnings = [
    'Samples do not record browser version, hardware, page or workload. Confirm these match before interpreting differences.',
    'Navigation timings describe page load, independently of the sampling interval.',
    'Event timing includes qualifying events only and retains at most the latest 200 entries. It is not a field INP measurement.'
  ];
  if (!baseline.supported.events || !candidate.supported.events) warnings.push('Event timing is unavailable in one or both samples.');
  if (!baseline.supported.longTasks || !candidate.supported.longTasks) warnings.push('Long-task timing is unavailable in one or both samples.');
  if (baseline.interactions.count < 20 || candidate.interactions.count < 20) warnings.push('Fewer than 20 event timings in one or both samples make percentiles unstable.');
  if (baseline.interactions.count === 200 || candidate.interactions.count === 200) warnings.push('The event retention limit may have been reached.');
  if (baseline.longTasks.count === 10_000 || candidate.longTasks.count === 10_000) warnings.push('The long-task retention limit may have been reached.');
  if (baseline.sampleDurationMs !== candidate.sampleDurationMs) warnings.push('Sampling durations differ. Compare long-task time per minute and repeat with matched durations.');
  if (!baseline.sampleDurationMs || !candidate.sampleDurationMs) warnings.push('A zero-duration sample cannot provide a long-task rate.');
  const eventMetric = key => delta(baseline.supported.events ? baseline.interactions[key] : null,
    candidate.supported.events ? candidate.interactions[key] : null);
  const longMetric = key => delta(baseline.supported.longTasks ? baseline.longTasks[key] : null,
    candidate.supported.longTasks ? candidate.longTasks[key] : null);
  return { format: 1, baselineCapturedAt: baseline.capturedAt, candidateCapturedAt: candidate.capturedAt,
    comparability: 'unverified', warnings,
    metrics: { sampleDurationMs: delta(baseline.sampleDurationMs, candidate.sampleDurationMs),
      domContentLoadedMs: delta(baseline.navigation.domContentLoadedMs, candidate.navigation.domContentLoadedMs),
      loadMs: delta(baseline.navigation.loadMs, candidate.navigation.loadMs),
      eventCount: eventMetric('count'), eventP50Ms: eventMetric('p50Ms'), eventP95Ms: eventMetric('p95Ms'),
      longTaskCount: longMetric('count'), longTaskTotalMs: longMetric('totalMs'), longTaskMsPerMinute: delta(rate(baseline), rate(candidate)) } };
}
