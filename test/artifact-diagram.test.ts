import assert from 'node:assert/strict';
import test from 'node:test';
import { renderArtifactDiagram } from '../src/artifact-diagram.js';

const diagram = { title: 'Release flow', nodes: [{ id: 'start', label: 'Start' }, { id: 'done', label: 'Done' }],
  edges: [{ from: 'start', to: 'done', label: 'Approve' }] };

test('renders a deterministic accessible directed graph with bounded dimensions', () => {
  const output = renderArtifactDiagram(diagram);
  assert.deepEqual(output, renderArtifactDiagram(diagram));
  assert.equal(output.width, 960); assert.equal(output.height, 720);
  assert.match(output.svg, /role="img" aria-labelledby="diagram-title diagram-desc"/u);
  assert.match(output.svg, /Start to Done \(Approve\)/u);
  assert.match(output.svg, /marker-end="url\(#arrow\)"/u);
  assert.doesNotMatch(output.svg, /NaN|Infinity|undefined/u);
  assert.doesNotMatch(renderArtifactDiagram({ ...diagram, nodes: [diagram.nodes[0]], edges: [] }).svg, /NaN|Infinity/u);
});

test('escapes all user text and emits no external links or executable markup', () => {
  const attack = '<script>alert("x")</script>&';
  const output = renderArtifactDiagram({ title: attack, nodes: [{ id: 'a', label: attack }, { id: 'b', label: attack }],
    edges: [{ from: 'a', to: 'b', label: attack }] }).svg;
  assert.doesNotMatch(output, /<script|href=|onload=|https?:\/\/(?!www\.w3\.org\/2000\/svg)/iu);
  assert.match(output, /&lt;script&gt;/u); assert.match(output, /&quot;x&quot;/u);
});

test('rejects malformed graph structure, duplicate IDs and missing or duplicate edges', () => {
  for (const value of [null, {}, { ...diagram, extra: 1 }, { ...diagram, title: '' },
    { ...diagram, title: 'x'.repeat(81) }, { ...diagram, title: '\u202ex' }, { ...diagram, title: '\ud800' },
    { ...diagram, nodes: [] }, { ...diagram, nodes: Array(2) },
    { ...diagram, nodes: [{ id: 'bad id', label: 'x' }] },
    { ...diagram, nodes: [diagram.nodes[0], diagram.nodes[0]] },
    { ...diagram, edges: [{ from: 'start', to: 'missing' }] },
    { ...diagram, edges: [{ from: 'start', to: 'start' }] },
    { ...diagram, edges: [diagram.edges[0], diagram.edges[0]] },
    { ...diagram, edges: Array(41).fill(diagram.edges[0]) },
    { ...diagram, edges: [{ from: 'start', to: 'done', label: '' }] }]) {
    assert.throws(() => renderArtifactDiagram(value), /ARTIFACT_DIAGRAM_INVALID/u);
  }
});

test('dense graphs bound layout and separate reciprocal arrows', () => {
  const nodes = Array.from({ length: 20 }, (_, i) => ({ id: 'n' + i, label: '界'.repeat(70) + i }));
  const edges = Array.from({ length: 40 }, (_, i) => ({ from: 'n' + Math.floor(i / 2),
    to: 'n' + ((Math.floor(i / 2) + (i % 2 ? 1 : 19)) % 20), label: '界'.repeat(80) }));
  edges[0] = { from: 'n0', to: 'n1', label: 'Forward' };
  edges[1] = { from: 'n1', to: 'n0', label: 'Reverse' };
  // Replace any duplicate pair introduced by the explicit reciprocal fixture.
  const unique = [...new Map(edges.map(edge => [edge.from + ':' + edge.to, edge])).values()];
  const { svg } = renderArtifactDiagram({ title: '界'.repeat(80), nodes, edges: unique });
  assert.doesNotMatch(svg, /NaN|Infinity|undefined/u);
  assert.match(svg, /lengthAdjust="spacingAndGlyphs"/u);
  const curves = [...svg.matchAll(/<path d="(M [^"]+ Q [^"]+)"/gu)].map(match => match[1]);
  assert.ok(curves.length >= 2);
  assert.notEqual(curves[0], curves[1]);
  assert.ok(svg.length < 100_000);
});
