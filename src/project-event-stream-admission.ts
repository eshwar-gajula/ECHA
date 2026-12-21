/** Bound live event subscriptions and stop them when the API is disposed. */
export class ProjectEventStreamAdmission {
  private readonly subscriptions = new Set<{ projectId: string; abort?: () => void }>();
  private closed = false;

  constructor(private readonly totalLimit = 16, private readonly projectLimit = 4) {
    if (!Number.isSafeInteger(totalLimit) || totalLimit < 1 || !Number.isSafeInteger(projectLimit) || projectLimit < 1) {
      throw new Error('INVALID_EVENT_STREAM_LIMIT');
    }
  }

  reserve(projectId: string): { bind: (abort: () => void) => void; release: () => void } | 'closed' | 'limit' {
    if (this.closed) return 'closed';
    let projectCount = 0;
    for (const subscription of this.subscriptions) if (subscription.projectId === projectId) projectCount++;
    if (this.subscriptions.size >= this.totalLimit || projectCount >= this.projectLimit) return 'limit';
    const subscription: { projectId: string; abort?: () => void } = { projectId };
    this.subscriptions.add(subscription);
    return {
      bind: abort => {
        if (this.closed || !this.subscriptions.has(subscription)) { abort(); return; }
        subscription.abort = abort;
      },
      release: () => { this.subscriptions.delete(subscription); }
    };
  }

  close(): void {
    this.closed = true;
    for (const subscription of this.subscriptions) subscription.abort?.();
    this.subscriptions.clear();
  }
}
