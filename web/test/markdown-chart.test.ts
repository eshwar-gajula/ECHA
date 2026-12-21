import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import { PassThrough } from 'node:stream';
import { MarkdownRenderer } from '../src/ui/markdown';
import { markdownChartDocument } from '../src/ui/markdown-chart-source';
import { parseGenerativeUIDocument } from '../src/ui/generative-ui';

const chart = { type: 'line', title: 'Revenue', labels: ['Jan', 'Feb'], series: [{ name: 'Actual', values: [-2, 4] }] };
const fence = (source: string) => '\u0060\u0060\u0060echa-chart+json\n' + source + '\n\u0060\u0060\u0060';
function render(content: string, allowGenerativeUI = true): Promise<string> {
  return new Promise((resolve, reject) => {
    const output = new PassThrough(); let html = '';
    output.on('data', chunk => { html += String(chunk); }); output.on('end', () => resolve(html)); output.on('error', reject);
    const stream = renderToPipeableStream(createElement(MarkdownRenderer, { content, allowGenerativeUI }), {
      onAllReady() { stream.pipe(output); }, onError: reject
    });
  });
}

test('valid chart fences render an accessible chart and data table', async () => {
  const source = JSON.stringify(chart);
  const doc = markdownChartDocument(source);
  assert.ok(doc); assert.equal(parseGenerativeUIDocument(doc).ok, true);
  const html = await render(fence(source));
  assert.match(html, /role="img" aria-label="Line chart: Revenue"/u);
  assert.match(html, /<table class="sr-only"/u);
  assert.match(html, /scope="row">Actual/u); assert.match(html, /<td>-2<\/td>/u);
  assert.match(await render(fence(source), false), /Copy echa-chart\+json code/u);
});

test('accepts the full artifact category limit and rejects a larger fence', async () => {
  const labels = Array.from({ length: 24 }, (_, index) => `Day ${index + 1}`);
  const source = JSON.stringify({ ...chart, labels, series: [{ name: 'Actual', values: labels.map((_, index) => index - 12) }] });
  assert.ok(markdownChartDocument(source));
  assert.match(await render(fence(source)), /<th scope="col">Day 24<\/th>/u);
  const excess = JSON.stringify({ ...chart, labels: [...labels, 'Day 25'], series: [{ name: 'Actual', values: Array(25).fill(1) }] });
  assert.equal(markdownChartDocument(excess), null);
  assert.match(await render(fence(excess)), /Copy echa-chart\+json code/u);
});

test('invalid, unclosed, oversized and unsafe chart fences remain code', async () => {
  const invalid = [
    'not json', JSON.stringify({ ...chart, extra: true }), JSON.stringify({ ...chart, type: 'script' }),
    JSON.stringify({ ...chart, labels: ['A', 'A'] }), JSON.stringify({ ...chart, title: '\u202eabc' }),
    JSON.stringify({ ...chart, series: [{ name: 'A', values: [1] }] }),
    JSON.stringify({ ...chart, series: [{ name: 'A', values: [1, 1e10] }] }), 'x'.repeat(32769)
  ];
  for (const source of invalid) {
    assert.equal(markdownChartDocument(source), null);
    const html = await render(fence(source)); assert.doesNotMatch(html, /role="img"/u);
    assert.match(html, /Copy echa-chart\+json code/u);
  }
  assert.doesNotMatch(await render('\u0060\u0060\u0060echa-chart+json\n' + JSON.stringify(chart)), /role="img"/u);
});
