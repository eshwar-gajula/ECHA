/** Back off short-lived connections, including streams that open and immediately fail. */
export class ProjectStreamRetry {
  private failures = 0;
  private connectedAt: number | null = null;

  connected(now: number): void { this.connectedAt = now; }

  nextDelay(now: number, retryAfterMs?: number): number {
    if (this.connectedAt !== null && now - this.connectedAt >= 10_000) this.failures = 0;
    this.connectedAt = null;
    this.failures = Math.min(this.failures + 1, 6);
    const backoff = Math.min(1_000 * 2 ** (this.failures - 1), 15_000);
    const serverDelay = retryAfterMs !== undefined && Number.isSafeInteger(retryAfterMs) && retryAfterMs > 0 && retryAfterMs <= 60_000
      ? retryAfterMs : 0;
    return Math.max(backoff, serverDelay);
  }
}
