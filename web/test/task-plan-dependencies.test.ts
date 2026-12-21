import assert from 'node:assert/strict';
import test from 'node:test';
import type { TaskPlanStep } from '../src/api';
import { canAddPlanDependency, invalidatePlanReuse } from '../src/ui/task-plan-dependencies';

const step = (id: string, ...dependsOn: string[]): TaskPlanStep => ({ id, objective: id, acceptance: 'Verify', dependsOn });
const graph = [step('inspect'), step('build', 'inspect'), step('test', 'build'), step('docs')];

test('dependency choices reject self, unknown IDs and direct or transitive cycles', () => {
  assert.equal(canAddPlanDependency(graph, 'inspect', 'inspect'), false);
  assert.equal(canAddPlanDependency(graph, 'inspect', 'build'), false);
  assert.equal(canAddPlanDependency(graph, 'inspect', 'test'), false);
  assert.equal(canAddPlanDependency(graph, 'build', 'test'), false);
  assert.equal(canAddPlanDependency(graph, 'missing', 'inspect'), false);
  assert.equal(canAddPlanDependency(graph, 'inspect', 'missing'), false);
  assert.equal(canAddPlanDependency(graph, 'test', 'docs'), true);
  assert.equal(canAddPlanDependency(graph, 'docs', 'test'), true);
});

test('dependency traversal terminates on malformed cyclic input', () => {
  const cyclic = [step('a', 'b'), step('b', 'a'), step('c')];
  assert.equal(canAddPlanDependency(cyclic, 'c', 'a'), true);
  assert.equal(canAddPlanDependency(cyclic, 'a', 'b'), false);
});

test('editing or deselecting a reused step invalidates transitive reused dependents only', () => {
  const selected = ['inspect', 'build', 'test', 'docs'];
  assert.deepEqual(invalidatePlanReuse(graph, selected, 'inspect'), ['docs']);
  assert.deepEqual(invalidatePlanReuse(graph, selected, 'build'), ['inspect', 'docs']);
  assert.deepEqual(invalidatePlanReuse(graph, selected, 'test'), ['inspect', 'build', 'docs']);
  assert.deepEqual(selected, ['inspect', 'build', 'test', 'docs'], 'input remains unchanged');
  assert.deepEqual(invalidatePlanReuse([...graph].reverse(), selected, 'inspect'), ['docs'], 'independent of step order');
});
