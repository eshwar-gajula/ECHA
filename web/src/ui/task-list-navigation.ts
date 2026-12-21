/** Move focus through the current filtered order without selecting or running a task. */
export function taskListFocusTarget(ids: readonly string[], current: string, key: string): string | null {
  const index = ids.indexOf(current);
  if (index < 0 || !ids.length) return null;
  const next = key === 'Home' ? 0 : key === 'End' ? ids.length - 1 :
    key === 'ArrowDown' ? Math.min(index + 1, ids.length - 1) : key === 'ArrowUp' ? Math.max(index - 1, 0) : -1;
  return next < 0 ? null : ids[next] ?? null;
}
