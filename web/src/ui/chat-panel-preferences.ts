export const MIN_PANEL_PERCENT = 30;
export const MAX_PANEL_PERCENT = 60;
export const DEFAULT_PANEL_PERCENT = 40;
export const PANEL_WIDTH_KEY = 'echa.workspace-panel-width';

export function clampPanelPercent(value: number): number {
  return Number.isFinite(value) ? Math.max(MIN_PANEL_PERCENT, Math.min(MAX_PANEL_PERCENT, Math.round(value))) : DEFAULT_PANEL_PERCENT;
}

export function readPanelPercent(): number {
  try {
    const stored = localStorage.getItem(PANEL_WIDTH_KEY);
    return stored === null || !stored.trim() ? DEFAULT_PANEL_PERCENT : clampPanelPercent(Number(stored));
  } catch { return DEFAULT_PANEL_PERCENT; }
}

export function savePanelPercent(value: number): void {
  try { localStorage.setItem(PANEL_WIDTH_KEY, String(clampPanelPercent(value))); } catch { /* Resizing still works without storage. */ }
}
