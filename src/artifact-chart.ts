export type ArtifactChart = {
  type: 'bar' | 'line';
  title: string;
  labels: string[];
  series: Array<{ name: string; values: number[] }>;
};

const WIDTH = 960, HEIGHT = 540;
const COLORS = ['#2463a6', '#b24d24', '#39774e', '#7955a1'] as const;
const invalid = (): never => { throw new Error('ARTIFACT_CHART_INVALID'); };
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || [...value].length > 80 ||
      /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufffe\uffff]/u.test(value) ||
      /[\uD800-\uDFFF]/u.test(value)) return invalid();
  return value;
}
function escapeXml(value: string): string {
  return value.replace(/[&<>"']/gu, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[ch]!);
}
// Constrain wide glyphs as well as long Latin labels to the available SVG space.
function fitted(value: string, size: number, maxWidth: number): string {
  const estimate = [...value].reduce((sum, ch) => sum + (ch.codePointAt(0)! > 0x2fff ? size : size * .62), 0);
  return estimate > maxWidth ? ` textLength="${maxWidth}" lengthAdjust="spacingAndGlyphs"` : '';
}
export function validateArtifactChartData(input: unknown): ArtifactChart {
  if (!record(input) || Object.keys(input).some(key => !['type', 'title', 'labels', 'series'].includes(key)) ||
      (input.type !== 'bar' && input.type !== 'line') || !Array.isArray(input.labels) ||
      input.labels.length < 1 || input.labels.length > 24 || !Array.isArray(input.series) ||
      input.series.length < 1 || input.series.length > 4) return invalid();
  const labels = Array.from(input.labels, text);
  const series = Array.from(input.series, item => {
    if (!record(item) || Object.keys(item).some(key => !['name', 'values'].includes(key)) ||
        !Array.isArray(item.values) || item.values.length !== labels.length ||
        Array.from(item.values).some(value => typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1e9)) return invalid();
    return { name: text(item.name), values: [...item.values] as number[] };
  });
  return { type: input.type, title: text(input.title), labels, series };
}

/** Render explicit chart data into a self-contained SVG. No user-supplied markup is accepted. */
export function renderArtifactChart(input: unknown): { svg: string; width: number; height: number } {
  const chart = validateArtifactChartData(input);
  const left = 105, right = 925, top = 77, bottom = 380, plotWidth = right - left;
  const values = chart.series.flatMap(series => series.values);
  let minimum = Math.min(0, ...values), maximum = Math.max(0, ...values);
  if (minimum === maximum) { minimum = -1; maximum = 1; }
  const y = (value: number) => bottom - (value - minimum) / (maximum - minimum) * (bottom - top);
  const categoryWidth = plotWidth / chart.labels.length;
  const x = (index: number) => left + categoryWidth * (index + .5);
  const n = (value: number) => String(Math.round(value * 100) / 100);
  const label = (value: string, limit: number) => escapeXml([...value].length > limit ? [...value].slice(0, limit - 1).join('') + '…' : value);
  const description = `${chart.type === 'bar' ? 'Bar' : 'Line'} chart. ` +
    chart.series.map(series => `${series.name}: ${series.values.map((value, index) => `${chart.labels[index]} = ${value}`).join(', ')}.`).join(' ');
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-labelledby="chart-title chart-desc">`,
    `<title id="chart-title">${escapeXml(chart.title)}</title>`,
    `<desc id="chart-desc">${escapeXml(description)}</desc>`,
    '<rect width="960" height="540" fill="#ffffff"/>',
    '<g font-family="Arial, sans-serif" fill="#17212b">',
    `<text x="480" y="38" text-anchor="middle" font-size="22" font-weight="bold"${fitted(chart.title, 22, 820)}>${label(chart.title, 70)}</text>`
  ];
  for (let tick = 0; tick <= 5; tick++) {
    const value = minimum + (maximum - minimum) * tick / 5, at = y(value);
    const formatted = Number(value.toPrecision(5)).toString();
    parts.push(`<line x1="${left}" y1="${n(at)}" x2="${right}" y2="${n(at)}" stroke="#dce2e8"/>`,
      `<text x="${left - 10}" y="${n(at + 4)}" text-anchor="end" font-size="12">${escapeXml(formatted)}</text>`);
  }
  parts.push(`<line x1="${left}" y1="${n(y(0))}" x2="${right}" y2="${n(y(0))}" stroke="#667584"/>`);
  chart.series.forEach((series, seriesIndex) => {
    const color = COLORS[seriesIndex]!;
    if (chart.type === 'line') {
      const points = series.values.map((value, index) => `${n(x(index))},${n(y(value))}`).join(' ');
      parts.push(`<polyline points="${points}" fill="none" stroke="${color}" stroke-width="3" stroke-linejoin="round"/>`);
    }
    series.values.forEach((value, index) => {
      const title = `<title>${escapeXml(`${series.name}, ${chart.labels[index]}: ${value}`)}</title>`;
      if (chart.type === 'bar') {
        const barWidth = categoryWidth * .8 / chart.series.length;
        const bx = x(index) - categoryWidth * .4 + seriesIndex * barWidth;
        parts.push(`<rect x="${n(bx)}" y="${n(Math.min(y(value), y(0)))}" width="${n(barWidth * .92)}" height="${n(Math.abs(y(value) - y(0)))}" fill="${color}">${title}</rect>`);
      } else {
        parts.push(`<circle cx="${n(x(index))}" cy="${n(y(value))}" r="4" fill="${color}">${title}</circle>`);
      }
    });
  });
  chart.labels.forEach((name, index) => {
    const at = n(x(index));
    parts.push(`<text transform="translate(${at} 395) rotate(-40)" text-anchor="end" font-size="12"${fitted(name, 12, 116)}><title>${escapeXml(name)}</title>${label(name, 18)}</text>`);
  });
  chart.series.forEach((series, index) => {
    const at = 105 + index * 205;
    parts.push(`<rect x="${at}" y="503" width="14" height="14" rx="2" fill="${COLORS[index]}"/>`,
      `<text x="${at + 21}" y="515" font-size="13"${fitted(series.name, 13, 172)}><title>${escapeXml(series.name)}</title>${label(series.name, 24)}</text>`);
  });
  parts.push('</g></svg>');
  return { svg: parts.join(''), width: WIDTH, height: HEIGHT };
}
