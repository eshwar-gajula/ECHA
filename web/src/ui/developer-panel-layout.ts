export const DEVELOPER_PANEL_STORAGE_KEY = 'echa.developer.taskRailPercent.v1';
export const DEFAULT_TASK_RAIL_PERCENT = 30;
export const MIN_TASK_RAIL_PERCENT = 22;
export const MAX_TASK_RAIL_PERCENT = 48;

export function clampTaskRailPercent(value: number): number {
  return Number.isFinite(value) ? Math.min(MAX_TASK_RAIL_PERCENT, Math.max(MIN_TASK_RAIL_PERCENT, Math.round(value)))
    : DEFAULT_TASK_RAIL_PERCENT;
}

export function taskRailKeyboardPercent(current: number, key: string, largeStep = false): number | null {
  const step = largeStep ? 5 : 2;
  if (key === 'ArrowLeft') return clampTaskRailPercent(current - step);
  if (key === 'ArrowRight') return clampTaskRailPercent(current + step);
  if (key === 'Home') return MIN_TASK_RAIL_PERCENT;
  if (key === 'End') return MAX_TASK_RAIL_PERCENT;
  return null;
}

export function readTaskRailPercent(storage: Pick<Storage, 'getItem'>): number {
  try {
    const stored = storage.getItem(DEVELOPER_PANEL_STORAGE_KEY);
    return stored !== null && /^\d{2}$/u.test(stored) ? clampTaskRailPercent(Number(stored)) : DEFAULT_TASK_RAIL_PERCENT;
  } catch { return DEFAULT_TASK_RAIL_PERCENT; }
}

export function saveTaskRailPercent(storage: Pick<Storage, 'setItem'>, value: number): void {
  try { storage.setItem(DEVELOPER_PANEL_STORAGE_KEY, String(clampTaskRailPercent(value))); } catch { /* Layout remains usable without storage. */ }
}
