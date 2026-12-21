/** Wake local project streams after a persisted event. A bounded timeout also
 * detects writes from other database connections and drives heartbeats. */
export class ProjectEventNotifier {
  private readonly waiters = new Map<string, Set<() => void>>();
  private closed = false;
  get isClosed(): boolean { return this.closed; }

  notify(projectId: string): void {
    for (const wake of [...(this.waiters.get(projectId) ?? [])]) wake();
  }

  wait(projectId: string, signal: AbortSignal, timeoutMs = 2000): Promise<void> {
    if (this.closed || signal.aborted) return Promise.resolve();
    return new Promise(resolve => {
      const group = this.waiters.get(projectId) ?? new Set<() => void>();
      this.waiters.set(projectId, group);
      const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', finish);
        group.delete(finish);
        if (!group.size) this.waiters.delete(projectId);
        resolve();
      };
      const timer = setTimeout(finish, Math.max(1, Math.min(2000, timeoutMs)));
      group.add(finish);
      signal.addEventListener('abort', finish, { once: true });
    });
  }

  close(): void {
    this.closed = true;
    for (const projectId of [...this.waiters.keys()]) this.notify(projectId);
  }
}
