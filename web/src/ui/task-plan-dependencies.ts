import type { TaskPlanStep } from '../api';

/** Adding step → dependency is safe only if dependency cannot reach step. */
export function canAddPlanDependency(steps: readonly TaskPlanStep[], stepId: string, dependencyId: string): boolean {
  const graph = new Map(steps.map(step => [step.id, step.dependsOn]));
  if (stepId === dependencyId || !graph.has(stepId) || !graph.has(dependencyId)) return false;
  const visited = new Set<string>();
  const pending = [dependencyId];
  while (pending.length) {
    const id = pending.pop()!;
    if (id === stepId) return false;
    if (visited.has(id)) continue;
    visited.add(id);
    pending.push(...(graph.get(id) ?? []));
  }
  return true;
}

/** A reused step and every reused dependent must remain unchanged together. */
export function invalidatePlanReuse(steps: readonly TaskPlanStep[], reused: readonly string[], changedId: string): string[] {
  const invalid = new Set([changedId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const step of steps) {
      if (!invalid.has(step.id) && step.dependsOn.some(id => invalid.has(id))) {
        invalid.add(step.id);
        changed = true;
      }
    }
  }
  return reused.filter(id => !invalid.has(id));
}
