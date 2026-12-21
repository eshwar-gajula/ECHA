/** Tracks the last delivered project event across stream reconnects. */
export class ProjectEventCursor {
  private sequence: number | null = null;
  private readonly ids = new Set<string>();

  get initialized(): boolean { return this.sequence !== null; }
  get after(): number { return this.sequence ?? 0; }

  /** Seed once from the initial history page. Later pages must not skip unseen events. */
  seed(sequences: readonly number[], ids: readonly string[] = []): void {
    if (this.initialized) return;
    this.sequence = sequences.reduce((latest, value) => Number.isSafeInteger(value) && value > latest ? value : latest, 0);
    for (const id of ids.slice(-256)) if (id) this.ids.add(id);
  }

  /** The server delivers ascending sequences. Duplicate or stale frames have no side effects. */
  accept(sequence: number, id?: string): boolean {
    if (!Number.isSafeInteger(sequence) || sequence <= this.after) return false;
    // An ID cannot identify two different durable sequences. Preserve the
    // previous cursor so reconnect can replay after a conflicting frame.
    if (id && this.ids.has(id)) throw new Error('ECHA_PROJECT_EVENT_ID_CONFLICT');
    this.sequence = sequence;
    if (id) {
      this.ids.add(id);
      if (this.ids.size > 256) this.ids.delete(this.ids.values().next().value!);
    }
    return true;
  }
}
