import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rebaseProjectInstructions } from '../src/ui/project-instructions-editor';

test('keeping a conflicting draft adopts the latest revision without replacing the text', () => {
  const latest = { instructions: 'Another editor’s instructions', revision: 7, updatedAt: null };
  const recovered = rebaseProjectInstructions('My pending instructions', latest);
  assert.equal(recovered.draft, 'My pending instructions');
  assert.equal(recovered.base.revision, 7);
  assert.equal(recovered.changed, true);
  assert.equal(latest.instructions, 'Another editor’s instructions');
});

test('matching latest text does not require another save', () => {
  const latest = { instructions: 'Same text', revision: 8, updatedAt: null };
  assert.equal(rebaseProjectInstructions('Same text', latest).changed, false);
});
