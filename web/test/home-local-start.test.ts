import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HomeWorkspace } from '../src/ui/home-workspace.js';

const noop = () => {};
const props = { projectName: 'Project', tasks: [], events: [], inboxItems: [], loading: false, agentActivityLoading: false,
  onCreateTask: async () => true, onOpenChat: noop, onOpenTasks: noop, onOpenActivity: noop, onOpenInbox: noop,
  onOpenAgents: noop, onReviewInboxItem: noop, onRetryAgentActivity: noop, onSelectTask: noop };

test('Home only offers local start when the action is connected and explains missing local tool models', () => {
  const withoutAction = renderToStaticMarkup(createElement(HomeWorkspace, props));
  assert.doesNotMatch(withoutAction, /Create and start locally/u);
  const unavailable = renderToStaticMarkup(createElement(HomeWorkspace, { ...props, onCreateAndStartLocalTask: async () => true }));
  assert.match(unavailable, /Connect a local model with tool calling to start immediately/u);
  assert.match(unavailable, /<button[^>]*disabled=""[^>]*>Create and start locally<\/button>/u);
  const ready = renderToStaticMarkup(createElement(HomeWorkspace, { ...props, localTaskModelName: 'local-tools', onCreateAndStartLocalTask: async () => true }));
  assert.doesNotMatch(ready, /Connect a local model with tool calling/u);
  assert.match(ready, /title="Start with local-tools on this device"/u);
  assert.match(ready, /<button[^>]*disabled=""[^>]*>Create and start locally<\/button>/u, 'empty objectives remain disabled');
});

test('Home prevents task entry without a project or while starting', () => {
  const noProject = renderToStaticMarkup(createElement(HomeWorkspace, { ...props, projectName: null,
    localTaskModelName: 'local-tools', onCreateAndStartLocalTask: async () => true }));
  assert.match(noProject, /Choose a project to create a task/u);
  assert.match(noProject, /<textarea[^>]*disabled=""/u);
  const running = renderToStaticMarkup(createElement(HomeWorkspace, { ...props, localTaskRunning: true,
    localTaskModelName: 'local-tools', onCreateAndStartLocalTask: async () => true }));
  assert.match(running, /<button[^>]*disabled=""[^>]*>Create and start locally<\/button>/u);
});
