import assert from 'node:assert/strict';
import test from 'node:test';
import { discardConfirmedDeveloperFileDraft, MAX_DEVELOPER_FILE_DRAFTS, removeDeveloperFileDraft, updateDeveloperFileDraft, type DeveloperFileDraft } from '../src/ui/developer-file-drafts';

function draft(index: number): DeveloperFileDraft {
  return { key: `project/task/${index}`, path: `file${index}.ts`, text: 'edited', originalText: 'saved', originalSha256: 'a'.repeat(64) };
}

test('independent drafts retain original content and hash until explicitly discarded or reverted', () => {
  const first = draft(1), second = draft(2);
  const both = updateDeveloperFileDraft(updateDeveloperFileDraft({}, first), second);
  assert.deepEqual(both[first.key], first); assert.deepEqual(both[second.key], second);
  const reverted = updateDeveloperFileDraft(both, { ...first, text: first.originalText });
  assert.equal(reverted[first.key], undefined); assert.deepEqual(reverted[second.key], second);
  assert.deepEqual(removeDeveloperFileDraft(reverted, second.key), {});
  assert.equal(Object.keys(both).length, 2);
});

test('draft limit never evicts existing work and still permits editing existing drafts', () => {
  let drafts = {};
  for (let index = 0; index < MAX_DEVELOPER_FILE_DRAFTS; index++) drafts = updateDeveloperFileDraft(drafts, draft(index));
  assert.equal(updateDeveloperFileDraft(drafts, draft(MAX_DEVELOPER_FILE_DRAFTS)), drafts);
  const updated = updateDeveloperFileDraft(drafts, { ...draft(0), text: 'new edit' });
  assert.equal(updated[draft(0).key]?.text, 'new edit');
  assert.equal(Object.keys(updated).length, MAX_DEVELOPER_FILE_DRAFTS);
});

test('confirmation only discards the exact version reviewed', () => {
  const first = draft(1), second = draft(2);
  const drafts = updateDeveloperFileDraft(updateDeveloperFileDraft({}, first), second);
  const updated = updateDeveloperFileDraft(drafts, { ...first, text: 'newer edit' });
  assert.equal(discardConfirmedDeveloperFileDraft(updated, first.key, first.text), updated);
  assert.deepEqual(discardConfirmedDeveloperFileDraft(drafts, first.key, first.text), { [second.key]: second });
  assert.equal(discardConfirmedDeveloperFileDraft(drafts, 'other', first.text), drafts);
});
