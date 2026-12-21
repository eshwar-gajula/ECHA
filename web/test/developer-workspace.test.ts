import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DeveloperWorkspace, ResizableDeveloperGrid, type DeveloperWorkspaceProps } from '../src/ui/developer-workspace.js';
import type { Task } from '../src/api.js';
import type { ActivityEvent } from '../src/ui/activity-center.js';

const taskOne: Task = {
  id: 'task-one', projectId: 'project-one', objective: 'Add repository health checks', state: 'running',
  revision: 2, evidence: null, createdAt: '2026-12-13T12:00:00.000Z', updatedAt: '2026-12-13T12:10:00.000Z'
};
const taskTwo: Task = {
  id: 'task-two', projectId: 'project-one', objective: 'Review the release changes', state: 'verifying',
  revision: 1, evidence: 'The build output was reviewed.', createdAt: '2026-12-13T11:00:00.000Z', updatedAt: '2026-12-13T11:05:00.000Z'
};
const unrelatedTask: Task = { ...taskOne, id: 'other-project-task', projectId: 'project-two', objective: 'Private task in another project' };
const event: ActivityEvent = {
  id: 'event-one', sequence: 4, type: 'browser.session-lost', createdAt: '2026-12-13T12:11:00.000Z',
  payload: { taskId: taskOne.id, outcome: 'failed', message: 'PRIVATE_TRANSPORT_ERROR', url: 'https://private.example' }
};

function props(overrides: Partial<DeveloperWorkspaceProps> = {}): DeveloperWorkspaceProps {
  return {
    projectId: 'project-one', projectName: 'ECHA workspace', tasks: [taskOne, taskTwo, unrelatedTask],
    selectedTaskId: taskOne.id, onSelectTask: () => {}, selectedTaskDetail: createElement('p', null, 'Task plan and review controls'),
    events: [event], codexEngineeringStatus: null, codexReadiness: null, onProbeCodexWithoutTask: () => {},
    onRetryTasks: () => {}, ...overrides
  };
}

type ElementLike = { type: unknown; props: Record<string, unknown> };

function elements(node: unknown): ElementLike[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object' || !('type' in node) || !('props' in node)) return [];
  const current = node as ElementLike;
  // The layout owns React hooks. Its children can be inspected without invoking it outside React.
  if (current.type === ResizableDeveloperGrid) return elements(current.props.children);
  if (typeof current.type === 'function') {
    return elements((current.type as (value: Record<string, unknown>) => unknown)(current.props));
  }
  return [current, ...elements(current.props.children)];
}

test('Developer task controls select a project task and expose the selected state accessibly', () => {
  const selected: string[] = [];
  const componentProps = props({ selectedTaskId: taskTwo.id, onSelectTask: id => selected.push(id) });
  const button = elements(DeveloperWorkspace(componentProps)).find(element =>
    element.type === 'button' && element.props['data-task-id'] === taskOne.id);
  assert.ok(button, 'the scoped task has a keyboard-operable button');
  assert.equal(button.props['aria-pressed'], false);
  assert.equal(typeof button.props.onClick, 'function');
  (button.props.onClick as () => void)();
  assert.deepEqual(selected, [taskOne.id]);

  const html = renderToStaticMarkup(createElement(DeveloperWorkspace, componentProps));
  assert.match(html, /aria-pressed="true" aria-controls="developer-selected-task"/);
  assert.match(html, /Task plan and review controls/);
  assert.doesNotMatch(html, /Private task in another project/);
});

test('engineering execution status is independent from the no-task App Server connection probe', () => {
  const unchecked = renderToStaticMarkup(createElement(DeveloperWorkspace, props()));
  assert.match(unchecked, /Execution availability is unverified/);
  assert.match(unchecked, /does not assume Codex execution is available/);
  assert.match(unchecked, /Connection not checked/);
  assert.match(unchecked, /No task or model inference is started by this connection check/);
  assert.match(unchecked, /starts no task or model inference/);
  let probeArgumentCount = -1;
  const readinessTree = DeveloperWorkspace(props({ onProbeCodexWithoutTask: (...args: []) => { probeArgumentCount = args.length; } }));
  const probeButton = elements(readinessTree).find(element =>
    element.type === 'button' && element.props['aria-describedby'] === 'developer-probe-note');
  assert.ok(probeButton);
  (probeButton.props.onClick as () => void)();
  assert.equal(probeArgumentCount, 0, 'the readiness callback is explicitly invoked without a task argument');

  const checking = renderToStaticMarkup(createElement(DeveloperWorkspace, props({ codexEngineeringStatusLoading: true, codexChecking: true })));
  assert.match(checking, /Checking execution requirements/);
  assert.match(checking, /Checking the App Server connection/);
  assert.match(checking, /disabled="" aria-describedby="developer-probe-note" aria-busy="true"/);

  const probeAvailableButExecutionBlocked = renderToStaticMarkup(createElement(DeveloperWorkspace, props({
    codexEngineeringStatus: { available: false, reason: 'CODEX_MCP_ISOLATION_UNVERIFIED' },
    codexReadiness: { available: true, version: '1.4.2', transport: 'stdio', inferenceStarted: false }
  })));
  assert.match(probeAvailableButExecutionBlocked, /Codex engineering execution is unavailable/);
  assert.match(probeAvailableButExecutionBlocked, /CODEX_MCP_ISOLATION_UNVERIFIED/);
  assert.match(probeAvailableButExecutionBlocked, /Connection probe succeeded/);
  assert.match(probeAvailableButExecutionBlocked, /1\.4\.2/);
  assert.match(probeAvailableButExecutionBlocked, /does not establish engineering execution readiness/);

  const engineeringAvailableButConnectionUnchecked = renderToStaticMarkup(createElement(DeveloperWorkspace, props({
    codexEngineeringStatus: { available: true }
  })));
  assert.match(engineeringAvailableButConnectionUnchecked, /Codex engineering execution is configured/);
  assert.match(engineeringAvailableButConnectionUnchecked, /Connection not checked/);

  const unavailableConnection = renderToStaticMarkup(createElement(DeveloperWorkspace, props({
    codexReadiness: { available: false, reason: 'stdio connection failed', transport: 'stdio', inferenceStarted: false }
  })));
  assert.match(unavailableConnection, /Connection probe reports unavailable/);
  assert.match(unavailableConnection, /stdio connection failed/);

  const statusError = renderToStaticMarkup(createElement(DeveloperWorkspace, props({
    codexEngineeringStatusError: 'Status service did not respond.'
  })));
  assert.match(statusError, /Execution readiness could not be verified/);
  assert.match(statusError, /Status service did not respond\./);
});

test('activity is rendered through safe label and description helpers only', () => {
  const html = renderToStaticMarkup(createElement(DeveloperWorkspace, props({
    events: [event, { ...event, id: 'event-two', sequence: 5, payload: {
      taskId: taskOne.id, outcome: 'failed', message: 'LEAKED_PRIVATE_MESSAGE', url: 'LEAKED_PRIVATE_URL'
    } }]
  })));
  assert.match(html, /Local browser session ended/);
  assert.match(html, /isolated local browser became unavailable/);
  assert.doesNotMatch(html, /PRIVATE_TRANSPORT_ERROR|private\.example|LEAKED_PRIVATE_MESSAGE|LEAKED_PRIVATE_URL/);
  assert.match(html, /<ol class="developer-event-list">/);
});

test('the workspace exposes responsive landmark and heading structure, including loading, error, and empty states', () => {
  const empty = renderToStaticMarkup(createElement(DeveloperWorkspace, props({ tasks: [], events: [], selectedTaskId: null })));
  assert.match(empty, /<section class="developer-workspace" aria-labelledby="developer-title">/);
  assert.match(empty, /<h1 id="developer-title">Developer<\/h1>/);
  assert.match(empty, /<h2 id="developer-tasks-title">Tasks<\/h2>/);
  assert.match(empty, /No engineering tasks yet/);
  assert.match(empty, /<h2 id="developer-detail-title">Select a task<\/h2>/);

  const loading = renderToStaticMarkup(createElement(DeveloperWorkspace, props({ loading: true, tasks: [] })));
  assert.match(loading, /role="status" aria-busy="true" aria-label="Loading project tasks"/);
  const failed = renderToStaticMarkup(createElement(DeveloperWorkspace, props({ error: 'Task data could not be refreshed.', tasks: [] })));
  assert.match(failed, /role="alert"/);
  assert.match(failed, /No task list is available because the latest request failed/);
  assert.match(failed, /Retry loading project tasks/);
  assert.match(failed, /Task data could not be refreshed\./);

  let retryCount = 0;
  const failedTree = DeveloperWorkspace(props({
    error: 'Task data could not be refreshed.', tasks: [], onRetryTasks: () => { retryCount += 1; }
  }));
  const retryButton = elements(failedTree).find(element =>
    element.type === 'button' && element.props.className === 'developer-retry-button');
  assert.ok(retryButton);
  (retryButton.props.onClick as () => void)();
  assert.equal(retryCount, 1);

  const retryLoading = renderToStaticMarkup(createElement(DeveloperWorkspace, props({
    error: 'A refresh is still running.', loading: true, tasks: []
  })));
  assert.match(retryLoading, /developer-retry-button[^>]*disabled="" aria-busy="true"/);

  const retainedTasks = renderToStaticMarkup(createElement(DeveloperWorkspace, props({
    error: 'Task data could not be refreshed.', tasks: [taskOne]
  })));
  assert.match(retainedTasks, /last available task data/);
  assert.match(retainedTasks, /Add repository health checks/);
  assert.match(retainedTasks, /Retry loading project tasks/);

  const noProject = renderToStaticMarkup(createElement(DeveloperWorkspace, props({ projectId: null, projectName: null })));
  assert.match(noProject, /Choose a project to begin/);
  assert.doesNotMatch(noProject, /Add repository health checks|PRIVATE_TRANSPORT_ERROR|Terminal/);
  const css = readFileSync(new URL('../src/ui/developer-workspace.css', import.meta.url), 'utf8');
  assert.match(css, /@media \(max-width: 820px\)/);
  assert.match(css, /@media \(max-width: 540px\)/);
  assert.match(css, /prefers-reduced-motion: reduce/);
});

test('terminal and patch review integrations are named regions and render their supplied content', () => {
  const html = renderToStaticMarkup(createElement(DeveloperWorkspace, props({
    terminalPanel: createElement('p', null, 'Persisted terminal session'),
    patchReviewPanel: createElement('p', null, 'Hash-bound patch proposal')
  })));
  assert.match(html, /aria-labelledby="developer-terminal-title"/);
  assert.match(html, /Persisted terminal session/);
  assert.match(html, /aria-labelledby="developer-patch-title"/);
  assert.match(html, /Hash-bound patch proposal/);
});
