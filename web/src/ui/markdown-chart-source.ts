const MAX_CHART_BYTES = 32_768;

/** Convert the bounded chart fence to the same validated document used by interactive charts. */
export function markdownChartDocument(source: string): string | null {
  if (typeof source !== 'string' || new TextEncoder().encode(source).byteLength > MAX_CHART_BYTES) return null;
  let value: unknown;
  try { value = JSON.parse(source); } catch { return null; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const chart = value as Record<string, unknown>;
  if (Object.keys(chart).some(key => !['type', 'title', 'labels', 'series'].includes(key)) ||
      (chart.type !== 'bar' && chart.type !== 'line')) return null;
  const text = (item: unknown): item is string => typeof item === 'string' && !!item.trim() && item.length <= 80 &&
    !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ufffe\uffff\uD800-\uDFFF]/u.test(item);
  if (!text(chart.title) || !Array.isArray(chart.labels) || chart.labels.length < 1 || chart.labels.length > 24 ||
      !chart.labels.every(text) || !Array.isArray(chart.series) || chart.series.length < 1 || chart.series.length > 4) return null;
  if (chart.series.some(series => !series || typeof series !== 'object' || Array.isArray(series) ||
      Object.keys(series).some(key => !['name', 'values'].includes(key)) || !text(series.name) ||
      !Array.isArray(series.values) || series.values.length !== (chart.labels as unknown[]).length ||
      series.values.some((v: unknown) => typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 1e9))) return null;
  if (new Set(chart.labels).size !== chart.labels.length || new Set(chart.series.map(series => series.name)).size !== chart.series.length) return null;
  const document = JSON.stringify({ schemaVersion: 1, components: [{ type: 'chart', id: 'chart',
    chartType: chart.type, title: chart.title, labels: chart.labels, series: chart.series }] });
  return new TextEncoder().encode(document).byteLength <= MAX_CHART_BYTES ? document : null;
}
