export type BrowserPerformanceSample = {
  format: 1;
  capturedAt: string;
  sampleDurationMs: number;
  navigation: { domContentLoadedMs: number | null; loadMs: number | null };
  interactions: { count: number; p50Ms: number | null; p95Ms: number | null };
  longTasks: { count: number; totalMs: number };
  supported: { events: boolean; longTasks: boolean };
};

export function summarizeBrowserDurations(values: readonly number[]) {
  const sorted = values.filter(value => Number.isFinite(value) && value >= 0).slice(-200).sort((a, b) => a - b);
  const percentile = (fraction: number) => sorted.length
    ? Math.round(sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)]! * 100) / 100 : null;
  return { count: sorted.length, p50Ms: percentile(0.5), p95Ms: percentile(0.95) };
}

/** Collect timing values only. Never retain event targets, text, URLs or resource names. */
export function createBrowserPerformanceMonitor() {
  const started = performance.now();
  const durations: number[] = [];
  let longCount = 0;
  let longTotal = 0;
  const observers: PerformanceObserver[] = [];
  const supported = typeof PerformanceObserver === 'undefined' ? [] : PerformanceObserver.supportedEntryTypes ?? [];
  const observe = (type: string, accept: (duration: number) => void) => {
    if (!supported.includes(type)) return false;
    try {
      const observer = new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          if (Number.isFinite(entry.duration) && entry.duration >= 0) accept(entry.duration);
        }
      });
      const options: PerformanceObserverInit & { durationThreshold?: number } = { type };
      if (type === 'event') options.durationThreshold = 16;
      observer.observe(options);
      observers.push(observer);
      return true;
    } catch { return false; }
  };
  const events = observe('event', duration => {
    durations.push(duration);
    if (durations.length > 200) durations.shift();
  });
  const longTasks = observe('longtask', duration => {
    if (longCount < 10_000) { longCount++; longTotal += duration; }
  });
  return {
    stop() { for (const observer of observers) observer.disconnect(); },
    snapshot(): BrowserPerformanceSample {
      const nav = typeof performance === 'undefined' ? undefined : performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      const timing = (value: number | undefined) => value !== undefined && Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null;
      return { format: 1, capturedAt: new Date().toISOString(), sampleDurationMs: Math.round(performance.now() - started),
        navigation: { domContentLoadedMs: timing(nav?.domContentLoadedEventEnd), loadMs: timing(nav?.loadEventEnd) },
        interactions: summarizeBrowserDurations(durations), longTasks: { count: longCount, totalMs: Math.round(longTotal * 100) / 100 },
        supported: { events, longTasks } };
    }
  };
}
