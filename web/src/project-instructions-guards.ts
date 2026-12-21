export type ProjectInstructionsNavigationDecision = 'proceed' | 'save-in-progress' | 'discard-cancelled';

export function decideProjectInstructionsNavigation(saving: boolean, dirty: boolean, confirmDiscard: () => boolean): ProjectInstructionsNavigationDecision {
  if (saving) return 'save-in-progress';
  if (dirty && !confirmDiscard()) return 'discard-cancelled';
  return 'proceed';
}

export function shouldGuardProjectInstructionsUnload(dirty: boolean, saving: boolean): boolean {
  return dirty || saving;
}

export function canCommitProjectInstructionsCache(startGeneration: number, currentGeneration: number, connected: boolean): boolean {
  return connected && startGeneration === currentGeneration;
}
