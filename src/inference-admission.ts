import { freemem } from 'node:os';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Privacy, ProviderKind } from './models.js';

export type InferencePriority = 'interactive' | 'background';
export type InferenceAdmissionRequest = { privacy: Privacy; kind: ProviderKind; priority?: InferencePriority; signal?: AbortSignal };
export type InferenceLease = { release(): void };
type Entry = { request: InferenceAdmissionRequest; resolve: (lease: InferenceLease) => void; reject: (error: Error) => void;
  abort: () => void; timer: NodeJS.Timeout };
type Lane = { active: number; interactive: Entry[]; background: Entry[]; streak: number };
export type InferenceAdmissionOptions = {
  localConcurrency?: number; cloudConcurrency?: number; maxQueued?: number; waitTimeoutMs?: number;
  minimumFreeBytes?: number; freeBytes?: () => number;
};

/** Local model concurrency is opt-in because inference servers may share limited GPU memory. */
export function localInferenceConcurrencyFromEnvironment(raw: string | undefined): number {
  if (raw === undefined || raw === '') return 1;
  if (!/^[1-4]$/u.test(raw)) throw new Error('INVALID_LOCAL_INFERENCE_CONCURRENCY');
  return Number(raw);
}

/** Bounded process-local admission. A lease stays held until the caller settles the actual inference. */
export class InferenceAdmission {
  private readonly priorityContext = new AsyncLocalStorage<InferencePriority>();
  private readonly lanes: Record<ProviderKind, Lane> = {
    local: { active: 0, interactive: [], background: [], streak: 0 },
    'cloud-gateway': { active: 0, interactive: [], background: [], streak: 0 }
  };
  private readonly limits: Record<ProviderKind, number>;
  private readonly maxQueued: number;
  private readonly waitTimeoutMs: number;
  private readonly minimumFreeBytes: number;
  private readonly freeBytes: () => number;
  private wake: NodeJS.Timeout | undefined;
  private closed = false;
  /** Propagate scheduling priority through nested model calls without changing their signatures. */
  withPriority<T>(priority: InferencePriority, operation: () => T): T {
    if (priority !== 'interactive' && priority !== 'background') throw new Error('INVALID_INFERENCE_ADMISSION_REQUEST');
    return this.priorityContext.run(priority, operation);
  }
  constructor(options: InferenceAdmissionOptions = {}) {
    const integer = (value: number | undefined, fallback: number, min: number, max: number) => {
      if (value === undefined) return fallback;
      if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error('INVALID_INFERENCE_ADMISSION_OPTIONS');
      return value;
    };
    this.limits = { local: integer(options.localConcurrency, 1, 1, 4), 'cloud-gateway': integer(options.cloudConcurrency, 4, 1, 16) };
    this.maxQueued = integer(options.maxQueued, 64, 0, 1024);
    this.waitTimeoutMs = integer(options.waitTimeoutMs, 30_000, 100, 300_000);
    this.minimumFreeBytes = integer(options.minimumFreeBytes, 512 * 1024 * 1024, 0, Number.MAX_SAFE_INTEGER);
    this.freeBytes = options.freeBytes ?? freemem;
  }
  private localReady() {
    try { const free = this.freeBytes(); return Number.isFinite(free) && free >= this.minimumFreeBytes; }
    catch { return false; }
  }
  private scheduleWake() {
    if (this.wake || this.closed) return;
    this.wake = setTimeout(() => { this.wake = undefined; this.drain('local'); }, 1000);
    this.wake.unref();
  }
  private drain(kind: ProviderKind) {
    const lane = this.lanes[kind];
    while (!this.closed && lane.active < this.limits[kind] && (lane.interactive.length || lane.background.length)) {
      if (kind === 'local' && !this.localReady()) { this.scheduleWake(); return; }
      // After three interactive grants, service a waiting background request.
      const queue = lane.background.length && (!lane.interactive.length || lane.streak >= 3) ? lane.background : lane.interactive;
      const entry = queue.shift()!;
      this.clean(entry);
      if (entry.request.signal?.aborted) { entry.reject(new Error('INFERENCE_CANCELLED')); continue; }
      lane.streak = queue === lane.interactive ? Math.min(3, lane.streak + 1) : 0;
      lane.active++;
      let released = false;
      entry.resolve({ release: () => {
        if (released) return;
        released = true; lane.active--; this.drain(kind);
      } });
    }
  }
  private clean(entry: Entry) {
    clearTimeout(entry.timer);
    entry.request.signal?.removeEventListener('abort', entry.abort);
  }
  acquire(request: InferenceAdmissionRequest): Promise<InferenceLease> {
    if (this.closed) return Promise.reject(new Error('INFERENCE_ADMISSION_CLOSED'));
    if (!['local-only', 'cloud-assisted'].includes(request.privacy) || !['local', 'cloud-gateway'].includes(request.kind) ||
        (request.priority !== undefined && !['interactive', 'background'].includes(request.priority))) {
      return Promise.reject(new Error('INVALID_INFERENCE_ADMISSION_REQUEST'));
    }
    if (request.privacy === 'local-only' && request.kind !== 'local') return Promise.reject(new Error('INFERENCE_PRIVACY_DENIED'));
    if (request.signal?.aborted) return Promise.reject(new Error('INFERENCE_CANCELLED'));
    request = { ...request, priority: request.priority ?? this.priorityContext.getStore() ?? 'interactive' };
    const lane = this.lanes[request.kind];
    const waiting = Object.values(this.lanes).reduce((n, l) => n + l.interactive.length + l.background.length, 0);
    const immediate = lane.active < this.limits[request.kind] && !lane.interactive.length && !lane.background.length &&
      (request.kind !== 'local' || this.localReady());
    if (!immediate && waiting >= this.maxQueued) return Promise.reject(new Error('INFERENCE_QUEUE_FULL'));
    return new Promise((resolve, reject) => {
      const queue = request.priority === 'background' ? lane.background : lane.interactive;
      const remove = (code: string) => {
        const index = queue.indexOf(entry);
        if (index < 0) return;
        queue.splice(index, 1); this.clean(entry); reject(new Error(code)); this.drain(request.kind);
      };
      const abort = () => remove('INFERENCE_CANCELLED');
      const timer = setTimeout(() => remove('INFERENCE_QUEUE_TIMEOUT'), this.waitTimeoutMs);
      const entry: Entry = { request, resolve, reject, abort, timer };
      queue.push(entry);
      request.signal?.addEventListener('abort', abort, { once: true });
      if (request.signal?.aborted) abort();
      this.drain(request.kind);
    });
  }
  snapshot() {
    return Object.fromEntries(Object.entries(this.lanes).map(([kind, lane]) => [kind,
      { active: lane.active, queued: lane.interactive.length + lane.background.length, limit: this.limits[kind as ProviderKind] }]));
  }
  dispose() {
    this.closed = true;
    if (this.wake) clearTimeout(this.wake);
    this.wake = undefined;
    for (const lane of Object.values(this.lanes)) {
      for (const entry of [...lane.interactive, ...lane.background]) { this.clean(entry); entry.reject(new Error('INFERENCE_ADMISSION_CLOSED')); }
      lane.interactive.length = 0; lane.background.length = 0;
    }
  }
}
