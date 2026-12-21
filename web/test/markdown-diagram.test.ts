import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import { PassThrough } from 'node:stream';
import { MarkdownRenderer } from '../src/ui/markdown';
import { markdownDiagramDocument } from '../src/ui/markdown-diagram-source';
import { parseGenerativeUIDocument } from '../src/ui/generative-ui';

const diagram = { title: 'Review flow', nodes: [{ id: 'start', label: 'Start' }, { id: 'review', label: 'Review' }],
  edges: [{ from: 'start', to: 'review', label: 'Submit' }, { from: 'review', to: 'start' }] };
const fence = (source: string) => '~~~echa-diagram+json\n' + source + '\n~~~';
function render(content: string, allowGenerativeUI = true): Promise<string> {
  return new Promise((resolve, reject) => {
    const output = new PassThrough(); let html = '';
    output.on('data', chunk => { html += String(chunk); }); output.on('end', () => resolve(html)); output.on('error', reject);
    const stream = renderToPipeableStream(createElement(MarkdownRenderer, { content, allowGenerativeUI }), {
      onAllReady() { stream.pipe(output); }, onError: reject
    });
  });
}

test('authored diagrams render an inert directed graph and complete accessible connections', async () => {
  const source = JSON.stringify(diagram), document = markdownDiagramDocument(source);
  assert.ok(document); assert.equal(parseGenerativeUIDocument(document).ok, true);
  const html = await render(fence(source));
  assert.match(html, /role="img" aria-label="Directed diagram: Review flow"/u);
  assert.match(html, /Diagram connections and full labels/u); assert.match(html.replace(/<!-- -->/gu, ''), /Start to Review/u);
  assert.match(html, /marker-end|markerEnd/u);
  assert.match(await render(fence(source), false), /Copy echa-diagram\+json code/u);
});

test('diagram fences reject invalid connections, unsafe text and incomplete blocks', async () => {
  for (const value of [null, { ...diagram, extra: true }, { ...diagram, title: '\u202eunsafe' },
    { ...diagram, nodes: [...diagram.nodes, diagram.nodes[0]] },
    { ...diagram, edges: [{ from: 'start', to: 'start' }] },
    { ...diagram, edges: [{ from: 'start', to: 'missing' }] },
    { ...diagram, edges: [diagram.edges[0], diagram.edges[0]] }]) {
    const source = JSON.stringify(value); assert.equal(markdownDiagramDocument(source), null);
    assert.match(await render(fence(source)), /Copy echa-diagram\+json code/u);
  }
  assert.equal(markdownDiagramDocument('x'.repeat(32769)), null);
  assert.doesNotMatch(await render('~~~echa-diagram+json\n' + JSON.stringify(diagram)), /role="img"/u);
});

test('authored diagram limits match the 20-node 40-edge interactive contract', async () => {
  const nodes = Array.from({ length: 20 }, (_, i) => ({ id: 'n' + i, label: 'Node ' + i }));
  const edges = Array.from({ length: 40 }, (_, i) => ({ from: 'n' + Math.floor(i / 4), to: 'n' + (10 + i % 4) }));
  const document = markdownDiagramDocument(JSON.stringify({ title: 'Large', nodes, edges }));
  assert.ok(document); assert.equal(parseGenerativeUIDocument(document).ok, true);
  assert.match(await render(fence(JSON.stringify({ title: 'Large', nodes, edges }))), /Node 19/u);
  assert.equal(markdownDiagramDocument(JSON.stringify({ title: 'Large', nodes: [...nodes, { id: 'extra', label: 'Extra' }], edges })), null);
});
