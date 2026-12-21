/** Coordinates list and search reads independently. Changes during a read
 * require a fresh read before publication. A replaced request cannot publish. */
export function createMemoryListRequests() {
  type Lane = 'list' | 'search';
  const active = new Map<Lane, AbortController>();
  let revision = 0;
  function cancel() {
    for (const request of active.values()) request.abort();
    active.clear();
    revision++;
  }
  return {
    cancel,
    changed() { revision++; },
    cancelLane(lane: Lane) { active.get(lane)?.abort(); active.delete(lane); },
    busy(lane: Lane) { return active.has(lane); },
    async read<T>(lane: Lane, load: (signal: AbortSignal) => Promise<T>, publish: (value: T) => void): Promise<boolean> {
      active.get(lane)?.abort();
      const request = new AbortController();
      active.set(lane, request);
      try {
        while (active.get(lane) === request && !request.signal.aborted) {
          const started = revision;
          const value = await load(request.signal);
          if (active.get(lane) !== request || request.signal.aborted) return false;
          if (started !== revision) continue;
          publish(value);
          return true;
        }
        return false;
      } catch (error) {
        if (active.get(lane) !== request || request.signal.aborted) return false;
        throw error;
      } finally {
        if (active.get(lane) === request) active.delete(lane);
      }
    }
  };
}
