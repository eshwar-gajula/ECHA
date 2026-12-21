type ScopedReceipt = { projectId: string; conversationId: string; expiresAt: number };

/** Short-lived, conversation-bound receipts. Invalid scopes never resolve. */
export class ScopedReceiptCache<T extends ScopedReceipt> extends Map<string, T> {
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly generations = new Map<string, string>();

  constructor(private readonly writable: (projectId: string, conversationId: string) => boolean,
    private readonly now: () => number = Date.now, sweepMs = 30_000,
    private readonly generation: (projectId: string, conversationId: string) => string = () => '') {
    super();
    this.timer = setInterval(() => this.sweep(), sweepMs);
    this.timer.unref();
  }

  override get(id: string): T | undefined {
    const record = super.get(id);
    if (record && (record.expiresAt <= this.now() || !this.writable(record.projectId, record.conversationId) ||
        this.generations.get(id) !== this.generation(record.projectId, record.conversationId))) {
      this.delete(id);
      return undefined;
    }
    return record;
  }

  override set(id: string, record: T): this {
    if (record.expiresAt > this.now() && this.writable(record.projectId, record.conversationId)) {
      this.generations.set(id, this.generation(record.projectId, record.conversationId));
      super.set(id, record);
    }
    return this;
  }

  override delete(id: string): boolean { this.generations.delete(id); return super.delete(id); }
  override clear(): void { this.generations.clear(); super.clear(); }

  removeScope(projectId: string, conversationId: string): void {
    for (const [id, record] of this) {
      if (record.projectId === projectId && record.conversationId === conversationId) this.delete(id);
    }
  }

  sweep(): void {
    const validScopes = new Map<string, { writable: boolean; generation: string }>();
    for (const [id, record] of this) {
      const scope = JSON.stringify([record.projectId, record.conversationId]);
      if (record.expiresAt <= this.now()) { this.delete(id); continue; }
      let state = validScopes.get(scope);
      if (state === undefined) {
        state = { writable: this.writable(record.projectId, record.conversationId),
          generation: this.generation(record.projectId, record.conversationId) };
        validScopes.set(scope, state);
      }
      if (!state.writable || this.generations.get(id) !== state.generation) this.delete(id);
    }
  }

  dispose(): void { clearInterval(this.timer); this.clear(); }
}
