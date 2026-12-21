import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  generativeUiDocumentSchema,
  GenerativeUIRenderer,
  generativeUIDocumentRequiresAction,
  MAX_HTML_APP_CHARACTERS,
  MAX_HTML_APP_HEIGHT,
  parseGenerativeUIDocument
} from '../src/ui/generative-ui.js';
import { Value } from 'typebox/value';

test('renders 24 categories and four signed bar series with a shared zero baseline', () => {
  const labels = Array.from({ length: 24 }, (_, index) => `Category ${index + 1}`);
  const series = Array.from({ length: 4 }, (_, index) => ({ name: `Series ${index + 1}`, values: labels.map((_, i) => i % 2 ? 6 : -4) }));
  const source = JSON.stringify({ schemaVersion: 1, components: [{ type: 'chart', id: 'chart', title: 'Balance', chartType: 'bar', labels, series }] });
  assert.equal(parseGenerativeUIDocument(source).ok, true);
  const html = renderToStaticMarkup(createElement(GenerativeUIRenderer, { source, idPrefix: 'test' }));
  assert.match(html, /role="region" aria-label="Scrollable chart: Balance" tabindex="0"/u);
  assert.match(html, /data-chart-zero="true"[^>]*y1="129"[^>]*y2="129"/u);
  const bars = [...html.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" fill="(#[\da-f]+)"/gu)];
  assert.equal(bars.length, 96);
  assert.equal(new Set(bars.map(bar => bar[5])).size, 4);
  for (let index = 0; index < bars.length; index++) {
    const [, x, y, width, height] = bars[index].map(Number);
    assert.ok(x >= 65 && x + width <= 977 && y >= 15 && y + height <= 205);
    assert.equal(y, index % 2 ? 15 : 129);
    assert.equal(height, index % 2 ? 114 : 76);
  }
  assert.match(html, /Category 24/u);
  assert.match(html, /<th scope="col">Category 24<\/th>/u);
  assert.match(html, /<th scope="row">Series 4<\/th>/u);
  assert.match(html, /transform="translate\(/u);
});

test('renders signed lines and zero-only charts within the plot and rejects excess categories', () => {
  const renderChart = (values: number[]) => {
    const labels = values.map((_, index) => `C${index}`);
    const source = JSON.stringify({ schemaVersion: 1, components: [{ type: 'chart', id: 'chart', title: 'Line', chartType: 'line', labels, series: [{ name: 'Actual', values }] }] });
    return { source, html: renderToStaticMarkup(createElement(GenerativeUIRenderer, { source, idPrefix: 'test' })) };
  };
  const signed = renderChart([-4, 0, 6]).html;
  assert.match(signed, /data-chart-zero="true"[^>]*y1="129"/u);
  assert.match(signed, /<circle[^>]*cy="205"/u);
  assert.match(signed, /<circle[^>]*cy="15"/u);
  const zero = renderChart([0, 0]).html;
  assert.match(zero, /data-chart-zero="true"[^>]*y1="205"/u);
  assert.doesNotMatch(zero, /NaN|Infinity/u);
  assert.equal(parseGenerativeUIDocument(renderChart(Array(25).fill(1)).source).ok, false);
});

const validDocument = {
  schemaVersion: 1,
  components: [
    { type: 'text', id: 'intro', text: 'A safe response.' },
    { type: 'card', id: 'card', title: 'Summary', body: 'Plain text only.' },
    { type: 'table', id: 'table', columns: ['Name', 'Value'], rows: [['Tasks', 3]] },
    { type: 'chart', id: 'chart', title: 'Work', chartType: 'line', labels: ['Mon', 'Tue'], series: [{ name: 'Tasks', values: [1, 2] }] },
    { type: 'diagram', id: 'diagram', title: 'Flow', nodes: [{ id: 'start', label: 'Start' }, { id: 'end', label: 'End' }], edges: [{ from: 'start', to: 'end' }] },
    { type: 'progress', id: 'progress', label: 'Progress', current: 1, total: 2 },
    { type: 'form', id: 'form', title: 'Review request', fields: [
      { type: 'input', id: 'goal', label: 'Goal', required: true, maxLength: 120 },
      { type: 'number', id: 'weeks', label: 'Weeks', min: 1, max: 12 },
      { type: 'select', id: 'priority', label: 'Priority', options: [{ value: 'normal', label: 'Normal' }, { value: 'urgent', label: 'Urgent' }] },
      { type: 'checkbox', id: 'review', label: 'Include review' },
      { type: 'slider', id: 'effort', label: 'Effort', min: 1, max: 5, step: 1, defaultValue: 3 }
    ], submitActionId: 'echa.chat.prefill' },
    { type: 'button', id: 'button', label: 'Review in chat', payload: 'Check this.' , actionId: 'echa.chat.prefill' },
    { type: 'preview', id: 'preview', title: 'Preview', format: 'text', content: '<script>stay text</script>' },
    { type: 'gallery', id: 'gallery', title: 'Choices', items: [{ title: 'One' }, { title: 'Two' }] },
    { type: 'calculator', id: 'calculator', title: 'Add', left: 2, right: 3, operation: 'add', actionId: 'echa.calculator.evaluate' },
    { type: 'comparison', id: 'comparison', title: 'Compare', columns: ['Basic', 'Plus'], rows: [{ label: 'Term', values: ['1 month', '1 year'] }] },
    { type: 'html-app', id: 'html-app', title: 'Mini app', html: '<button>Try</button>', height: 360 }
  ]
};

test('strict TypeBox contract accepts supported response primitives and typed fields/actions', () => {
  assert.equal(Value.Check(generativeUiDocumentSchema, validDocument), true);
  const parsed = parseGenerativeUIDocument(JSON.stringify(validDocument));
  assert.equal(parsed.ok, true);
  if (parsed.ok) assert.equal(parsed.document.components.length, 13);
});

test('rejects invalid JSON, unknown versions, components, actions, properties and executable HTML surfaces', () => {
  const invalidSources = [
    '{broken json',
    JSON.stringify({ ...validDocument, schemaVersion: 2 }),
    JSON.stringify({ schemaVersion: 1, components: [{ type: 'unknown', id: 'x' }] }),
    JSON.stringify({ schemaVersion: 1, components: [{ type: 'button', id: 'x', label: 'Run', payload: 'x', actionId: 'echa.shell.execute' }] }),
    JSON.stringify({ schemaVersion: 1, components: [{ type: 'text', id: 'x', text: 'safe', onClick: 'alert(1)' }] }),
    JSON.stringify({ schemaVersion: 1, components: [{ type: 'preview', id: 'x', title: 'HTML', format: 'html', content: '<script>alert(1)</script>' }] }),
    JSON.stringify({ schemaVersion: 1, components: [{ type: 'preview', id: 'x', title: 'Broken JSON', format: 'json', content: '{broken' }] }),
    JSON.stringify({ schemaVersion: 1, html: '<script>alert(1)</script>', components: [{ type: 'text', id: 'x', text: 'safe' }] }),
    JSON.stringify({ schemaVersion: 1, components: [{ type: 'html-app', id: 'x', title: 'App', html: '<b>ok</b>', onLoad: 'fetch("https://example.test")' }] })
  ];
  for (const source of invalidSources) assert.equal(parseGenerativeUIDocument(source).ok, false, source);
});

test('rejects duplicate IDs, inconsistent rows, unresolved diagram edges, mismatched charts and out-of-range values', () => {
  const malformed = [
    { schemaVersion: 1, components: [{ type: 'text', id: 'same', text: 'one' }, { type: 'text', id: 'same', text: 'two' }] },
    { schemaVersion: 1, components: [{ type: 'table', id: 't', columns: ['A', 'B'], rows: [['only one']] }] },
    { schemaVersion: 1, components: [{ type: 'diagram', id: 'd', title: 'Graph', nodes: [{ id: 'a', label: 'A' }], edges: [{ from: 'a', to: 'missing' }] }] },
    { schemaVersion: 1, components: [{ type: 'chart', id: 'c', title: 'Graph', chartType: 'bar', labels: ['A', 'B'], series: [{ name: 'S', values: [1] }] }] },
    { schemaVersion: 1, components: [{ type: 'progress', id: 'p', label: 'Progress', current: 3, total: 2 }] }
  ];
  for (const source of malformed) assert.equal(parseGenerativeUIDocument(JSON.stringify(source)).ok, false);
});

test('bounds encoded payload size and component count before rendering', () => {
  assert.equal(parseGenerativeUIDocument(' '.repeat(32_769)).ok, false);
  assert.equal(parseGenerativeUIDocument(JSON.stringify({ schemaVersion: 1, components: Array.from({ length: 25 }, (_, index) => ({ type: 'text', id: `x${index}`, text: 'x' })) })).ok, false);
});

test('bounds html app source, dimensions and object properties', () => {
  const app = (html: string, height = 360, extras: Record<string, unknown> = {}) => JSON.stringify({
    schemaVersion: 1, components: [{ type: 'html-app', id: 'app', title: 'App', html, height, ...extras }]
  });
  assert.equal(parseGenerativeUIDocument(app('x'.repeat(MAX_HTML_APP_CHARACTERS), MAX_HTML_APP_HEIGHT)).ok, true);
  assert.equal(parseGenerativeUIDocument(app('x'.repeat(MAX_HTML_APP_CHARACTERS + 1))).ok, false);
  assert.equal(parseGenerativeUIDocument(app('')).ok, false);
  assert.equal(parseGenerativeUIDocument(app('x', 179)).ok, false);
  assert.equal(parseGenerativeUIDocument(app('x', MAX_HTML_APP_HEIGHT + 1)).ok, false);
  assert.equal(parseGenerativeUIDocument(app('x', 360, { privileged: true })).ok, false);
});

test('requires an event handler before showing generated forms or buttons', () => {
  const formOnly = JSON.stringify({ schemaVersion: 1, components: [validDocument.components[6]] });
  const html = renderToStaticMarkup(createElement(GenerativeUIRenderer, { source: formOnly, idPrefix: 'message-1' }));
  assert.match(html, /shown as text/);
  assert.match(html, /Review request/);
  assert.doesNotMatch(html, /<form\b/);
});

test('keeps generated app code dormant until an explicit launch and discloses its sandbox boundary', () => {
  const source = JSON.stringify({ schemaVersion: 1, components: [{
    type: 'html-app', id: 'app', title: 'Mini app', html: '<button id="share">Share</button><script>document.title="App"</script>', height: 420
  }] });
  const beforeLaunch = renderToStaticMarkup(createElement(GenerativeUIRenderer, { source, idPrefix: 'message-app' }));
  assert.match(beforeLaunch, /Mini app/);
  assert.match(beforeLaunch, /App execution unavailable/);
  assert.match(beforeLaunch, /disabled=""/);
  assert.match(beforeLaunch, /does not share this conversation or its files/);
  assert.match(beforeLaunch, /can navigate away from ECHA/);
  assert.match(beforeLaunch, /do not enter secrets or personal data/i);
  assert.doesNotMatch(beforeLaunch, /<iframe\b|<script\b|document\.title/);
  const parsed = parseGenerativeUIDocument(source);
  assert.equal(parsed.ok, true);
  if (parsed.ok) assert.equal(generativeUIDocumentRequiresAction(parsed.document), false,
    'Local app launch does not grant a host action or require access to a live composer.');

  const ready = renderToStaticMarkup(createElement(GenerativeUIRenderer, {
    source, idPrefix: 'message-app', onHtmlAppLaunch: async () => '/sandbox-apps/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
  }));
  assert.match(ready, /<button[^>]*class="generative-ui-html-app-launch"[^>]*>Run isolated app<\/button>/);
  assert.doesNotMatch(ready, /<iframe\b/);
});

test('renders typed accessible controls as React text and never injects model markup', () => {
  const formOnly = JSON.stringify({ schemaVersion: 1, components: [validDocument.components[6], validDocument.components[7], validDocument.components[8]] });
  const html = renderToStaticMarkup(createElement(GenerativeUIRenderer, {
    source: formOnly, idPrefix: 'message-safe', onAction: () => {}
  }));
  assert.match(html, /<form[^>]*aria-label="Review request"/);
  assert.match(html, /<label[^>]*>Goal \(required\)<\/label>/);
  assert.match(html, /type="checkbox"/);
  assert.match(html, /type="range"/);
  assert.match(html, /type="number"/);
  assert.match(html, /<select/);
  assert.match(html, /&lt;script&gt;stay text&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script\b|onerror=|javascript:/i);
});
