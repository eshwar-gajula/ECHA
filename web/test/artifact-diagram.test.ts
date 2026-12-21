import assert from 'node:assert/strict';
import test from 'node:test';
import { initialArtifactDiagram, validateArtifactDiagram, type ArtifactDiagramInput } from '../src/ui/artifact-diagram-validation.js';

const valid: ArtifactDiagramInput = { title: ' Workflow ', nodes: [{ id: 'n1', label: ' Start ' }, { id: 'n2', label: 'End' }],
  edges: [{ from: 'n1', to: 'n2', label: ' Next ' }] };

test('diagram validation normalizes names and permits directed reverse edges', () => {
  assert.equal(validateArtifactDiagram(initialArtifactDiagram()).input, null);
  const result = validateArtifactDiagram({ ...valid, edges: [...valid.edges, { from: 'n2', to: 'n1' }] });
  assert.deepEqual(result.input, { title: 'Workflow', nodes: [{ id: 'n1', label: 'Start' }, { id: 'n2', label: 'End' }],
    edges: [{ from: 'n1', to: 'n2', label: 'Next' }, { from: 'n2', to: 'n1' }] });
});

test('diagram validation rejects invalid text, identifiers, limits and connections', () => {
  const invalid: ArtifactDiagramInput[] = [
    { ...valid, title: 'x'.repeat(81) }, { ...valid, title: 'bad\u202etext' },
    { ...valid, nodes: [] }, { ...valid, nodes: Array.from({ length: 21 }, (_, i) => ({ id: `n${i}`, label: 'N' })) },
    { ...valid, nodes: [{ id: '1bad', label: 'N' }] }, { ...valid, nodes: [{ id: 'n1', label: 'A' }, { id: 'n1', label: 'B' }] },
    { ...valid, edges: [{ from: 'n1', to: 'n1' }] }, { ...valid, edges: [{ from: 'n1', to: 'unknown' }] },
    { ...valid, edges: [...valid.edges, ...valid.edges] }, { ...valid, edges: Array(41).fill(valid.edges[0]) },
    { ...valid, edges: [{ from: 'n1', to: 'n2', label: 'bad\u0000label' }] }
  ];
  for (const diagram of invalid) assert.equal(validateArtifactDiagram(diagram).input, null);
});
