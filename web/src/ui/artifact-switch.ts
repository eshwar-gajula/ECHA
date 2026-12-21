/** Decide whether a library selection can replace the current editor. */
export function artifactSwitchAction(currentId: string | null, targetId: string, busy: boolean, dirty: boolean, conflict: boolean): 'ignore' | 'confirm' | 'switch' {
  if (busy || currentId === targetId) return 'ignore';
  return dirty || conflict ? 'confirm' : 'switch';
}
