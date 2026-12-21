export type McpProgress = { progress: number; total?: number };
export type McpProgressListener = (value: McpProgress) => void;

/** Accept only increasing, bounded numeric updates for an active request. Server text is untrusted. */
export class McpProgressTracker {
  private last = -1;
  private count = 0;
  constructor(readonly token: string, private readonly listener: McpProgressListener) {}
  receive(value: unknown): void {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const { progressToken, progress, total } = value as Record<string, unknown>;
    if (progressToken !== this.token || typeof progress !== 'number' || !Number.isFinite(progress) ||
        progress < 0 || progress <= this.last || progress > 1e12 || this.count >= 100 ||
        (total !== undefined && (typeof total !== 'number' || !Number.isFinite(total) || total < progress || total > 1e12))) return;
    this.last = progress; this.count++;
    try { this.listener({ progress, ...(typeof total === 'number' ? { total } : {}) }); } catch { /* Progress cannot fail a tool call. */ }
  }
}
