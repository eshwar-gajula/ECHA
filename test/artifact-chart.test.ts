import assert from 'node:assert/strict';
import test from 'node:test';
import { renderArtifactChart } from '../src/artifact-chart.js';

const chart = { type: 'bar', title: 'Revenue', labels: ['Jan', 'Feb'], series: [{ name: 'Sales', values: [5, -3] }] };

test('renders deterministic accessible self-contained charts with positive and negative values', () => {
  for (const type of ['bar', 'line']) {
    const output = renderArtifactChart({ ...chart, type });
    assert.deepEqual(output, renderArtifactChart({ ...chart, type }));
    assert.equal(output.width, 960); assert.equal(output.height, 540);
    assert.match(output.svg, /role="img" aria-labelledby="chart-title chart-desc"/u);
    assert.match(output.svg, /Sales: Jan = 5, Feb = -3/u);
    assert.match(output.svg, type === 'bar' ? /<rect x=/u : /<polyline points=/u);
    assert.doesNotMatch(output.svg, /(?:NaN|Infinity|undefined)/u);
  }
  assert.doesNotMatch(renderArtifactChart({ ...chart, series: [{ name: 'Zero', values: [0, 0] }] }).svg, /NaN|Infinity/u);
});

test('chart text is XML escaped and cannot introduce markup or external resources', () => {
  const attack = '<script>alert("x")</script>&';
  const { svg } = renderArtifactChart({ type: 'line', title: attack, labels: [attack], series: [{ name: attack, values: [1] }] });
  assert.doesNotMatch(svg, /<script|href=|onload=/iu);
  assert.match(svg, /&lt;script&gt;/u);
  assert.match(svg, /&quot;x&quot;/u);
});

test('rejects invalid chart structure, unsafe text, sparse data and out-of-range values', () => {
  for (const invalid of [null, {}, { ...chart, type: 'pie' }, { ...chart, extra: true },
    { ...chart, title: '' }, { ...chart, title: '\u0000x' }, { ...chart, labels: [] },
    { ...chart, labels: Array(2) }, { ...chart, labels: Array(25).fill('x') },
    { ...chart, series: [] }, { ...chart, series: [{ name: 'x', values: [1] }] },
    { ...chart, series: [{ name: 'x', values: Array(2) }] },
    ...[NaN, Infinity, 1e9 + 1].map(value => ({ ...chart, series: [{ name: 'x', values: [1, value] }] })),
    { ...chart, title: 'x'.repeat(81) }, { ...chart, title: '\ud800' }]) {
    assert.throws(() => renderArtifactChart(invalid), /ARTIFACT_CHART_INVALID/u);
  }
});

test('maximum chart size handles long labels and extreme signed values without nonfinite geometry', () => {
  const labels = Array.from({ length: 24 }, (_, i) => '界'.repeat(70) + i);
  const series = Array.from({ length: 4 }, (_, i) => ({ name: '界'.repeat(70) + i,
    values: labels.map((_, j) => (j + i) % 2 ? -1e9 : 1e9) }));
  for (const type of ['bar', 'line']) {
    const { svg } = renderArtifactChart({ type, title: '界'.repeat(80), labels, series });
    assert.doesNotMatch(svg, /NaN|Infinity|undefined/u);
    assert.match(svg, /lengthAdjust="spacingAndGlyphs"/u);
    assert.match(svg, /-1000000000/u);
    assert.ok(svg.length < 100_000);
  }
});
