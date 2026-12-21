export type StreamingResponseSnapshot = Readonly<{ conversationId: string | null; text: string }>;

export function createStreamingResponseStore() {
  let snapshot: StreamingResponseSnapshot = { conversationId: null, text: '' };
  const listeners = new Set<() => void>();
  let generation = 0;

  function publish(next: StreamingResponseSnapshot) {
    if (next.conversationId === snapshot.conversationId && next.text === snapshot.text) return;
    snapshot = next;
    for (const listener of [...listeners]) listener();
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot() { return snapshot; },
    begin(conversationId: string) {
      const owner = ++generation;
      publish({ conversationId, text: '' });
      return owner;
    },
    setText(text: string, owner: number) {
      if (owner === generation && snapshot.conversationId) publish({ conversationId: snapshot.conversationId, text });
    },
    clear(owner?: number) {
      if (owner !== undefined && owner !== generation) return;
      generation++;
      publish({ conversationId: null, text: '' });
    }
  };
}
