import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { homeGreeting, HomeWorkspace } from '../src/ui/home-workspace.js';

const noop = () => {};

test('Home prioritizes running work and qualifies stale running states', () => {
  const tasks = [
    { id: 'q1', title: 'Queued first', state: 'queued', updatedAt: '2026-12-19T12:00:00Z' },
    { id: 'q2', title: 'Queued second', state: 'queued', updatedAt: '2026-12-19T11:00:00Z' },
    { id: 'q3', title: 'Queued third', state: 'queued', updatedAt: '2026-12-19T10:00:00Z' },
    { id: 'r', title: 'Running task', state: 'running', updatedAt: '2026-12-19T09:00:00Z' }
  ];
  const props = { projectName: 'Project', tasks, events: [], inboxItems: [], loading: false, agentActivityLoading: false,
    onCreateTask: async () => true, onOpenChat: noop, onOpenTasks: noop, onOpenActivity: noop, onOpenInbox: noop,
    onOpenAgents: noop, onReviewInboxItem: noop, onRetryAgentActivity: noop, onSelectTask: noop };
  const live = renderToStaticMarkup(createElement(HomeWorkspace, { ...props, streamStatus: 'connected' }));
  const stale = renderToStaticMarkup(createElement(HomeWorkspace, { ...props, streamStatus: 'offline' }));
  assert.match(live, /ECHA is working/u);
  assert.match(stale, /Last reported running/u);
  const current = live.match(/<ul class="home-active-work-list">([\s\S]*?)<\/ul>/u)?.[1] ?? '';
  assert.match(current, /Running task/u);
  assert.doesNotMatch(current, /Queued third/u);
});

test('Home greeting follows local time boundaries and handles invalid dates', () => {
  assert.equal(homeGreeting(new Date(2026, 0, 1, 0)), 'Good morning.');
  assert.equal(homeGreeting(new Date(2026, 0, 1, 11, 59)), 'Good morning.');
  assert.equal(homeGreeting(new Date(2026, 0, 1, 12)), 'Good afternoon.');
  assert.equal(homeGreeting(new Date(2026, 0, 1, 17, 59)), 'Good afternoon.');
  assert.equal(homeGreeting(new Date(2026, 0, 1, 18)), 'Good evening.');
  assert.equal(homeGreeting(new Date(NaN)), 'Welcome.');
});

test('Home exposes completed project tasks as actionable recent results', () => {
  const html = renderToStaticMarkup(createElement(HomeWorkspace, {
    projectName: 'Project', tasks: [
      { id: 'complete', title: 'Finished report', state: 'completed', updatedAt: '2026-12-18T00:00:00Z' },
      { id: 'running', title: 'Still running', state: 'running', updatedAt: '2026-12-18T01:00:00Z' }
    ], events: [], inboxItems: [], loading: false, agentActivityLoading: false,
    onCreateTask: async () => true, onOpenChat: noop, onOpenTasks: noop, onOpenActivity: noop,
    onOpenInbox: noop, onOpenAgents: noop, onReviewInboxItem: noop, onRetryAgentActivity: noop, onSelectTask: noop
  }));
  const results = html.match(/<section class="home-card home-completed-card"[\s\S]*?<\/section>/)?.[0] ?? '';
  assert.match(results, /Finished report/u);
  assert.doesNotMatch(results, /Still running/u);
  assert.match(results, /<button type="button">/u);
});

test('Home renders live task ownership and the exact pending review from project data', () => {
  const html = renderToStaticMarkup(createElement(HomeWorkspace, {
    projectName: 'Research workspace',
    tasks: [
      { id: 'task-1', title: 'Compare local model options', state: 'running', updatedAt: '2026-12-11T00:00:00.000Z', agentName: 'Research partner' },
      { id: 'task-2', title: 'Review <img src=x> release changes', state: 'verifying', updatedAt: '2026-12-11T00:01:00.000Z' }
    ],
    events: [],
    inboxItems: [{ id: 'patch:proposal-1', kind: 'patch-review', title: 'Review the release changes',
      description: 'Inspect the hash-bound patch before applying it.', taskId: 'task-2', createdAt: '2026-12-11T00:02:00.000Z', state: 'pending' }],
    streamStatus: 'connected', loading: false, agentActivityLoading: false, agentActivityError: null,
    error: null, onCreateTask: async () => true, onOpenChat: noop, onOpenTasks: noop, onOpenActivity: noop,
    onOpenInbox: noop, onOpenAgents: noop, onReviewInboxItem: noop, onRetryAgentActivity: noop, onSelectTask: noop
  }));

  assert.match(html, /Current work/);
  assert.match(html, /Research partner/);
  assert.match(html, /Compare local model options/);
  assert.match(html, /Needs your attention/);
  assert.match(html, /Review the release changes/);
  assert.match(html, /aria-label="Open review for Review the release changes"/);
  assert.match(html, /Live updates connected/);
  assert.match(html, /Review &lt;img src=x&gt; release changes/);
  assert.doesNotMatch(html, /<img src=x>/);
});

test('Home counts active work and pending decisions separately and caps only the visible review list', () => {
  const html = renderToStaticMarkup(createElement(HomeWorkspace, {
    projectName: 'Research workspace',
    tasks: [
      { id: 'task-running', title: 'Research alternatives', state: 'running', updatedAt: '2026-12-11T00:00:00.000Z', agentName: 'Research agent' },
      { id: 'task-review', title: 'Verify release notes', state: 'verifying', updatedAt: '2026-12-11T00:01:00.000Z', agentName: 'Verification agent' }
    ], events: [],
    inboxItems: [
      { id: 'review-1', kind: 'task-review', title: 'Verify release notes', taskId: 'task-review', createdAt: '2026-12-11T00:02:00.000Z', state: 'pending' },
      { id: 'review-2', kind: 'patch-review', title: 'Review documentation patch', createdAt: '2026-12-11T00:03:00.000Z', state: 'pending' },
      { id: 'review-3', kind: 'task-review', title: 'Check compatibility report', createdAt: '2026-12-11T00:04:00.000Z', state: 'pending' }
    ],
    streamStatus: 'connected', loading: false, agentActivityLoading: false, agentActivityError: null, error: null,
    onCreateTask: async () => true, onOpenChat: noop, onOpenTasks: noop, onOpenActivity: noop,
    onOpenInbox: noop, onOpenAgents: noop, onReviewInboxItem: noop, onRetryAgentActivity: noop, onSelectTask: noop
  }));

  assert.match(html, /<strong>1<\/strong><span>Active tasks<\/span>/);
  assert.match(html, /<strong>3<\/strong><span>Needs your attention<\/span>/);
  assert.match(html, /aria-label="3 items need your attention"/);
  const activeWork = html.match(/<ul class="home-active-work-list">([\s\S]*?)<\/ul>/)?.[1] ?? '';
  assert.match(activeWork, /Research alternatives/);
  assert.doesNotMatch(activeWork, /Verify release notes/);
  const visibleReviews = html.match(/<ul class="home-review-list">([\s\S]*?)<\/ul>/)?.[1] ?? '';
  assert.match(visibleReviews, /Check compatibility report/);
  assert.match(visibleReviews, /Review documentation patch/);
  assert.doesNotMatch(visibleReviews, /Verify release notes/);
  assert.match(html, /<span class="home-task-state verifying">Needs review<\/span>/);
});

test('Home leads with project-backed activity and keeps task creation compact', () => {
  const html = renderToStaticMarkup(createElement(HomeWorkspace, {
    projectName: 'Research workspace',
    tasks: [{ id: 'task-live', title: 'Compare local model options', state: 'running', updatedAt: '2026-12-11T00:00:00.000Z', agentName: 'Research partner' }],
    events: [{ id: 'event-live', sequence: 17, type: 'task.transitioned', createdAt: '2026-12-11T00:02:00.000Z',
      payload: { taskId: 'task-live', from: 'queued', to: 'running' } }],
    inboxItems: [{ id: 'approval-live', kind: 'task-review', title: 'Review model comparison', taskId: 'task-live',
      createdAt: '2026-12-11T00:03:00.000Z', state: 'pending' }],
    streamStatus: 'connected', loading: false, agentActivityLoading: false, agentActivityError: null, error: null,
    onCreateTask: async () => true, onOpenChat: noop, onOpenTasks: noop, onOpenActivity: noop,
    onOpenInbox: noop, onOpenAgents: noop, onReviewInboxItem: noop, onRetryAgentActivity: noop, onSelectTask: noop
  }));

  const activityPosition = html.indexOf('id="home-activity-title"');
  const currentWorkPosition = html.indexOf('id="home-agent-work-title"');
  const approvalPosition = html.indexOf('id="home-review-title"');
  assert.ok(activityPosition >= 0 && activityPosition < currentWorkPosition && currentWorkPosition < approvalPosition,
    'the page presents the live activity stream before current work and pending decisions');
  assert.match(html, /Compare local model options · queued → running/);
  assert.match(html, /Research partner/);
  assert.match(html, /Review model comparison/);
  assert.match(html, /<form class="home-task-composer" tabindex="-1" aria-label="Create a quick task">/);
  assert.match(html, /id="home-task-objective" rows="2"/);
  assert.match(html, /Create task/);
  assert.doesNotMatch(html, /Website analysis|Job research|Project deployment|Sample activity/);
});

test('Home shows a real, calm empty state when there is no active work or pending review', () => {
  const html = renderToStaticMarkup(createElement(HomeWorkspace, {
    projectName: null, tasks: [], events: [], inboxItems: [], streamStatus: 'idle', loading: false,
    agentActivityLoading: false, agentActivityError: null, error: null,
    onCreateTask: async () => false, onOpenChat: noop, onOpenTasks: noop, onOpenActivity: noop,
    onOpenInbox: noop, onOpenAgents: noop, onReviewInboxItem: noop, onRetryAgentActivity: noop, onSelectTask: noop
  }));
  assert.match(html, /No active work/);
  assert.match(html, /No tasks are active right now/);
  assert.match(html, /No decisions are waiting/);
});

test('Home shows the persisted background worker status and authorized queued work', () => {
  const html = renderToStaticMarkup(createElement(HomeWorkspace, {
    projectName: 'Research workspace', tasks: [], events: [], inboxItems: [], streamStatus: 'idle', loading: false,
    backgroundDaemonStatus: { enabled: true, running: true, activeTaskId: null, activeProjectId: null,
      lastHeartbeatAt: '2026-12-11T00:01:00.000Z', errorCode: null, authorizedQueuedTasks: 2 },
    agentActivityLoading: false, agentActivityError: null, error: null,
    onCreateTask: async () => false, onOpenChat: noop, onOpenTasks: noop, onOpenActivity: noop,
    onOpenInbox: noop, onOpenAgents: noop, onReviewInboxItem: noop, onRetryAgentActivity: noop,
    onRetryBackgroundDaemon: noop, onSelectTask: noop
  }));

  assert.match(html, /Background status/);
  assert.match(html, /class="home-daemon-status ready"[^>]*><i aria-hidden="true"><\/i>Ready/);
  assert.match(html, /2 authorized tasks waiting/);
  assert.match(html, /local worker is ready/);
  assert.doesNotMatch(html, /running an authorized task/);
  assert.match(html, /Manage personal agents/);
});

test('Home reports active execution only when the worker has an active task ID', () => {
  const html = renderToStaticMarkup(createElement(HomeWorkspace, {
    projectName: 'Research workspace', tasks: [], events: [], inboxItems: [], streamStatus: 'idle', loading: false,
    backgroundDaemonStatus: { enabled: true, running: true, activeTaskId: 'task-1', activeProjectId: 'project-1',
      lastHeartbeatAt: '2026-12-11T00:01:00.000Z', errorCode: null, authorizedQueuedTasks: 1 },
    agentActivityLoading: false, agentActivityError: null, error: null,
    onCreateTask: async () => false, onOpenChat: noop, onOpenTasks: noop, onOpenActivity: noop,
    onOpenInbox: noop, onOpenAgents: noop, onReviewInboxItem: noop, onRetryAgentActivity: noop,
    onRetryBackgroundDaemon: noop, onSelectTask: noop
  }));

  assert.match(html, /class="home-daemon-status working"[^>]*><i aria-hidden="true"><\/i>Working/);
  assert.match(html, /running an authorized task on this device, with 1 more waiting/);
});

test('Home says the worker is starting when enabled but no live worker lease exists', () => {
  const html = renderToStaticMarkup(createElement(HomeWorkspace, {
    projectName: 'Research workspace', tasks: [], events: [], inboxItems: [], streamStatus: 'idle', loading: false,
    backgroundDaemonStatus: { enabled: true, running: false, activeTaskId: null, activeProjectId: null,
      lastHeartbeatAt: null, errorCode: null, authorizedQueuedTasks: 2 },
    agentActivityLoading: false, agentActivityError: null, error: null,
    onCreateTask: async () => false, onOpenChat: noop, onOpenTasks: noop, onOpenActivity: noop,
    onOpenInbox: noop, onOpenAgents: noop, onReviewInboxItem: noop, onRetryAgentActivity: noop,
    onRetryBackgroundDaemon: noop, onSelectTask: noop
  }));

  assert.match(html, /class="home-daemon-status starting"[^>]*><i aria-hidden="true"><\/i>Starting/);
  assert.match(html, /worker is starting, with 2 authorized tasks waiting/);
  assert.doesNotMatch(html, /ready for eligible authorized tasks/);
});

test('Home clearly reports a stopped worker without suggesting queued work is running', () => {
  const html = renderToStaticMarkup(createElement(HomeWorkspace, {
    projectName: 'Research workspace', tasks: [], events: [], inboxItems: [], streamStatus: 'idle', loading: false,
    backgroundDaemonStatus: { enabled: false, running: false, activeTaskId: null, activeProjectId: null,
      lastHeartbeatAt: null, errorCode: null, authorizedQueuedTasks: 1 },
    agentActivityLoading: false, agentActivityError: null, error: null,
    onCreateTask: async () => false, onOpenChat: noop, onOpenTasks: noop, onOpenActivity: noop,
    onOpenInbox: noop, onOpenAgents: noop, onReviewInboxItem: noop, onRetryAgentActivity: noop,
    onSelectTask: noop
  }));

  assert.match(html, /class="home-daemon-status off"[^>]*><i aria-hidden="true"><\/i>Off/);
  assert.match(html, /1 authorized task is waiting until background work is enabled/);
  assert.doesNotMatch(html, /1 authorized task is waiting until background work is enabled[^<]*running/);
});

test('Home exposes a retry when the live background worker status cannot be read', () => {
  const html = renderToStaticMarkup(createElement(HomeWorkspace, {
    projectName: 'Research workspace', tasks: [], events: [], inboxItems: [], streamStatus: 'idle', loading: false,
    backgroundDaemonError: true, agentActivityLoading: false, agentActivityError: null, error: null,
    onCreateTask: async () => false, onOpenChat: noop, onOpenTasks: noop, onOpenActivity: noop,
    onOpenInbox: noop, onOpenAgents: noop, onReviewInboxItem: noop, onRetryAgentActivity: noop,
    onRetryBackgroundDaemon: noop, onSelectTask: noop
  }));

  assert.match(html, /class="home-daemon-status unavailable"[^>]*><i aria-hidden="true"><\/i>Unavailable/);
  assert.match(html, /Status could not be refreshed/);
  assert.match(html, /Retry/);
});
