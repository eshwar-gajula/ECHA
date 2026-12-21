import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { cpus, totalmem, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Store } from '../src/storage.js';
import { compareTaskRecoveryBaseline, parseTaskRecoveryOptions, taskRecoveryDistributions, taskRecoveryMetrics } from './benchmark-task-recovery-support.js';

const options = parseTaskRecoveryOptions(process.argv.slice(2));
const workload = { rows: options.rows, iterations: options.iterations, warmup: options.warmup };
const directory = mkdtempSync(join(tmpdir(), 'echa-task-recovery-benchmark-'));
const samples: Record<string, number[]> = Object.fromEntries(taskRecoveryMetrics.map(name => [name, []]));
let store: Store | undefined;
try {
  store = new Store(join(directory, 'benchmark.sqlite'));
  const project = store.createProject('Synthetic task benchmark');
  for (let i = 0; i < options.rows; i++) store.createTask(project.id, `Synthetic queued task ${i}`);
  for (let i = 0; i < options.warmup + options.iterations; i++) {
    const measured = i >= options.warmup;
    const time = <T>(name: string, operation: () => T): T => {
      const start = performance.now(); const result = operation(); const elapsed = performance.now() - start;
      if (measured) samples[name]!.push(elapsed);
      return result;
    };
    const running = time('task.createAndStart', () => {
      const task = store!.createTask(project.id, `Synthetic measured task ${i}`);
      return store!.transitionTask(project.id, task.id, task.revision, 'running');
    });
    const blocked = time('task.block', () => store!.transitionTask(project.id, running.id, running.revision, 'blocked', 'Synthetic interruption'));
    if (blocked.state !== 'blocked') throw new Error('TASK_BENCHMARK_TRANSITION_FAILED');
    const interrupted = store.createTask(project.id, `Synthetic interrupted task ${i}`);
    store.transitionTask(project.id, interrupted.id, interrupted.revision, 'running');
    const effect = store.claimToolEffect(project.id, interrupted.id, 'fixture.externalWrite', 'a'.repeat(64), `synthetic-effect-${i}`);
    if (!store.claimToolEffectOutboxDispatch(effect.id, 'synthetic-worker')) throw new Error('TASK_BENCHMARK_CLAIM_FAILED');
    const recovered = time('recovery.uncertainEffect', () => store!.reconcileInterruptedExecution());
    if (recovered.uncertainEffects !== 1 || recovered.blockedTasks !== 1 || store.getToolEffectOutbox(effect.id)?.state !== 'uncertain' ||
        store.getTask(project.id, interrupted.id)?.state !== 'blocked') throw new Error('TASK_BENCHMARK_RECOVERY_FAILED');
  }
  const metrics = taskRecoveryDistributions(samples, options.iterations);
  const environment = { platform: process.platform, arch: process.arch, node: process.version,
    cpu: cpus()[0]?.model ?? 'unknown', logicalCpus: cpus().length, totalMemoryBytes: totalmem() };
  const report = { schemaVersion: 1, benchmark: 'task-recovery-v1', generatedAt: new Date().toISOString(), workload, environment, metrics,
    notes: ['Synthetic file-backed SQLite with production Store transitions and outbox reconciliation.',
      'Recovery measures in-process reconciliation of a dispatched uncertain effect. It does not measure OS crash or restart time.',
      'Samples include durable writes and event recording; no provider inference, UI, or external effects are executed.',
      'Nearest-rank percentiles; hardware and workload must match for baseline comparison.'] };
  let comparison: ReturnType<typeof compareTaskRecoveryBaseline> | undefined;
  if (options.baseline) {
    if (statSync(options.baseline).size > 1024 * 1024) throw new Error('INCOMPATIBLE_TASK_BENCHMARK_BASELINE');
    comparison = compareTaskRecoveryBaseline(JSON.parse(readFileSync(options.baseline, 'utf8')) as unknown, workload, environment, metrics);
  }
  console.log(JSON.stringify({ ...report, ...(comparison ? { comparison } : {}) }, null, 2));
} finally {
  store?.close();
  if (dirname(resolve(directory)) !== resolve(tmpdir()) || !/^echa-task-recovery-benchmark-[A-Za-z0-9]+$/u.test(basename(directory)))
    throw new Error('TASK_BENCHMARK_TEMP_DIRECTORY_INVALID');
  rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
