export type ProjectScopeVersion = {
  projectId: string | null;
  generation: number;
};

export function advanceProjectScope(current: ProjectScopeVersion, nextProjectId: string | null): ProjectScopeVersion {
  return current.projectId === nextProjectId
    ? current
    : { projectId: nextProjectId, generation: current.generation + 1 };
}

export function matchesProjectScope(current: ProjectScopeVersion, projectId: string, generation: number): boolean {
  return current.projectId === projectId && current.generation === generation;
}
