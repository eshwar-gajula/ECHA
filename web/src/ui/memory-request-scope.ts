/** Fences asynchronous memory operations to the current saved-memory revision. */
export function createMemoryRequestScope() {
  let revision = '';
  let active: AbortController | null = null;
  function cancel() { active?.abort(); active = null; }
  return {
    setRevision(next: string) {
      if (next === revision) return false;
      revision = next;
      cancel();
      return true;
    },
    start() {
      if (active) return null;
      active = new AbortController();
      return active;
    },
    isCurrent(request: AbortController) { return active === request && !request.signal.aborted; },
    finish(request: AbortController) { if (active === request) active = null; },
    cancel
  };
}
