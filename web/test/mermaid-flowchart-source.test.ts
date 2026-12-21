import assert from 'node:assert/strict';
import test from 'node:test';
import { safeFlowchartSource } from '../src/ui/mermaid-flowchart-source.js';

test('reconstructs bounded flowcharts with generated identifiers and preserved labels', () => {
  const result = safeFlowchartSource('flowchart TD\n A[Start] --> B{Ready?}\n B -->|Yes| C(Ship)');
  assert.equal(result, 'flowchart TD\nn0["Start"]\nn1{"Ready?"}\nn2("Ship")\nn0 --> n1\nn1 -->|Yes| n2');
  assert.match(safeFlowchartSource('graph LR\n alpha --> beta')!, /n0\["alpha"\]/u);
});

test('rejects directives, links, markup, callbacks and unsupported Mermaid syntax', () => {
  for (const line of ['%%{init: {"securityLevel":"loose"}}%%', 'click A "https://example.com"',
    'A[<img src=x>] --> B', 'A["quoted"] --> B', 'A -->|https://example.com| B',
    'A --> B; click A call evil()', 'style A fill:red', 'A:::class --> B', 'A --> B\n%% comment',
    'A[&lt;script&gt;] --> B', 'A --> B\nsubgraph x', 'A --> B\u0000']) {
    assert.equal(safeFlowchartSource(`flowchart TD\n${line}`), null, line);
  }
  assert.equal(safeFlowchartSource('sequenceDiagram\nA->>B: Hello'), null);
});

test('rejects oversized, conflicting, and excessively connected diagrams', () => {
  assert.equal(safeFlowchartSource('flowchart TD\nA[One] --> A[Two]'), null);
  assert.equal(safeFlowchartSource('flowchart TD\n' + 'A --> B\n'.repeat(101)), null);
  assert.equal(safeFlowchartSource('flowchart TD\n' + Array.from({ length: 42 }, (_, i) => `A${i}`).join('\n')), null);
  assert.equal(safeFlowchartSource('flowchart TD\n' + 'A --> B --> '.repeat(700)), null);
});
