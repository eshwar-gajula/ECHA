import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { ArtifactChartData, ArtifactDiagramData } from '../src/ui/artifact-accessible-data';

test('chart alternative exposes caption, column and row headers and all values', () => {
  const html = renderToStaticMarkup(createElement(ArtifactChartData, { chart: { type: 'line', title: 'Sales <2026>', labels: ['Jan', 'Feb'],
    series: [{ name: 'Revenue', values: [12, -4] }, { name: 'Cost', values: [0, 9] }] } }));
  assert.match(html, /<summary[^>]*>Chart data table<\/summary>/u);
  assert.match(html, /<caption[^>]*>Sales &lt;2026&gt;/u);
  assert.equal((html.match(/scope="col"/gu) ?? []).length, 3);
  assert.equal((html.match(/scope="row"/gu) ?? []).length, 2);
  for (const value of ['Revenue', 'Cost', 'Jan', 'Feb', '>12<', '>-4<', '>0<', '>9<']) assert.ok(html.includes(value));
});

test('diagram alternative distinguishes duplicate labels and preserves direction and edge labels', () => {
  const html = renderToStaticMarkup(createElement(ArtifactDiagramData, { diagram: { title: 'Flow', nodes: [{ id: 'a', label: 'Review' },
    { id: 'b', label: 'Review' }], edges: [{ from: 'a', to: 'b', label: 'Approve <yes>' }] } }));
  assert.match(html, /Review \(a\) to Review \(b\) · Approve &lt;yes&gt;/u);
  assert.match(html, /<h3[^>]*>Nodes<\/h3>/u);
  assert.match(html, /<h3[^>]*>Directed connections<\/h3>/u);
  assert.match(html, /<ol/u);
});

test('diagram alternative explicitly describes an empty edge set', () => {
  const html = renderToStaticMarkup(createElement(ArtifactDiagramData, { diagram: { title: 'Single node', nodes: [{ id: 'a', label: 'Start' }], edges: [] } }));
  assert.match(html, /No directed connections\./u);
});
