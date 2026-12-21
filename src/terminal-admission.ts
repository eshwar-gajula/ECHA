/** Shared admission budget for terminal requests whose process starts are asynchronous. */
export class TerminalAdmission {
  private pending = 0;
  private closed = false;
  constructor(private readonly limit: number, private readonly liveCount: () => number) {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('INVALID_SESSION_LIMIT');
  }

  /** Hold the slot until the caller publishes its live session or abandons startup. */
  reserve(): () => void {
    this.assertOpen();
    const live = this.liveCount();
    if (!Number.isSafeInteger(live) || live < 0 || live + this.pending >= this.limit) throw new Error('SESSION_LIMIT');
    this.pending++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.pending--;
    };
  }

  assertOpen(): void { if (this.closed) throw new Error('SESSION_MANAGER_DISPOSED'); }
  close(): void { this.closed = true; }
}
