import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHomeTaskDraftStore } from '../src/home-task-drafts.js';

test('Home drafts remain isolated by project across workspace navigation', () => {
  const store = createHomeTaskDraftStore().getState();
  store.update('project-a', 'Research the report');
  store.update('project-b', 'Review the patch');
  store.update(null, 'unscoped');
  const state = store as typeof store;
  assert.deepEqual(state.drafts, {});
  const live = createHomeTaskDraftStore();
  live.getState().update('project-a', 'Research the report');
  live.getState().update('project-b', 'Review the patch');
  live.getState().update(null, 'unscoped');
  assert.deepEqual(live.getState().drafts, { 'project-a': 'Research the report', 'project-b': 'Review the patch' });
});

test('pending operations prevent duplicates and preserve edits made after submission', () => {
  const live = createHomeTaskDraftStore();
  live.getState().update('a', 'Original');
  const id = live.getState().begin('a', 'create')!;
  assert.equal(live.getState().begin('a', 'start'), null);
  const other = live.getState().begin('b', 'start')!;
  live.getState().update('a', 'Edited');
  live.getState().clearIfUnchanged('a', 'Original', id);
  live.getState().finish('a', id);
  assert.equal(live.getState().drafts.a, 'Edited');
  assert.equal(live.getState().pending.b?.id, other);
  const next = live.getState().begin('a', 'create')!;
  live.getState().clearIfUnchanged('a', 'Edited', next);
  live.getState().finish('a', next);
  assert.equal(live.getState().drafts.a, undefined);
});

test('late responses after disconnect cannot clear a new session draft or its pending operation', () => {
  const live = createHomeTaskDraftStore();
  live.getState().update('a', 'Same text');
  const old = live.getState().begin('a', 'create')!;
  live.getState().clear();
  live.getState().update('a', 'Same text');
  const current = live.getState().begin('a', 'create')!;
  live.getState().clearIfUnchanged('a', 'Same text', old);
  live.getState().finish('a', old);
  assert.equal(live.getState().drafts.a, 'Same text');
  assert.equal(live.getState().pending.a?.id, current);
  live.getState().clear();
  assert.deepEqual(live.getState().drafts, {});
});
