import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';
import { ProcessResourceSampler, type ProcessResourceSample } from './process-resource-sample.js';

/** Local, opt-in diagnostics. Only fixed vocabulary and bounded numbers are collected. */
export const diagnosticOperations = [
  'task.run', 'task.verify', 'chat.request', 'chat.stream', 'model.chat', 'model.stream', 'tool.execute',
  'provider.discover', 'queue.process', 'worker.execute'
] as const;
export type DiagnosticOperation = typeof diagnosticOperations[number];
export type DiagnosticOutcome = 'ok' | 'failed' | 'cancelled' | 'timeout' | 'blocked';
export type DiagnosticTrace = object;
export type DiagnosticEvent = {
  timestamp: string; traceId: string; operation: DiagnosticOperation; outcome: DiagnosticOutcome;
  durationMs: number; inputTokens?: number; outputTokens?: number;
  spanId?: string; parentSpanId?: string; startedAt?: string;
};
export type DiagnosticSnapshot = {
  schemaVersion: 1; enabled: boolean; capacity: number; dropped: number; events: DiagnosticEvent[];
  statistics: DiagnosticStatistics[];
  processResources?: ProcessResourceSample;
};
export type DiagnosticStatistics = {
  operation: DiagnosticOperation; count: number; outcomes: Record<DiagnosticOutcome, number>;
  latencyMs: { p50: number; p95: number };
};
export type DiagnosticTraceExport = {
  schemaVersion: 1; traceId: string; possiblyIncomplete: boolean;
  events: DiagnosticEvent[]; statistics: DiagnosticStatistics[];
};
export type DiagnosticTaskExport = {
  schemaVersion: 1; taskReference: string; possiblyIncomplete: boolean;
  events: DiagnosticEvent[]; statistics: DiagnosticStatistics[];
};
export type DiagnosticUsage = { inputTokens?: number; outputTokens?: number };
export type FinishDiagnosticSpan = (outcome?: DiagnosticOutcome, usage?: DiagnosticUsage) => void;

const operations: ReadonlySet<string> = new Set(diagnosticOperations);
const outcomes: ReadonlySet<string> = new Set(['ok', 'failed', 'cancelled', 'timeout', 'blocked']);
const validCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000;

export class LocalDiagnostics {
  private enabled = false;
  private dropped = 0;
  private readonly events: DiagnosticEvent[] = [];
  private traces = new WeakMap<DiagnosticTrace, string>();
  private taskReferences = new WeakMap<DiagnosticTrace, string>();
  private readonly retainedTasks = new Map<string, string>();
  private taskKey = randomBytes(32);
  private readonly context = new AsyncLocalStorage<DiagnosticTrace>();
  private readonly spanContext = new AsyncLocalStorage<{ trace: DiagnosticTrace; spanId: string }>();
  readonly capacity: number;

  constructor(capacity = 512, private readonly resources = new ProcessResourceSampler()) {
    if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 4096) throw new RangeError('INVALID_DIAGNOSTIC_CAPACITY');
    this.capacity = capacity;
  }

  /** Turning collection off immediately discards the buffer. Enabling starts a fresh session. */
  setEnabled(enabled: boolean): void {
    if (typeof enabled !== 'boolean') throw new TypeError('INVALID_DIAGNOSTIC_SETTING');
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.clear();
  }

  isEnabled(): boolean { return this.enabled; }

  /** Nested work shares a trace, and concurrent requests retain separate contexts. */
  withTrace<T>(work: () => T): T {
    if (!this.enabled) return work();
    const current = this.context.getStore();
    if (current && this.traces.has(current)) return work();
    return this.context.run(this.createTrace(), work);
  }

  /** Correlate a task's separate executions within this collection session.
   * Raw project and task identifiers never enter the event buffer or exports. */
  withTaskTrace<T>(projectId: string, taskId: string, work: () => T): T {
    if (!this.enabled) return work();
    const reference = this.taskReference(projectId, taskId);
    const current = this.context.getStore();
    if (current && this.taskReferences.get(current) === reference && this.traces.has(current)) return work();
    if (current && this.traces.has(current) && !this.taskReferences.has(current)) {
      this.taskReferences.set(current, reference);
      return work();
    }
    const trace = this.createTrace();
    this.taskReferences.set(trace, reference);
    return this.context.run(trace, work);
  }

  private taskReference(projectId: string, taskId: string): string {
    if (typeof projectId !== 'string' || typeof taskId !== 'string' || !projectId.length || !taskId.length ||
        projectId.length > 128 || taskId.length > 128) throw new Error('INVALID_DIAGNOSTIC_TASK');
    return createHmac('sha256', this.taskKey).update(JSON.stringify(['echa-diagnostic-task-v1', projectId, taskId])).digest('hex');
  }

  /** Capture a span before streaming starts. Finishing more than once has no effect. */
  startSpan(operation: DiagnosticOperation): FinishDiagnosticSpan {
    return this.beginSpan(operation).finish;
  }

  private beginSpan(operation: DiagnosticOperation): { finish: FinishDiagnosticSpan; scope: <T>(work: () => T) => T } {
    if (!this.enabled || !operations.has(operation)) return { finish: () => {}, scope: work => work() };
    const current = this.context.getStore();
    const trace = current && this.traces.has(current) ? current : this.createTrace();
    const parent = this.spanContext.getStore();
    const span = { spanId: randomUUID(), startedAt: new Date().toISOString(),
      ...(parent?.trace === trace ? { parentSpanId: parent.spanId } : {}) };
    const started = performance.now();
    let finished = false;
    const finish: FinishDiagnosticSpan = (outcome = 'ok', usage = {}) => {
      if (finished) return;
      finished = true;
      this.recordInternal(trace, { operation, outcome, durationMs: Math.min(86_400_000, performance.now() - started),
        inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }, span);
    };
    return { finish, scope: work => this.spanContext.run({ trace, spanId: span.spanId }, work) };
  }

  /** Time an asynchronous operation without capturing its arguments, result or error text. */
  async span<T>(operation: DiagnosticOperation, work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!this.enabled) return work();
    return this.withTrace(async () => {
      const { finish, scope } = this.beginSpan(operation);
      try {
        const result = await scope(work);
        finish(signal?.aborted ? 'cancelled' : 'ok');
        return result;
      } catch (error) {
        const name = error instanceof Error ? error.name : '';
        finish(signal?.aborted || name === 'AbortError' ? 'cancelled' : name === 'TimeoutError' ? 'timeout' : 'failed');
        throw error;
      }
    });
  }

  clear(): void {
    this.resources.reset(this.enabled);
    this.events.length = 0;
    this.dropped = 0;
    this.traces = new WeakMap<DiagnosticTrace, string>();
    this.taskReferences = new WeakMap<DiagnosticTrace, string>();
    this.retainedTasks.clear();
    this.taskKey = randomBytes(32);
  }

  /** Handles are opaque and generated here so callers cannot inject identifiers or paths. */
  createTrace(): DiagnosticTrace {
    const handle = Object.freeze({});
    this.traces.set(handle, randomUUID());
    return handle;
  }

  record(trace: DiagnosticTrace, input: {
    operation: DiagnosticOperation; outcome: DiagnosticOutcome; durationMs: number;
    inputTokens?: number; outputTokens?: number;
  }): boolean {
    return this.recordInternal(trace, input);
  }

  private recordInternal(trace: DiagnosticTrace, input: {
    operation: DiagnosticOperation; outcome: DiagnosticOutcome; durationMs: number;
    inputTokens?: number; outputTokens?: number;
  }, span?: { spanId: string; parentSpanId?: string; startedAt: string }): boolean {
    if (!this.enabled || !trace || typeof trace !== 'object' || !input || typeof input !== 'object') return false;
    const traceId = this.traces.get(trace);
    if (!traceId || !operations.has(input.operation) || !outcomes.has(input.outcome) ||
        typeof input.durationMs !== 'number' || !Number.isFinite(input.durationMs) || input.durationMs < 0 || input.durationMs > 86_400_000 ||
        (input.inputTokens !== undefined && !validCount(input.inputTokens)) ||
        (input.outputTokens !== undefined && !validCount(input.outputTokens))) return false;
    // Construct a new record explicitly. Unknown properties are never copied.
    const event: DiagnosticEvent = {
      timestamp: new Date().toISOString(), traceId, operation: input.operation, outcome: input.outcome,
      durationMs: Math.round(input.durationMs),
      ...(span ?? {}),
      ...(input.inputTokens === undefined ? {} : { inputTokens: input.inputTokens }),
      ...(input.outputTokens === undefined ? {} : { outputTokens: input.outputTokens })
    };
    if (this.events.length === this.capacity) {
      const evicted = this.events.shift()!;
      if (!this.events.some(item => item.traceId === evicted.traceId)) this.retainedTasks.delete(evicted.traceId);
      this.dropped = Math.min(Number.MAX_SAFE_INTEGER, this.dropped + 1);
    }
    this.events.push(event);
    const reference = this.taskReferences.get(trace);
    if (reference) this.retainedTasks.set(traceId, reference);
    return true;
  }

  /** Local lookup across retained traces. References rotate on clear/restart. */
  exportTask(projectId: string, taskId: string): DiagnosticTaskExport | undefined {
    if (!this.enabled) return undefined;
    const taskReference = this.taskReference(projectId, taskId);
    const events = this.events.filter(event => this.retainedTasks.get(event.traceId) === taskReference);
    if (!events.length) return undefined;
    return { schemaVersion: 1, taskReference, possiblyIncomplete: this.dropped > 0,
      events: events.map(event => ({ ...event })), statistics: this.statistics(events) };
  }

  /** Return detached copies suitable for an explicitly requested local download. */
  snapshot(): DiagnosticSnapshot {
    const processResources = this.enabled ? this.resources.sample() : undefined;
    return { schemaVersion: 1, enabled: this.enabled, capacity: this.capacity, dropped: this.dropped,
      events: this.events.map(event => ({ ...event })), statistics: this.statistics(this.events),
      ...(processResources ? { processResources } : {}) };
  }

  /** Export only the retained, allow-listed events for one locally generated trace.
   * Eviction anywhere in the ring makes completeness uncertain. No caller-supplied
   * text is included, and a missing trace produces no export.
   */
  exportTrace(traceId: string): DiagnosticTraceExport | undefined {
    if (!this.enabled || typeof traceId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(traceId)) return undefined;
    const events = this.events.filter(event => event.traceId === traceId);
    if (!events.length) return undefined;
    return { schemaVersion: 1, traceId, possiblyIncomplete: this.dropped > 0,
      events: events.map(event => ({ ...event })), statistics: this.statistics(events) };
  }

  private statistics(samples: readonly DiagnosticEvent[]): DiagnosticStatistics[] {
    // Statistics describe retained events only. Nearest-rank percentiles are
    // computed over at most capacity samples, with no identifiers in the result.
    const statistics: DiagnosticStatistics[] = [];
    for (const operation of diagnosticOperations) {
      const events = samples.filter(event => event.operation === operation);
      if (!events.length) continue;
      const durations = events.map(event => event.durationMs).sort((a, b) => a - b);
      const outcomes: Record<DiagnosticOutcome, number> = { ok: 0, failed: 0, cancelled: 0, timeout: 0, blocked: 0 };
      for (const event of events) outcomes[event.outcome]++;
      const percentile = (fraction: number) => durations[Math.ceil(fraction * durations.length) - 1]!;
      statistics.push({ operation, count: events.length, outcomes, latencyMs: { p50: percentile(0.5), p95: percentile(0.95) } });
    }
    return statistics;
  }
}
