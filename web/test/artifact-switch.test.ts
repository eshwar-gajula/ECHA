import assert from 'node:assert/strict';
import { test } from 'node:test';
import { artifactSwitchAction } from '../src/ui/artifact-switch';

test('switching protects dirty and conflicted drafts and allows clean selection', () => {
  assert.equal(artifactSwitchAction('a', 'b', false, true, false), 'confirm');
  assert.equal(artifactSwitchAction('a', 'b', false, false, true), 'confirm');
  assert.equal(artifactSwitchAction('a', 'b', false, false, false), 'switch');
  assert.equal(artifactSwitchAction(null, 'b', false, false, false), 'switch');
});

test('selection cannot interrupt an active operation or reselect the same document', () => {
  assert.equal(artifactSwitchAction('a', 'b', true, true, false), 'ignore');
  assert.equal(artifactSwitchAction('a', 'a', false, true, false), 'ignore');
});
