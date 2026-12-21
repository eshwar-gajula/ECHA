import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActivityCenter, type ActivityEvent } from '../src/ui/activity-center.js';
import { activityEventDescription, activityEventLabel, activityEventTaskId } from '../src/ui/activity-events.js';

test('notification receipt actions reflect durable status and require a handler', () => {
  const item = { id: 'notification:1', kind: 'personal-agent-notification', title: 'Failed task',
    createdAt: '2026-12-13T08:00:00.000Z' };
  const render = (state: 'available' | 'pending' | 'delivered' | 'conflict', enabled = true) =>
    renderToStaticMarkup(createElement(ActivityCenter, { view: 'inbox', events: [], tasks: [],
      inboxItems: [{ ...item, localReceiptState: state }], ...(enabled ? { onSaveNotificationReceipt: async () => {} } : {}) }));
  assert.match(render('available'), /Save local receipt/u);
  assert.match(render('available'), /Task text is excluded/u);
  assert.match(render('pending'), /Retry local receipt/u);
  assert.match(render('delivered'), /Local receipt · Saved/u);
  assert.match(render('conflict'), /Conflicting file requires review/u);
  assert.doesNotMatch(render('delivered') + render('conflict') + render('available', false), /Save local receipt/u);
});

test('Activity and Inbox expose labelled search controls for returning focus after clearing filters', () => {
  for (const [view, label] of [['activity', 'Search updates'], ['inbox', 'Search inbox']] as const) {
    const markup = renderToStaticMarkup(createElement(ActivityCenter, { view, events: [], tasks: [], inboxItems: [] }));
    assert.match(markup, new RegExp(`<label[^>]*>${label}\\s*<input[^>]*type="search"`, 'u'));
    assert.match(markup, /role="status"/u, 'Filter result feedback remains available to assistive technology.');
  }
});

test('Activity exposes explicit recovery only when live updates have stopped', () => {
  const render = (streamStatus: 'offline' | 'connected' | 'reconnecting', onRetryLiveUpdates?: () => void) =>
    renderToStaticMarkup(createElement(ActivityCenter, { view: 'activity', events: [], tasks: [], inboxItems: [], streamStatus, onRetryLiveUpdates }));
  const offline = render('offline', () => {});
  assert.match(offline, /Live updates stopped because access to this project could not be confirmed/u);
  assert.match(offline, /<button[^>]*>Retry live updates<\/button>/u);
  assert.match(offline, /tabindex="-1"[^>]*class="activity-live-status|class="activity-live-status[^>]*tabindex="-1"/u);
  assert.doesNotMatch(render('offline'), /Retry live updates/u, 'No dead retry control is shown without a handler.');
  for (const status of ['connected', 'reconnecting'] as const) assert.doesNotMatch(render(status, () => {}), /Retry live updates/u);
});

test('Inbox clarification exposes a dismissal entry point and persistent action feedback', () => {
  const props = { view: 'inbox' as const, events: [], tasks: [], inboxItems: [{
    id: 'question:1', kind: 'agent-question', title: 'Release question', taskId: 'task-1', state: 'open',
    question: 'Which branch?', createdAt: '2026-12-13T08:00:00.000Z'
  }], onAnswerQuestion: () => true };
  const markup = renderToStaticMarkup(createElement(ActivityCenter, { ...props, onDismissQuestion: () => true }));
  assert.match(markup, /id="inbox-list-title" tabindex="-1"/u, 'The list heading can receive focus after an action.');
  assert.match(markup, /class="activity-inbox-feedback" role="status" aria-live="polite" aria-atomic="true"/u);
  assert.match(markup, /<button[^>]*id="inbox-question-answer-question-1-dismiss"[^>]*>Dismiss question<\/button>/u);
  assert.doesNotMatch(markup, /Confirm dismissal/u, 'Dismissal requires an additional explicit step.');
  assert.doesNotMatch(renderToStaticMarkup(createElement(ActivityCenter, props)), /Dismiss question/u, 'No dismissal control without a handler.');
});

test('Inbox renders pending decisions, verified reports, and persisted agent notifications with exact task links', () => {
  const markup = renderToStaticMarkup(createElement(ActivityCenter, {
    view: 'inbox', events: [], tasks: [],
    inboxItems: [
      { id: 'review:1', kind: 'task-review', title: 'Review current task', taskId: 'task-review-1',
        createdAt: '2026-12-13T08:00:00.000Z', state: 'pending', reviewMode: 'personal-agent-report', actionable: true },
      { id: 'report:1', kind: 'verified-report', title: 'Research completed', taskId: 'task-report-1',
        description: 'verified: independent reviewer confirmed the saved report.',
        createdAt: '2026-12-13T08:05:00.000Z', state: 'completed', actionable: true },
      { id: 'notification:1', kind: 'personal-agent-notification', title: 'Build failed', taskId: 'task-follow-up-1',
        description: 'Failure watcher created a follow-up task after a task failure notification.',
        createdAt: '2026-12-13T08:10:00.000Z', state: 'notification', actionable: true }
    ],
    onReviewApproval: () => {}, onTaskSelect: () => {}
  }));

  assert.match(markup, /Approvals and updates/);
  assert.match(markup, /Needs review/);
  assert.match(markup, /Completed report/);
  assert.match(markup, /Agent update/);
  assert.match(markup, /verified: independent reviewer confirmed the saved report/);
  assert.equal((markup.match(/>Open task<\/button>/gu) ?? []).length, 2,
    'completed reports and notifications link to their exact saved tasks');
  assert.equal((markup.match(/>Review<\/button>/gu) ?? []).length, 1,
    'only unresolved review items expose an approval action');
  assert.match(markup, /data-task-id="task-follow-up-1"/);
  assert.match(markup, /aria-label="Open task: Build failed"/);
  const activityMarkup = renderToStaticMarkup(createElement(ActivityCenter, {
    view: 'activity', events: [], tasks: [], inboxItems: []
  }));
  assert.match(activityMarkup, /class="sr-only" role="status" aria-live="polite" aria-atomic="true"/,
    'new live activity has a dedicated polite announcement for assistive technology');
});

test('Activity labels unresolved work as open and counts delegated assignments without implying they are all running', () => {
  const tasks = ['queued', 'running', 'waiting', 'verifying', 'recovering', 'blocked', 'paused', 'completed', 'failed', 'cancelled']
    .map((state, index) => ({ id: `task-${state}-${index}`, title: `${state} task`, state, updatedAt: '2026-12-13T08:00:00.000Z' }));
  const makeRun = (state: 'queued' | 'running' | 'waiting' | 'verifying' | 'completed' | 'blocked', index: number) => ({
    assignmentId: `assignment-${index}`, parentTaskId: 'task-parent', childTaskId: `child-${index}`, parentTitle: 'Parent task',
    objective: `${state} specialist work`, specialist: 'coding' as const, state, createdAt: '2026-12-13T08:00:00.000Z',
    updatedAt: '2026-12-13T08:01:00.000Z', progress: null, currentStep: null, latestEventType: null, latestEventAt: null
  });
  const html = renderToStaticMarkup(createElement(ActivityCenter, {
    view: 'activity', events: [], tasks,
    agentRuns: [makeRun('queued', 1), makeRun('running', 2), makeRun('waiting', 3), makeRun('verifying', 4),
      makeRun('blocked', 5), makeRun('completed', 6)],
    inboxItems: []
  }));

  assert.match(html, /<strong>7<\/strong> open tasks/, 'queued, waiting, review, recovering, blocked, and paused tasks stay visible as unresolved work');
  assert.match(html, /aria-label="5 loaded specialist assignments open">5 open<\/span>/,
    'queued, running, waiting, review, and blocked assignments count as open regardless of execution state');
  assert.match(html, /<h2 id="open-tasks-title">Open tasks<\/h2>/);
  assert.match(html, /blocked task/);
  assert.doesNotMatch(html, /completed task|failed task|cancelled task/);
  assert.match(html, /<span class="activity-task-status"><span aria-hidden="true"><\/span>Needs review<\/span>/,
    'the real task state is translated into a clear review status in the Activity feed');
  assert.match(html, /<span class="activity-task-status"><span aria-hidden="true"><\/span>Working<\/span>/,
    'active execution uses a calm user-facing label instead of a raw internal state');
  assert.match(html, /<span class="activity-agent-state queued">Queued<\/span>/);
  assert.match(html, /<span class="activity-agent-state waiting">Waiting<\/span>/);
  assert.match(html, /<span class="activity-agent-state verifying">Needs review<\/span>/);
});

test('same-origin browser frame events appear as task-linked, privacy-safe Activity entries', () => {
  const listed: ActivityEvent = { id: 'event-frames', sequence: 1, type: 'browser.child-frames-listed',
    createdAt: '2026-12-14T10:00:00.000Z', payload: { taskId: 'task-browser-1', outcome: 'succeeded' } };
  const read: ActivityEvent = { id: 'event-frame-read', sequence: 2, type: 'browser.child-frame-read',
    createdAt: '2026-12-14T10:00:01.000Z', payload: { taskId: 'task-browser-1', outcome: 'succeeded' } };
  const failed: ActivityEvent = { id: 'event-frame-stale', sequence: 3, type: 'browser.child-frame-read',
    createdAt: '2026-12-14T10:00:02.000Z', payload: { taskId: 'task-browser-1', outcome: 'failed' } };
  const tasks = [{ id: 'task-browser-1', title: 'Inspect local page frames', state: 'running', updatedAt: listed.createdAt }];

  assert.equal(activityEventTaskId(listed), 'task-browser-1');
  assert.equal(activityEventTaskId(read), 'task-browser-1');
  assert.equal(activityEventDescription(listed, tasks), 'Found bounded same-origin page frames');
  assert.equal(activityEventDescription(read, tasks), 'Read a same-origin page frame');
  assert.equal(activityEventDescription(failed, tasks), 'Could not read the page frame');
  assert.equal(activityEventLabel(listed.type, listed.payload), 'Same-origin frames inspected');
  assert.equal(activityEventLabel(read.type, read.payload), 'Same-origin frame read');
  assert.equal(activityEventTaskId({ ...read, payload: { outcome: 'succeeded' } }), null,
    'events without the contractually defined task identity are not linked to arbitrary task data');

  const markup = renderToStaticMarkup(createElement(ActivityCenter, {
    view: 'activity', events: [listed, read, failed], tasks, inboxItems: [], onTaskSelect: () => {}
  }));
  assert.match(markup, /Found bounded same-origin page frames/u);
  assert.match(markup, /Read a same-origin page frame/u);
  assert.match(markup, /Could not read the page frame/u);
  assert.doesNotMatch(markup, /127\.0\.0\.1|frameHandle|documentHandle|loaderId/u);
});

test('Activity displays history loading, retry, completion, and bounded sequence-ordered deduplicated events', () => {
  const events: ActivityEvent[] = [
    { id: 'newest', sequence: 2, type: 'artifact.updated', createdAt: '2026-12-14T09:00:00.000Z', payload: { privateBody: 'never disclose' } },
    { id: 'oldest', sequence: 1, type: 'artifact.created', createdAt: '2026-12-14T11:00:00.000Z' },
    { id: 'newest-duplicate', sequence: 2, type: 'artifact.updated', createdAt: '2026-12-14T09:00:00.000Z' }
  ];
  const render = (props: Partial<Parameters<typeof ActivityCenter>[0]> = {}) => renderToStaticMarkup(createElement(ActivityCenter, {
    view: 'activity', events, tasks: [], inboxItems: [], ...props
  }));
  const loaded = render({ historyHasMore: true, onLoadOlderActivity: () => {} });
  assert.equal((loaded.match(/class="activity-event"/gu) ?? []).length, 2, 'duplicate sequence IDs do not produce duplicate timeline rows');
  assert.match(loaded, /class="activity-count">2<\/span>/u, 'the count reflects the rendered unique events');
  assert.ok(loaded.indexOf('Artifact revised') < loaded.indexOf('Artifact saved'), 'sequence order remains newest first even when timestamps disagree');
  assert.match(loaded, /Load older activity/u);
  assert.doesNotMatch(loaded, /never disclose/u, 'event payloads are not dumped into the timeline');

  const loading = render({ historyLoading: true });
  assert.match(loading, /role="status">Loading activity history…/u);
  const loadingMore = render({ historyHasMore: true, historyLoadingMore: true, onLoadOlderActivity: () => {} });
  assert.match(loadingMore, /Loading older activity…/u);
  assert.match(loadingMore, /class="activity-load-older-button" disabled=""/u);

  const retry = render({ historyError: 'Try again in a moment.', historyHasMore: true, onLoadOlderActivity: () => {} });
  assert.match(retry, /role="alert"/u);
  assert.match(retry, /Retry history/u);
  assert.doesNotMatch(retry, /Load older activity/u);
  const finished = render({ historyHasMore: false });
  assert.match(finished, /You’re all caught up\. This project has no older activity to load\./u);
});
