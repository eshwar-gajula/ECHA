import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir, cpus, totalmem } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Store } from '../src/storage.js';
import { parseBenchmarkOptions, summarizeSamples, type Distribution } from './benchmark-metrics.js';
import { compareStorageBenchmark } from './benchmark-storage-support.js';

const options = parseBenchmarkOptions(process.argv.slice(2));
const eventPageSize = Math.min(50, options.rows);
const directory = mkdtempSync(join(tmpdir(), 'echa-storage-benchmark-'));
let store: Store | undefined;
const metrics: Record<string, Distribution> = {};
function measure(name: string, operation: (iteration: number) => void) {
  for (let i = 0; i < options.warmup; i++) operation(i);
  const samples: number[] = [];
  for (let i = 0; i < options.iterations; i++) {
    const start = performance.now(); operation(i); samples.push(performance.now() - start);
  }
  metrics[name] = summarizeSamples(samples);
}
try {
  const path = join(directory, 'synthetic.sqlite');
  const initial = performance.now();
  store = new Store(path);
  const initialOpenMs = Math.round((performance.now() - initial) * 1000) / 1000;
  const project = store.createProject('Synthetic benchmark');
  const conversation = store.createConversation(project.id, 'Synthetic conversation');
  for (let i = 0; i < options.rows; i++) {
    store.createMemory(project.id, `Synthetic ${i % 10 === 0 ? 'decision' : 'fact'} number ${i}`, 'user-note');
    store.addMessage(project.id, conversation.id, i % 2 === 0 ? 'user' : 'assistant', `Synthetic message ${i}`);
  }
  const active = store;
  measure('memory.list', () => { if (!active.listMemories(project.id, '', 50)) throw new Error('BENCHMARK_PROJECT_MISSING'); });
  measure('memory.retrieve', () => { if (!active.retrieveMemories(project.id, 'synthetic decision', 8)) throw new Error('BENCHMARK_PROJECT_MISSING'); });
  measure('events.firstPage', () => { if (!active.eventHistory(project.id, eventPageSize)) throw new Error('BENCHMARK_PROJECT_MISSING'); });
  const firstPage = active.eventHistory(project.id, eventPageSize);
  const cursor = firstPage?.nextCursor;
  if (!cursor) throw new Error('BENCHMARK_HISTORY_CURSOR_MISSING');
  measure('events.olderPage', () => { if (!active.eventHistory(project.id, eventPageSize, cursor)) throw new Error('BENCHMARK_PROJECT_MISSING'); });
  measure('messages.append', i => { active.addMessage(project.id, conversation.id, 'user', `Synthetic measured message ${i}`); });
  const reopen: number[] = [];
  store.close(); store = undefined;
  for (let i = 0; i < Math.min(options.iterations, 30); i++) {
    const start = performance.now(); store = new Store(path, undefined, { recoverTerminalSessions: false });
    reopen.push(performance.now() - start); store.close(); store = undefined;
  }
  metrics['storage.reopen'] = summarizeSamples(reopen);
  const report = {
    schemaVersion: 1, generatedAt: new Date().toISOString(), workload: { rows: options.rows, iterations: options.iterations,
      warmup: options.warmup, reopenSamples: reopen.length, eventPageSize },
    environment: { platform: process.platform, arch: process.arch, node: process.version,
      cpu: cpus()[0]?.model ?? 'unknown', logicalCpus: cpus().length, totalMemoryBytes: totalmem() },
    notes: ['Synthetic temporary SQLite database with WAL and secure_delete enabled.',
      'Initial open includes schema creation. Reopen uses the OS file cache and is not a cold system startup measurement.',
      'Timings include synchronous store operations. No UI, inference, browser, voice or production release gate is measured.'],
    initialOpenMs, metrics
  };
  let comparison: Record<string, { p50DeltaMs: number; p95DeltaMs: number }> | undefined;
  if (options.baseline) {
    if (statSync(options.baseline).size > 1024 * 1024) throw new Error('INCOMPATIBLE_BENCHMARK_BASELINE');
    let baseline: unknown;
    try { baseline = JSON.parse(readFileSync(options.baseline, 'utf8')); } catch { throw new Error('INCOMPATIBLE_BENCHMARK_BASELINE'); }
    comparison = compareStorageBenchmark(baseline, report.workload, report.environment, metrics);
  }
  process.stdout.write(JSON.stringify({ ...report, ...(comparison ? { comparison,
    comparisonNote: 'Positive deltas indicate slower timings. Review hardware and runtime equivalence before interpreting.' } : {}) }, null, 2) + '\n');
} finally {
  store?.close();
  if (dirname(resolve(directory)) !== resolve(tmpdir()) || !/^echa-storage-benchmark-[A-Za-z0-9]+$/u.test(basename(directory))) {
    throw new Error('BENCHMARK_TEMP_DIRECTORY_INVALID');
  }
  rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
