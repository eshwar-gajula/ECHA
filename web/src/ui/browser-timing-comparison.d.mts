import type { BrowserPerformanceSample } from './browser-performance';

export function validateBrowserTiming(value: unknown): BrowserPerformanceSample;
type MetricDelta = { baseline: number; candidate: number; delta: number; percent: number | null } | null;
export type BrowserTimingComparison = {
  format: 1;
  baselineCapturedAt: string;
  candidateCapturedAt: string;
  comparability: 'unverified';
  warnings: string[];
  metrics: Record<'sampleDurationMs' | 'domContentLoadedMs' | 'loadMs' | 'eventCount' | 'eventP50Ms' | 'eventP95Ms' |
    'longTaskCount' | 'longTaskTotalMs' | 'longTaskMsPerMinute', MetricDelta>;
};
export function compareBrowserTiming(baseline: BrowserPerformanceSample, candidate: BrowserPerformanceSample): BrowserTimingComparison;
