/** Tracks direct chat requests so removing a conversation also stops its provider work. */
export class ConversationRequestLeases {
  private readonly requests = new Map<string, Set<AbortController>>();
  private readonly generations = new WeakMap<AbortController, string>();
  private readonly timer: ReturnType<typeof setInterval>;
  private disposed = false;

  constructor(private readonly isWritable: (projectId: string, conversationId: string) => boolean, intervalMs = 1000,
    private readonly generation: (projectId: string, conversationId: string) => string = () => '') {
    this.timer = setInterval(() => this.reconcile(), intervalMs);
    this.timer.unref();
  }

  private key(projectId: string, conversationId: string): string { return JSON.stringify([projectId, conversationId]); }

  acquire(scope: { projectId: string; conversationId: string } | null, parent: AbortSignal) {
    if (!scope) return { signal: parent, release: () => {}, check: () => parent.throwIfAborted() };
    const key = this.key(scope.projectId, scope.conversationId);
    const controller = new AbortController();
    this.generations.set(controller, this.generation(scope.projectId, scope.conversationId));
    const requests = this.requests.get(key) ?? new Set<AbortController>();
    requests.add(controller);
    this.requests.set(key, requests);
    const abortParent = () => controller.abort(parent.reason);
    const release = () => {
      parent.removeEventListener('abort', abortParent);
      controller.signal.removeEventListener('abort', release);
      requests.delete(controller);
      if (!requests.size && this.requests.get(key) === requests) this.requests.delete(key);
    };
    controller.signal.addEventListener('abort', release, { once: true });
    parent.addEventListener('abort', abortParent, { once: true });
    if (parent.aborted) abortParent();
    const check = () => {
      if (!controller.signal.aborted && (this.disposed || !this.isWritable(scope.projectId, scope.conversationId) ||
          this.generations.get(controller) !== this.generation(scope.projectId, scope.conversationId))) {
        controller.abort(new DOMException('CONVERSATION_READONLY', 'AbortError'));
      }
      controller.signal.throwIfAborted();
    };
    if (!controller.signal.aborted) {
      try { check(); } catch { /* A rejected lease is returned already aborted. */ }
    }
    return { signal: controller.signal, release, check };
  }

  cancel(projectId: string, conversationId: string): void {
    const requests = this.requests.get(this.key(projectId, conversationId));
    if (requests) for (const controller of [...requests]) controller.abort(new DOMException('CONVERSATION_READONLY', 'AbortError'));
  }

  /** Also observes deletion or archival performed by another gateway process. */
  reconcile(): void {
    for (const key of [...this.requests.keys()]) {
      const [projectId, conversationId] = JSON.parse(key) as [string, string];
      const writable = this.isWritable(projectId, conversationId);
      const generation = this.generation(projectId, conversationId);
      for (const controller of [...(this.requests.get(key) ?? [])]) {
        if (!writable || this.generations.get(controller) !== generation) {
          controller.abort(new DOMException('CONVERSATION_READONLY', 'AbortError'));
        }
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    clearInterval(this.timer);
    for (const requests of [...this.requests.values()]) {
      for (const controller of [...requests]) controller.abort(new Error('GATEWAY_DISPOSED'));
    }
  }
}
