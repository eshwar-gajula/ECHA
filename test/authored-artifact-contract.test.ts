import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { generateGatewayOpenApi } from '../src/task-contracts.js';

test('authored artifact OpenAPI describes validated data shapes and idempotent responses', () => {
  const path = generateGatewayOpenApi().paths['/v1/projects/{projectId}/artifacts/authored'];
  const operation = path.post;
  const input = operation.requestBody.content['application/json'].schema;
  const chart = { type: 'bar', title: 'Sales', labels: ['Jan'], series: [{ name: 'Revenue', values: [5] }] };
  const diagram = { title: 'Flow', nodes: [{ id: 'a', label: 'Start' }], edges: [] };
  assert.equal(Value.Check(input, { kind: 'chart', data: chart }), true);
  assert.equal(Value.Check(input, { kind: 'diagram', data: diagram }), true);
  assert.equal(Value.Check(input, { kind: 'document', data: { title: 'Notes', content: 'Draft' } }), true);
  assert.equal(Value.Check(input, { kind: 'document', data: { title: 'Notes' } }), false);
  assert.equal(Value.Check(input, { kind: 'chart', data: diagram }), false);
  assert.equal(Value.Check(input, { kind: 'diagram', data: diagram, extra: true }), false);
  assert.equal(operation.parameters[0]?.name, 'Idempotency-Key');
  assert.ok(operation.responses[200].content['application/json'].schema);
  assert.ok(operation.responses[201].content['application/json'].schema);
});
