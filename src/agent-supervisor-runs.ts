import type { Harness } from './harness.js';
import type { AgentSupervisorRun } from './agent-supervisor.js';
import type { Store } from './storage.js';

type ActiveRun = {
  projectId: string;
  parentTaskId: string;
  controller: AbortController;
  heartbeat: ReturnType<typeof setInterval>;
  deadlineTimer: ReturnType<typeof setTimeout>;
  promise: Promise<void>;
};

const SUPERVISOR_HEARTBEAT_MS = 10_000;

/** Process-owned background dispatcher. It only launches exact, persisted child IDs in local-only mode. */
export class AgentSupervisorRuns {
  private readonly active = new Map<string, ActiveRun>();
  private readonly recoveryTimer: ReturnType<typeof setInterval>;
  private disposed = false;

  constructor(private readonly store: Store, private readonly harness: Harness) {
    this.recoveryTimer = setInterval(() => {
      try {
        this.store.reconcileInterruptedExecution();
        this.resumeQueuedRuns();
      } catch {
        // A later pass can retry reconciliation; no work is replayed from an expired run.
      }
    }, 5_000);
    this.recoveryTimer.unref();
    queueMicrotask(() => {
      try { this.resumeQueuedRuns(); } catch { /* The recovery interval retries persisted queued runs. */ }
    });
  }

  start(projectId: string, parentTaskId: string, idempotencyKey: string): { run: AgentSupervisorRun; created: boolean } {
    if (this.disposed) throw new Error('AGENT_SUPERVISOR_UNAVAILABLE');
    const result = this.store.createAgentSupervisorRun(projectId, parentTaskId, idempotencyKey);
    this.launch(projectId, parentTaskId, result.run.id);
    return { run: this.store.getAgentSupervisorRun(projectId, parentTaskId, result.run.id)!, created: result.created };
  }

  retryFailedChild(projectId: string, parentTaskId: string, priorRunId: string, assignmentId: string,
    idempotencyKey: string): { run: AgentSupervisorRun; created: boolean } {
    if (this.disposed) throw new Error('AGENT_SUPERVISOR_UNAVAILABLE');
    const result = this.store.createAgentSupervisorChildRetryRun(projectId, parentTaskId, priorRunId, assignmentId, idempotencyKey);
    this.launch(projectId, parentTaskId, result.run.id);
    return { run: this.store.getAgentSupervisorRun(projectId, parentTaskId, result.run.id)!, created: result.created };
  }

  cancel(projectId: string, parentTaskId: string, runId: string): AgentSupervisorRun | undefined {
    const run = this.store.requestCancelAgentSupervisorRun(projectId, parentTaskId, runId);
    if (!run) return undefined;
    const active = this.active.get(runId);
    active?.controller.abort(new Error('AGENT_SUPERVISOR_CANCELLED'));
    for (const child of run.children) {
      if (child.taskState === 'running' || child.taskState === 'waiting' || child.taskState === 'recovering') {
        this.harness.cancel(child.childTaskId);
      }
    }
    if (!active) this.store.finalizeAgentSupervisorRun(projectId, parentTaskId, runId);
    return this.store.getAgentSupervisorRun(projectId, parentTaskId, runId);
  }

  cancelForParent(projectId: string, parentTaskId: string): void {
    for (const run of this.store.listAgentSupervisorRuns(projectId, parentTaskId)) {
      if (run.state === 'queued' || run.state === 'running' || run.state === 'cancelling') this.cancel(projectId, parentTaskId, run.id);
    }
  }

  dispose(): void {
    this.disposed = true;
    clearInterval(this.recoveryTimer);
    for (const [runId, run] of this.active) {
      run.controller.abort(new Error('AGENT_SUPERVISOR_SHUTDOWN'));
      try { this.store.requestCancelAgentSupervisorRun(run.projectId, run.parentTaskId, runId); }
      catch { /* The persisted lease will expire and be reconciled on restart. */ }
    }
  }

  private resumeQueuedRuns(): void {
    if (this.disposed) return;
    for (const run of this.store.listQueuedAgentSupervisorRuns()) this.launch(run.projectId, run.parentTaskId, run.runId);
  }

  private launch(projectId: string, parentTaskId: string, runId: string): void {
    if (this.disposed || this.active.has(runId) || !this.store.claimAgentSupervisorRun(projectId, parentTaskId, runId)) return;
    const run = this.store.getAgentSupervisorRun(projectId, parentTaskId, runId);
    if (!run) return;
    const controller = new AbortController();
    const deadlineTimer = setTimeout(() => {
      controller.abort(new Error('AGENT_SUPERVISOR_DEADLINE_EXCEEDED'));
      try {
        const expired = this.store.expireAgentSupervisorRun(projectId, parentTaskId, runId);
        if (expired?.state !== 'needs-review') return;
        for (const child of expired.children) {
          if (['running', 'waiting', 'recovering'].includes(child.taskState)) this.harness.cancel(child.childTaskId);
        }
      } catch { /* Execution is already stopped; the recovery interval reconciles the expired lease. */ }
    }, Math.max(0, Date.parse(run.deadlineAt) - Date.now()));
    deadlineTimer.unref();
    const heartbeat = setInterval(() => {
      if (controller.signal.aborted) return;
      let renewed = false;
      try { renewed = this.store.renewAgentSupervisorRunLease(projectId, parentTaskId, runId); }
      catch { /* A failed renewal cannot authorize continued execution. */ }
      if (!renewed) {
        controller.abort(new Error('AGENT_SUPERVISOR_LEASE_LOST'));
        try {
          for (const child of this.store.getAgentSupervisorRun(projectId, parentTaskId, runId)?.children ?? []) {
            if (child.taskState === 'running') this.harness.cancel(child.childTaskId);
          }
        } catch { /* The execution signal is already aborted. */ }
      }
    }, SUPERVISOR_HEARTBEAT_MS);
    heartbeat.unref();
    const active: ActiveRun = { projectId, parentTaskId, controller, heartbeat, deadlineTimer, promise: Promise.resolve() };
    this.active.set(runId, active);
    active.promise = this.execute(runId, run, controller).catch(() => {
      // Detailed provider errors remain in task state; the public run journal carries only safe identifiers and states.
    }).finally(() => {
      clearInterval(heartbeat);
      clearTimeout(deadlineTimer);
      this.active.delete(runId);
      try {
        if (controller.signal.reason?.message === 'AGENT_SUPERVISOR_INTERRUPTED') {
          // Retry the durable fence if the original storage failure was transient. If it
          // remains unavailable, leave the lease to expire and be recovered on restart.
          this.store.interruptOwnedAgentSupervisorRun(projectId, parentTaskId, runId);
        } else {
          this.store.finalizeAgentSupervisorRun(projectId, parentTaskId, runId);
        }
      } catch { /* The persisted lease will expire and be reconciled on restart. */ }
    });
  }

  private async execute(runId: string, run: AgentSupervisorRun, controller: AbortController): Promise<void> {
    const { signal } = controller;
    const workers = Array.from({ length: run.concurrencyLimit }, () => (async () => {
      while (!signal.aborted) {
        const child = this.store.claimNextAgentSupervisorChild(run.projectId, run.parentTaskId, runId);
        if (!child) return;
        try {
          const task = await this.harness.runNext(run.projectId, {
            taskId: child.childTaskId,
            privacy: 'local-only',
            engine: 'native',
            supervisorRunId: runId,
            signal
          }, () => {});
          if (!task && this.store.getTask(run.projectId, child.childTaskId)?.state === 'queued') {
            this.store.blockUnclaimedAgentSupervisorChild(run.projectId, runId, child.childTaskId);
          }
        } catch {
          const state = this.store.getTask(run.projectId, child.childTaskId)?.state;
          // A rejection with an unsettled task leaves its execution outcome unknown.
          // Stop the run rather than dispatching another child under that uncertainty.
          if (!state || state === 'running' || state === 'recovering') throw new Error('AGENT_SUPERVISOR_CHILD_UNSETTLED');
          if (state === 'queued') {
            this.store.blockUnclaimedAgentSupervisorChild(run.projectId, runId, child.childTaskId);
          }
        } finally {
          if (this.store.getTask(run.projectId, child.childTaskId)?.state !== 'queued') {
            this.store.finishAgentSupervisorChild(run.projectId, run.parentTaskId, runId, child.assignmentId);
          }
        }
      }
    })().catch(() => {
      // Unexpected storage or dispatch failures must stop sibling dispatch. Task
      // outcomes and tool effects are never replayed automatically.
      if (signal.aborted) return;
      controller.abort(new Error('AGENT_SUPERVISOR_INTERRUPTED'));
      try { this.store.interruptOwnedAgentSupervisorRun(run.projectId, run.parentTaskId, runId); }
      catch { /* A later attempt or lease recovery will persist the interruption. */ }
    }));
    await Promise.allSettled(workers);
  }
}
