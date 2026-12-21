import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeArtifactDraft } from '../src/ui/artifact-merge';

test('separate edits merge in either order against the same saved base', () => {
  const base = 'Title\nFirst paragraph\nLast paragraph';
  const local = 'New title\nFirst paragraph\nLast paragraph';
  const remote = 'Title\nFirst paragraph\nUpdated ending';
  assert.equal(mergeArtifactDraft(base, local, remote), 'New title\nFirst paragraph\nUpdated ending');
  assert.equal(mergeArtifactDraft(base, remote, local), 'New title\nFirst paragraph\nUpdated ending');
});

test('overlapping changes and competing insertions require manual review', () => {
  assert.equal(mergeArtifactDraft('abc', 'aXc', 'aYc'), null);
  assert.equal(mergeArtifactDraft('abc', 'aXbc', 'aYbc'), null);
  assert.equal(mergeArtifactDraft('abc', 'ac', 'aXbc'), null);
  assert.equal(mergeArtifactDraft('abc', 'aXc', 'aXc'), 'aXc');
  assert.equal(mergeArtifactDraft('😀', '😁', '🀀'), null);
});

test('unchanged sides and disjoint insertions preserve exact text', () => {
  assert.equal(mergeArtifactDraft('abc', 'abc', 'xyz'), 'xyz');
  assert.equal(mergeArtifactDraft('abc', 'xyz', 'abc'), 'xyz');
  assert.equal(mergeArtifactDraft('a\r\nb', 'prefix a\r\nb', 'a\r\nb suffix'), 'prefix a\r\nb suffix');
});
