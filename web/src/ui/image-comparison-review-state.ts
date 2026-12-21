export const COMPARISON_ZOOMS = [100, 150, 200, 300] as const;
export type ComparisonZoom = typeof COMPARISON_ZOOMS[number];

/** Clamp zoom controls at the available limits. */
export function stepComparisonZoom(zoom: ComparisonZoom, direction: -1 | 1): ComparisonZoom {
  return COMPARISON_ZOOMS[COMPARISON_ZOOMS.indexOf(zoom) + direction] ?? zoom;
}
