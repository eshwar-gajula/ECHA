import { randomUUID } from 'node:crypto';
import type { Harness, RunEvent } from './harness.js';
import type { Store } from './storage.js';
import type { LocalDiagnostics } from './local-diagnostics.js';

export type PersonalAgentBackgroundDaemonOptions = {
  instanceId?: string;
  processId?: number;
  pollIntervalMs?: number;
  heartbeatIntervalMs?: number;
  diagnostics?: LocalDiagnostics;
};

function boundedInterval(value: number | undefined, fallback: number, max: number): number {
  return Number.isInteger(value) ? Math.max(100, Math.min(max, value!)) : fallback;
}

function waitForWork(signal: AbortSignal, delayMs: number): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, delayMs);
    signal.addEventListener('abort', finish, { once: true });
  });
}

/** A single-owner, local-only worker for explicitly authorized personal-agent tasks. */
export class PersonalAgentBackgroundDaemon {
  private readonly instanceId: string;
  private readonly processId: number;
  private readonly pollIntervalMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly diagnostics?: LocalDiagnostics;
  private controller: AbortController | undefined;
  private activeRun: Promise<void> | undefined;

  constructor(private readonly store: Store, private readonly harness: Harness,
    options: PersonalAgentBackgroundDaemonOptions = {}) {
    this.instanceId = options.instanceId ?? randomUUID();
    this.processId = options.processId ?? process.pid;
    this.pollIntervalMs = boundedInterval(options.pollIntervalMs, 750, 10_000);
    this.heartbeatIntervalMs = boundedInterval(options.heartbeatIntervalMs, 2_000, 5_000);
    this.diagnostics = options.diagnostics;
  }

  run(signal?: AbortSignal): Promise<void> {
    if (this.activeRun) return this.activeRun;
    const controller = new AbortController();
    this.controller = controller;
    const abortFromParent = () => controller.abort(signal?.reason);
    if (signal) {
      if (signal.aborted) abortFromParent();
      else signal.addEventListener('abort', abortFromParent, { once: true });
    }
    this.activeRun = this.runOwned(this.controller.signal).finally(() => {
      signal?.removeEventListener('abort', abortFromParent);
      this.activeRun = undefined;
      if (this.controller === controller) this.controller = undefined;
    });
    return this.activeRun;
  }

  async stop(): Promise<void> {
    this.controller?.abort(new Error('BACKGROUND_DAEMON_STOPPED'));
    await this.activeRun;
  }

  private async runOwned(signal: AbortSignal): Promise<void> {
    if (!this.store.tryAcquirePersonalAgentDaemon(this.instanceId, this.processId)) {
      throw new Error('BACKGROUND_DAEMON_NOT_ENABLED_OR_ALREADY_RUNNING');
    }
    const heartbeat = setInterval(() => {
      try {
        if (!this.store.heartbeatPersonalAgentDaemon(this.instanceId) || !this.store.personalAgentDaemonEnabled()) {
          this.controller?.abort(new Error('BACKGROUND_DAEMON_DISABLED_OR_LEASE_LOST'));
        }
      } catch { this.controller?.abort(new Error('BACKGROUND_DAEMON_HEARTBEAT_FAILED')); }
    }, this.heartbeatIntervalMs);
    heartbeat.unref();
    try {
      while (!signal.aborted && this.store.personalAgentDaemonEnabled()) {
        const now = new Date().toISOString();
        this.store.processPersonalAgentEventTriggers(this.instanceId, now, 20);
        this.store.promoteDuePersonalAgentSchedules(this.instanceId, now, 20);
        this.store.deliverDuePersonalAgentTriggerNotifications(this.instanceId, now, 20);
        const tasks = this.store.listAuthorizedBackgroundTasks(20);
        if (!tasks.length) {
          await waitForWork(signal, this.pollIntervalMs);
          continue;
        }
        for (const candidate of tasks) {
          if (signal.aborted || !this.store.personalAgentDaemonEnabled()) break;
          let started = false;
          try {
            const execute = async () => {
              const finishQueue = this.diagnostics?.startSpan('queue.process');
              const finishWorker = this.diagnostics?.startSpan('worker.execute');
              try {
                const result = await this.harness.runNext(candidate.projectId, {
                  privacy: 'local-only', taskId: candidate.taskId, background: true, backgroundInstanceId: this.instanceId, maxSteps: 6, signal
                }, (event: RunEvent) => {
                  if (event.type !== 'task.started' || started) return;
                  started = true;
                  try { this.store.recordPersonalAgentBackgroundEvent(candidate.projectId, candidate.taskId, 'started'); }
                  catch { /* Task state remains the source of truth if the optional event journal cannot be written. */ }
                });
                const outcome = signal.aborted || result?.state === 'cancelled' ? 'cancelled' :
                  result?.state === 'failed' ? 'failed' : result?.state === 'completed' ? 'ok' : 'blocked';
                finishWorker?.(outcome);
                finishQueue?.(outcome);
                return result;
              } catch (error) {
                finishWorker?.(signal.aborted ? 'cancelled' : 'failed');
                finishQueue?.(signal.aborted ? 'cancelled' : 'failed');
                throw error;
              }
            };
            const result = await (this.diagnostics ? this.diagnostics.withTrace(execute) : execute());
            if (started && result) {
              try { this.store.recordPersonalAgentBackgroundEvent(candidate.projectId, candidate.taskId, 'stopped'); }
              catch { /* Task state remains the source of truth if the optional event journal cannot be written. */ }
            }
          } catch (error) {
            if (signal.aborted) break;
            const code = error instanceof Error && /^[A-Z0-9_]{1,80}$/.test(error.message)
              ? error.message : 'BACKGROUND_TASK_RUN_FAILED';
            this.store.failPersonalAgentDaemon(this.instanceId, code);
            throw error;
          }
        }
      }
    } finally {
      clearInterval(heartbeat);
      this.store.releasePersonalAgentDaemon(this.instanceId);
    }
  }
}
