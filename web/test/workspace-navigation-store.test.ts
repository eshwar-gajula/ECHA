import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkspaceNavigationStore, startupWorkspaceView } from '../src/workspace-navigation-store';

test('workspace navigation starts at Home and publishes actual view changes', () => {
  const store = createWorkspaceNavigationStore();
  const changes: string[] = [];
  const unsubscribe = store.subscribe(state => changes.push(state.primaryView));
  assert.equal(store.getState().primaryView, 'home');
  store.getState().setPrimaryView('projects');
  store.getState().setPrimaryView('developer');
  unsubscribe();
  store.getState().setPrimaryView('chat');
  assert.deepEqual(changes, ['projects', 'developer']);
  assert.equal(store.getState().primaryView, 'chat');
});

test('navigation stores are isolated between app instances and contain no project data', () => {
  const first = createWorkspaceNavigationStore('activity');
  const second = createWorkspaceNavigationStore();
  first.getState().setPrimaryView('settings');
  assert.equal(second.getState().primaryView, 'home');
  assert.deepEqual(Object.keys(first.getState()).sort(), ['primaryView', 'setPrimaryView']);
});

test('desktop startup handoff accepts only one known workspace view', () => {
  for (const view of ['home', 'activity', 'tasks', 'projects', 'memory', 'artifacts', 'apps', 'inbox', 'agents', 'chat', 'developer', 'settings'] as const) {
    assert.equal(startupWorkspaceView('?view=' + view), view);
    assert.equal(createWorkspaceNavigationStore(startupWorkspaceView('?view=' + view)).getState().primaryView, view);
  }
  for (const query of ['', '?view=unknown', '?view=developer&view=tasks', '?view=tasks&token=x',
    '?view=https%3A%2F%2Fexample.com', '?view=..%2Fsettings', '?view=Developer']) {
    assert.equal(startupWorkspaceView(query), 'home');
  }
});
