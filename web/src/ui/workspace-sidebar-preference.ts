export const WORKSPACE_SIDEBAR_STORAGE_KEY = 'echa.workspace.sidebar-collapsed';

export function parseSidebarCollapsed(value: string | null): boolean {
  return value === 'true';
}

/** This preference contains no workspace identity or session information. */
export function readSidebarCollapsed(): boolean {
  try { return parseSidebarCollapsed(localStorage.getItem(WORKSPACE_SIDEBAR_STORAGE_KEY)); }
  catch { return false; }
}

export function saveSidebarCollapsed(collapsed: boolean): boolean {
  try { localStorage.setItem(WORKSPACE_SIDEBAR_STORAGE_KEY, String(collapsed)); return true; }
  catch { return false; }
}
