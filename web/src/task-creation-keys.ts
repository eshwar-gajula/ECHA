/** Retain an attempt's key across uncertain responses until creation is confirmed. */
export function createTaskCreationKeys(randomKey: () => string = () => crypto.randomUUID()) {
  const attempts = new Map<string, string>();
  const identity = (projectId: string, objective: string) => JSON.stringify([projectId, objective.trim()]);
  return {
    get(projectId: string, objective: string) {
      const id = identity(projectId, objective);
      const existing = attempts.get(id);
      if (existing) return existing;
      const key = randomKey();
      // Bound sensitive in-memory draft retention for abandoned attempts.
      if (attempts.size >= 128) attempts.delete(attempts.keys().next().value!);
      attempts.set(id, key);
      return key;
    },
    confirmed(projectId: string, objective: string, key: string) {
      const id = identity(projectId, objective);
      if (attempts.get(id) === key) attempts.delete(id);
    },
    clear() { attempts.clear(); }
  };
}
