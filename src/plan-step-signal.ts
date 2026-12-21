/** A step owns its deadline and cancellation. Cancelling or disposing it never
 * aborts the task signal or sibling steps. The executor must still apply the
 * appropriate task-level outcome when a step fails or times out.
 */
export class PlanStepSignal {
  private readonly controller = new AbortController();
  private readonly timer: ReturnType<typeof setTimeout>;
  private disposed = false;
  private timedOut = false;
  private readonly onParentAbort: () => void;

  constructor(private readonly parent: AbortSignal, timeoutMs: number) {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000) throw new Error('INVALID_PLAN_TIME_BUDGET');
    this.onParentAbort = () => this.controller.abort(parent.reason);
    this.timer = setTimeout(() => {
      if (this.controller.signal.aborted) return;
      this.timedOut = true;
      this.controller.abort(new Error('TASK_PLAN_TIME_BUDGET'));
    }, timeoutMs);
    if (parent.aborted) this.onParentAbort();
    else parent.addEventListener('abort', this.onParentAbort, { once: true });
  }

  get signal(): AbortSignal { return this.controller.signal; }
  get deadlineExpired(): boolean { return this.timedOut; }

  /** Stop only this step, for example after a sibling fails. */
  cancel(reason: unknown = new Error('TASK_PLAN_STEP_CANCELLED')): void {
    if (this.disposed) return;
    this.controller.abort(reason);
    this.release();
  }

  /** Release the parent listener and deadline after the step settles. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.release();
  }

  private release(): void {
    clearTimeout(this.timer);
    this.parent.removeEventListener('abort', this.onParentAbort);
  }
}
