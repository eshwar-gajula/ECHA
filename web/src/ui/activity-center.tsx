
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { activityEventArtifactId, activityEventDescription, activityEventLabel, activityEventTaskId } from './activity-events';
import { activityCategories, activityTaskOptions, filterActivity, type ActivityCategory } from './activity-filters';
import { filterInboxItems, inboxFiltersForQuestionNavigation, type InboxFilter } from './inbox-filters';
import { inboxFilterCounts, inboxFilterOptions } from './inbox-filter-options';
import { continueTaskAccessibleName, inboxDecisionTarget, shouldRestoreConfirmationFocus, shouldRestoreInboxFocus } from './inbox-focus';
import { ActivityDecisions } from './activity-decisions';
import { ActivityCurrentWork } from './activity-current-work';
import { ActivitySpecialists } from './activity-specialists';
import { pauseActivityTimeline, pendingActivityCount } from './activity-timeline-pause';
import { nextActivityAnnouncement } from './activity-announcements';
import type { AgentRunActivity } from '../api';

export type ActivityEvent = {
  id: string;
  sequence: number;
  type: string;
  createdAt: string;
  payload?: unknown;
};

export type ActivityTask = {
  id: string;
  title: string;
  status?: string;
  state?: string;
  updatedAt: string;
  agentName?: string;
};

/** Inbox entries must represent currently unresolved work from the server's inbox query. */
export type ActivityInboxItem = {
  id: string;
  kind: string;
  title: string;
  description?: string;
  projectId?: string;
  taskId?: string;
  createdAt: string;
  state?: 'pending' | 'resolved' | 'dismissed' | string;
  reviewMode?: 'workspace-evidence' | 'personal-agent-report' | 'specialist-assignment' | 'managed-review';
  actionable?: boolean;
  question?: string;
  answer?: string;
  revision?: number;
  answeredAt?: string;
  localReceiptState?: 'available' | 'pending' | 'delivered' | 'conflict' | 'cleaned' | 'cleanup-pending' | 'cleanup-conflict';
};

export type ActivityStreamStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'offline';

export type ActivityCenterProps = {
  view: 'activity' | 'inbox';
  events: readonly ActivityEvent[];
  tasks: readonly ActivityTask[];
  artifacts?: readonly { id: string; name: string }[];
  agentRuns?: readonly AgentRunActivity[];
  agentRunsTruncated?: boolean;
  agentRunsLoading?: boolean;
  agentRunsLoadingMore?: boolean;
  agentRunsError?: string | null;
  onRetryAgentRuns?: () => void;
  onLoadMoreAgentRuns?: () => void;
  inboxItems: readonly ActivityInboxItem[];
  focusedQuestionId?: string | null;
  isLoading?: boolean;
  taskStatesLoading?: boolean;
  taskStatesError?: boolean;
  error?: string | null;
  streamStatus?: ActivityStreamStatus;
  onRetry?: () => void;
  onRetryLiveUpdates?: () => void;
  historyHasMore?: boolean;
  historyLoading?: boolean;
  historyLoadingMore?: boolean;
  historyPageCount?: number;
  historyError?: string | null;
  onLoadOlderActivity?: () => void;
  onTaskSelect?: (taskId: string) => void;
  onArtifactSelect?: (artifactId: string) => void;
  onReviewApproval?: (itemId: string) => void;
  onOpenQuestion?: (itemId: string) => void;
  onAnswerQuestion?: (itemId: string, answer: string) => Promise<boolean> | boolean;
  onDismissQuestion?: (itemId: string) => Promise<boolean> | boolean;
  onContinueTask?: (taskId: string) => Promise<boolean> | boolean;
  onSaveNotificationReceipt?: (itemId: string) => Promise<void>;
  onCleanNotificationReceipt?: (itemId: string) => Promise<void>;
};

const openTaskStates = new Set(['queued', 'running', 'waiting', 'verifying', 'recovering', 'blocked', 'paused']);

const streamStatusLabels: Record<ActivityStreamStatus, string> = {
  idle: 'Live updates paused', connecting: 'Connecting to live updates', connected: 'Live updates connected',
  reconnecting: 'Reconnecting to live updates', offline: 'Live updates offline'
};

function timeLabel(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Time unavailable' : date.toLocaleString();
}

function stateLabel(task: ActivityTask): string {
  const state = (task.status ?? task.state ?? 'unknown').toLowerCase();
  const labels: Record<string, string> = {
    queued: 'Queued', running: 'Working', waiting: 'Waiting', verifying: 'Needs review',
    recovering: 'Resuming', completed: 'Completed', failed: 'Stopped', blocked: 'Needs attention',
    cancelled: 'Cancelled', paused: 'Paused'
  };
  return labels[state] ?? state.replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
}

export function ActivityCenter({
  view, events, tasks, artifacts = [], agentRuns = [], agentRunsTruncated = false, agentRunsLoading = false,
  agentRunsError = null, agentRunsLoadingMore = false, onRetryAgentRuns, onLoadMoreAgentRuns, inboxItems, isLoading = false, taskStatesLoading = false, taskStatesError = false, error = null, streamStatus = 'idle',
  onRetry, onRetryLiveUpdates, historyHasMore = false, historyLoading = false, historyLoadingMore = false, historyPageCount = 0, historyError = null, onLoadOlderActivity,
  onTaskSelect, onArtifactSelect, onReviewApproval, onOpenQuestion, onAnswerQuestion, onDismissQuestion, onContinueTask, onSaveNotificationReceipt, onCleanNotificationReceipt, focusedQuestionId = null
}: ActivityCenterProps) {
  const openTasks = tasks.filter(task => openTaskStates.has((task.status ?? task.state ?? '').toLowerCase()));
  const pendingReviews = inboxItems.filter(item => item.state === 'pending');
  const openQuestions = inboxItems.filter(item => item.kind === 'agent-question' && item.state === 'open');
  const uniqueEvents = new Map<number, ActivityEvent>();
  for (const event of events) uniqueEvents.set(event.sequence, event);
  const recentEvents = [...uniqueEvents.values()].sort((a, b) => b.sequence - a.sequence);
  const isInbox = view === 'inbox';
  const [pausedTimeline, setPausedTimeline] = useState<ReturnType<typeof pauseActivityTimeline> | null>(null);
  const timelineEvents = pausedTimeline?.events ?? recentEvents;
  const pendingTimelineCount = pausedTimeline ? pendingActivityCount(recentEvents, pausedTimeline.lastSequence) : 0;
  const [activityAnnouncement, setActivityAnnouncement] = useState({ text: '', key: '' });
  const [activityCategory, setActivityCategory] = useState<ActivityCategory>('all');
  const [activityTaskId, setActivityTaskId] = useState('');
  const [activitySearch, setActivitySearch] = useState('');
  const [inboxFilter, setInboxFilter] = useState<InboxFilter>('all');
  const [inboxSearch, setInboxSearch] = useState('');
  const inboxSearchRef = useRef<HTMLInputElement>(null);
  const activitySearchRef = useRef<HTMLInputElement>(null);
  const timelineRef = useRef<HTMLOListElement>(null);
  const timelineHeadingRef = useRef<HTMLHeadingElement>(null);
  const [timelineFocusSequence, setTimelineFocusSequence] = useState(0);
  useLayoutEffect(() => {
    if (timelineFocusSequence) timelineHeadingRef.current?.focus();
  }, [timelineFocusSequence]);
  function showTaskActivity(taskId: string) {
    setPausedTimeline(null);
    setActivityCategory('all'); setActivitySearch(''); setActivityTaskId(taskId);
    setTimelineFocusSequence(sequence => sequence + 1);
  }
  const pendingHistoryFocus = useRef<{ oldest: number; pageCount: number; trigger: HTMLButtonElement } | null>(null);
  const streamStatusRef = useRef<HTMLSpanElement>(null);
  const visibleInbox = filterInboxItems(inboxItems, tasks, inboxFilter, inboxSearch);
  const decisionIds = visibleInbox.filter(item => item.state === 'pending' || (item.kind === 'agent-question' && item.state === 'open')).map(item => item.id);
  const [selectedDecisionId, setSelectedDecisionId] = useState<string | null>(null);
  const decisionHeadings = useRef(new Map<string, HTMLHeadingElement>());
  const removedFocusedDecision = useRef<string | null>(null);
  const previousDecisionIds = useRef<string[]>([]);
  useLayoutEffect(() => {
    const removed = removedFocusedDecision.current;
    removedFocusedDecision.current = null;
    if (removed && !decisionIds.includes(removed) && (document.activeElement === document.body || !document.activeElement)) {
      const oldIndex = previousDecisionIds.current.indexOf(removed);
      const next = decisionIds[Math.min(Math.max(oldIndex, 0), decisionIds.length - 1)];
      if (next) { setSelectedDecisionId(next); decisionHeadings.current.get(next)?.focus(); }
      else { setSelectedDecisionId(null); inboxHeadingRef.current?.focus(); }
    }
    previousDecisionIds.current = decisionIds;
  });
  function moveDecision(direction: 'previous' | 'next', from = selectedDecisionId) {
    const target = inboxDecisionTarget(decisionIds, from, direction);
    if (!target) return;
    const heading = decisionHeadings.current.get(target);
    if (heading) { setSelectedDecisionId(target); heading.focus(); }
  }
  const inboxCounts = isInbox ? inboxFilterCounts(inboxItems, tasks, inboxSearch) : null;
  const inboxFiltered = inboxFilter !== 'all' || Boolean(inboxSearch.trim());
  const taskOptions = activityTaskOptions(timelineEvents, tasks);
  if (activityTaskId && !taskOptions.some(task => task.id === activityTaskId)) {
    taskOptions.push({ id: activityTaskId, title: tasks.find(task => task.id === activityTaskId)?.title ?? 'Selected task' });
  }
  const visibleEvents = filterActivity(timelineEvents, activityCategory, activityTaskId, activitySearch, tasks);
  const activityFiltered = activityCategory !== 'all' || Boolean(activityTaskId) || Boolean(activitySearch.trim());
  const [questionDrafts, setQuestionDrafts] = useState<Record<string, string>>({});
  const [questionFeedback, setQuestionFeedback] = useState<Record<string, { kind: 'status' | 'error'; message: string }>>({});
  const [busyQuestionId, setBusyQuestionId] = useState<string | null>(null);
  const [busyReceiptId, setBusyReceiptId] = useState<string | null>(null);
  const [receiptFeedback, setReceiptFeedback] = useState<Record<string, { message: string; error: boolean }>>({});
  const [cleanupTarget, setCleanupTarget] = useState<string | null>(null);
  const cleanupCancel = useRef<HTMLButtonElement>(null);
  const cleanupGroup = useRef<HTMLDivElement>(null);
  const cleanupOpenerId = useRef('');
  const restoreCleanupFocus = useRef(false);
  useLayoutEffect(() => {
    if (cleanupTarget) {
      if (!busyReceiptId && shouldRestoreConfirmationFocus(document.activeElement, null, cleanupGroup.current, document.body)) {
        cleanupCancel.current?.focus();
      }
      return;
    }
    if (restoreCleanupFocus.current) {
      restoreCleanupFocus.current = false;
      const trigger = document.getElementById(cleanupOpenerId.current);
      cleanupOpenerId.current = '';
      if (shouldRestoreConfirmationFocus(document.activeElement, trigger, cleanupGroup.current, document.body)) {
        (trigger ?? inboxHeadingRef.current)?.focus();
      }
    }
  }, [cleanupTarget, busyReceiptId]);
  function closeCleanup() {
    restoreCleanupFocus.current = true;
    setCleanupTarget(null);
  }
  async function cleanReceipt(itemId: string) {
    if (!onCleanNotificationReceipt || busyReceiptId) return;
    setBusyReceiptId(itemId);
    try {
      await onCleanNotificationReceipt(itemId);
      closeCleanup();
      setReceiptFeedback(current => ({ ...current, [itemId]: { message: 'Local receipt cleanup finished.', error: false } }));
    } catch {
      setReceiptFeedback(current => ({ ...current, [itemId]: { message: 'Cleanup could not be confirmed. Refresh the Inbox before retrying.', error: true } }));
    } finally { setBusyReceiptId(null); }
  }
  async function saveReceipt(itemId: string) {
    if (!onSaveNotificationReceipt || busyReceiptId) return;
    setBusyReceiptId(itemId);
    try {
      await onSaveNotificationReceipt(itemId);
      setReceiptFeedback(current => ({ ...current, [itemId]: { message: 'Local receipt saved.', error: false } }));
    } catch {
      setReceiptFeedback(current => ({ ...current, [itemId]: { message: 'Receipt could not be saved. Refresh the Inbox and retry if available.', error: true } }));
    } finally { setBusyReceiptId(null); }
  }
  const [busyContinueTaskId, setBusyContinueTaskId] = useState<string | null>(null);
  const [confirmDismissId, setConfirmDismissId] = useState<string | null>(null);
  const [inboxActionStatus, setInboxActionStatus] = useState('');
  const inboxHeadingRef = useRef<HTMLHeadingElement>(null);
  const dismissCancelRef = useRef<HTMLButtonElement>(null);
  const dismissTriggerId = useRef('');
  const previousActivitySequence = useRef<number | null>(null);
  const questionInputRef = useRef<HTMLTextAreaElement>(null);
  const focusedQuestionRef = useRef<string | null>(null);
  const revealedQuestionRef = useRef<string | null>(null);

  useEffect(() => {
    if (view !== 'inbox' || !focusedQuestionId) { revealedQuestionRef.current = null; return; }
    if (revealedQuestionRef.current === focusedQuestionId) return;
    revealedQuestionRef.current = focusedQuestionId;
    // A Home decision opens a specific question. Reveal it even when the user
    // previously filtered the Inbox, then let the focus effect select its input.
    const revealed = inboxFiltersForQuestionNavigation(inboxFilter, inboxSearch);
    setInboxFilter(revealed.filter);
    setInboxSearch(revealed.search);
  }, [focusedQuestionId, view, inboxFilter, inboxSearch]);

  useEffect(() => {
    if (!focusedQuestionId) { focusedQuestionRef.current = null; return; }
    if (view !== 'inbox' || focusedQuestionRef.current === focusedQuestionId || !questionInputRef.current) return;
    questionInputRef.current.focus();
    focusedQuestionRef.current = focusedQuestionId;
  }, [focusedQuestionId, view, inboxItems, inboxFilter, inboxSearch]);

  useEffect(() => {
    if (confirmDismissId) dismissCancelRef.current?.focus();
  }, [confirmDismissId]);

  useEffect(() => {
    const pending = pendingHistoryFocus.current;
    if (!pending) return;
    if (historyLoadingMore || historyLoading) return;
    if (historyPageCount <= pending.pageCount && !historyError && historyHasMore) return;
    pendingHistoryFocus.current = null;
    // Keep the user's focus if they moved elsewhere while the request was in flight.
    if (document.activeElement !== pending.trigger && document.activeElement !== document.body) return;
    if (historyError) {
      timelineHeadingRef.current?.focus();
      return;
    }
    const firstVisible = visibleEvents.find(event => event.sequence < pending.oldest);
    const heading = firstVisible
      ? timelineRef.current?.querySelector<HTMLElement>(`[data-sequence="${firstVisible.sequence}"] h3`) : null;
    (heading ?? timelineHeadingRef.current)?.focus();
  }, [visibleEvents, historyError, historyHasMore, historyLoading, historyLoadingMore, historyPageCount]);

  function finishInboxAction(message: string, initiatingElement: Element | null) {
    setInboxActionStatus(message);
    // The action can disappear when the refreshed Inbox arrives. Keep keyboard focus
    // in the workspace unless the user has already moved elsewhere.
    window.requestAnimationFrame(() => {
      if (document.activeElement === initiatingElement || document.activeElement === document.body) inboxHeadingRef.current?.focus();
    });
  }

  function restoreFailedActionFocus(initiatingElement: Element | null) {
    window.requestAnimationFrame(() => {
      if (initiatingElement instanceof HTMLElement && initiatingElement.isConnected &&
          shouldRestoreInboxFocus(document.activeElement, initiatingElement, document.body)) initiatingElement.focus();
    });
  }

  function loadHistoryFrom(trigger: HTMLButtonElement) {
    pendingHistoryFocus.current = { oldest: recentEvents.at(-1)?.sequence ?? Infinity,
      pageCount: historyPageCount, trigger };
    onLoadOlderActivity?.();
  }

  function cancelDismiss() {
    setConfirmDismissId(null);
    window.requestAnimationFrame(() => document.getElementById(dismissTriggerId.current)?.focus());
  }

  async function answerQuestion(event: FormEvent<HTMLFormElement>, item: ActivityInboxItem) {
    event.preventDefault();
    if (!onAnswerQuestion || busyQuestionId) return;
    const answer = (questionDrafts[item.id] ?? '').trim();
    if (!answer) {
      setQuestionFeedback(current => ({ ...current, [item.id]: { kind: 'error', message: 'Enter an answer before saving.' } }));
      return;
    }
    setBusyQuestionId(item.id);
    setInboxActionStatus('');
    const initiatingElement = document.activeElement;
    setQuestionFeedback(current => { const next = { ...current }; delete next[item.id]; return next; });
    try {
      const saved = await onAnswerQuestion(item.id, answer);
      if (!saved) throw new Error('Your answer could not be saved. Refresh the Inbox and try again.');
      setQuestionDrafts(current => { const next = { ...current }; delete next[item.id]; return next; });
      finishInboxAction('Your answer was saved. The task is queued for continuation.', initiatingElement);
    } catch (problem) {
      setQuestionFeedback(current => ({ ...current, [item.id]: { kind: 'error',
        message: problem instanceof Error ? problem.message : 'Your answer could not be saved. Try again.' } }));
      restoreFailedActionFocus(initiatingElement);
    } finally {
      setBusyQuestionId(null);
    }
  }

  async function dismissQuestion(item: ActivityInboxItem) {
    if (!onDismissQuestion || busyQuestionId) return;
    setBusyQuestionId(item.id);
    setInboxActionStatus('');
    const initiatingElement = document.activeElement;
    setQuestionFeedback(current => { const next = { ...current }; delete next[item.id]; return next; });
    try {
      const dismissed = await onDismissQuestion(item.id);
      if (!dismissed) throw new Error('This question could not be dismissed. Refresh the Inbox and try again.');
      setConfirmDismissId(null);
      finishInboxAction('Question dismissed. The task will stay stopped for your review.', initiatingElement);
    } catch (problem) {
      setQuestionFeedback(current => ({ ...current, [item.id]: { kind: 'error',
        message: problem instanceof Error ? problem.message : 'This question could not be dismissed. Try again.' } }));
      restoreFailedActionFocus(initiatingElement);
    } finally {
      setBusyQuestionId(null);
    }
  }

  async function continueQuestionTask(item: ActivityInboxItem) {
    if (!onContinueTask || !item.taskId || busyContinueTaskId) return;
    setBusyContinueTaskId(item.taskId);
    setInboxActionStatus('');
    const initiatingElement = document.activeElement;
    setQuestionFeedback(current => { const next = { ...current }; delete next[item.id]; return next; });
    try {
      const continued = await onContinueTask(item.taskId);
      if (!continued) throw new Error('The task could not be continued. Check its status and selected model.');
      finishInboxAction('The saved task continuation has started.', initiatingElement);
    } catch (problem) {
      setQuestionFeedback(current => ({ ...current, [item.id]: { kind: 'error',
        message: problem instanceof Error ? problem.message : 'The task could not be continued. Try again.' } }));
      restoreFailedActionFocus(initiatingElement);
    } finally {
      setBusyContinueTaskId(null);
    }
  }

  useEffect(() => {
    if (isLoading) return;
    const next = nextActivityAnnouncement(previousActivitySequence.current, recentEvents, visibleEvents,
      view === 'activity' && streamStatus === 'connected' && !pausedTimeline);
    previousActivitySequence.current = next.sequence;
    if (next.event) setActivityAnnouncement({ key: next.event.id, text: [activityEventLabel(next.event.type, next.event.payload),
      activityEventDescription(next.event, tasks)].filter(Boolean).join('. ') });
  }, [recentEvents, visibleEvents, tasks, streamStatus, view, pausedTimeline, isLoading]);

  return <section className="activity-center" aria-labelledby="activity-center-title">
    <header className="activity-center-header">
      <div>
        <p className="activity-eyebrow">PERSONAL AGENT · {isInbox ? 'INBOX' : 'ACTIVITY'}</p>
        <h1 id="activity-center-title">{isInbox ? 'Your inbox' : 'Your activity'}</h1>
        <p className="activity-intro">{isInbox
          ? 'Review decisions and updates that need your attention.'
          : 'A clear record of what ECHA is working on and what it has completed.'}</p>
      </div>
      <div className="activity-summary" aria-label="Current work summary">
        <span><strong>{openTasks.length}</strong> open {openTasks.length === 1 ? 'task' : 'tasks'}</span>
        <span><strong>{pendingReviews.length}</strong> awaiting {pendingReviews.length === 1 ? 'review' : 'reviews'}</span>
        {isInbox && <span><strong>{openQuestions.length}</strong> {openQuestions.length === 1 ? 'question needs' : 'questions need'} your answer</span>}
        {!isInbox && <span ref={streamStatusRef} tabIndex={-1} className={`activity-live-status ${streamStatus}`} role="status" aria-live="polite">
          <i aria-hidden="true" />{streamStatusLabels[streamStatus]}
        </span>}
      </div>
    </header>

    {!isInbox && streamStatus === 'offline' && <div className="activity-error" role="status">
      <span>Live updates stopped because access to this project could not be confirmed. Check your connection and project access, then retry.</span>
      {onRetryLiveUpdates && <button type="button" className="activity-secondary-button" onClick={() => {
        streamStatusRef.current?.focus(); onRetryLiveUpdates();
      }}>Retry live updates</button>}
    </div>}

    {!isInbox && <p className="sr-only" role="status" aria-live="polite" aria-atomic="true"><span key={activityAnnouncement.key}>{activityAnnouncement.text}</span></p>}

    {error && <div className="activity-error" role="alert"><span>{error}</span>
      {onRetry && <button type="button" className="activity-secondary-button" onClick={onRetry}>Try again</button>}
    </div>}
    {isLoading && <p className="activity-loading" role="status">Loading your latest activity…</p>}

    {isInbox ? <section className="activity-section" aria-labelledby="inbox-list-title">
      <div className="activity-section-heading"><div><p className="activity-eyebrow">APPROVALS &amp; UPDATES</p><h2 id="inbox-list-title" ref={inboxHeadingRef} tabIndex={-1}>Approvals and updates</h2></div>
        <span className="activity-count">{inboxItems.length}</span></div>
      <p className="activity-inbox-feedback" role="status" aria-live="polite" aria-atomic="true">{inboxActionStatus}</p>
      <fieldset className="activity-filters inbox-filters">
        <legend className="sr-only">Filter inbox</legend>
        <label>Search inbox<input ref={inboxSearchRef} type="search" value={inboxSearch} maxLength={200} placeholder="Search decisions or tasks"
          onChange={event => setInboxSearch(event.target.value)} /></label>
        <div className="inbox-filter-options" role="group" aria-label="Show inbox items">
          {inboxFilterOptions.map(({ value, label }) => <button key={value} type="button" aria-pressed={inboxFilter === value}
            onClick={() => setInboxFilter(value)}>{label} <span aria-label={`${inboxCounts?.[value] ?? 0} items`}>{inboxCounts?.[value] ?? 0}</span></button>)}
        </div>
        {inboxFiltered && <button type="button" className="activity-secondary-button" onClick={() => {
          setInboxFilter('all'); setInboxSearch(''); inboxSearchRef.current?.focus();
        }}>Clear inbox filters</button>}
        <p className="activity-filter-hint" role="status">Showing {visibleInbox.length} of {inboxItems.length} inbox items.</p>
      </fieldset>
      {!isLoading && !error && inboxItems.length === 0 && <p className="activity-empty">You’re all caught up. Pending decisions and recent agent updates will appear here.</p>}
      {!isLoading && !error && inboxFiltered && visibleInbox.length === 0 && inboxItems.length > 0 && <p className="activity-empty">No inbox items match these filters.</p>}
      {decisionIds.length > 0 && <nav className="inbox-decision-navigation" aria-label="Pending decision navigation">
        <p>{decisionIds.includes(selectedDecisionId ?? '') ? `Decision ${decisionIds.indexOf(selectedDecisionId!) + 1} of ${decisionIds.length}` : `${decisionIds.length} pending decisions in this view`}</p>
        <button type="button" className="activity-secondary-button" disabled={!inboxDecisionTarget(decisionIds, selectedDecisionId, 'previous')}
          onClick={() => moveDecision('previous')}>Previous decision</button>
        <button type="button" className="activity-secondary-button" disabled={!inboxDecisionTarget(decisionIds, selectedDecisionId, 'next')}
          onClick={() => moveDecision('next')}>Next decision</button>
        <span className="inbox-decision-hint">On a decision heading, use Alt + Page Up or Page Down to move between decisions.</span>
      </nav>}
      <ul className="activity-inbox-list">{visibleInbox.map(item => {
        const approval = item.state === 'pending';
        const report = item.kind === 'verified-report';
        const notification = item.kind === 'personal-agent-notification';
        const question = item.kind === 'agent-question';
        const questionOpen = question && item.state === 'open';
        const questionAnswered = question && item.state === 'answered';
        const questionDismissed = question && item.state === 'dismissed';
        const answerInputId = 'inbox-question-answer-' + item.id.replace(/[^A-Za-z0-9_-]/gu, '-');
        const feedback = questionFeedback[item.id];
        const itemBusy = busyQuestionId === item.id;
        const anyQuestionBusy = busyQuestionId !== null;
        const taskBusy = Boolean(item.taskId && busyContinueTaskId === item.taskId);
        const linkedTask = item.taskId ? tasks.find(task => task.id === item.taskId) : undefined;
        const taskQueued = (linkedTask?.status ?? linkedTask?.state) === 'queued';
        return <li className="activity-inbox-card" key={item.id}>
          <div className={'activity-marker' + (approval || questionOpen ? ' approval' : '')} aria-hidden="true">{approval || questionOpen ? '!' : report ? '✓' : '•'}</div>
          <div className="activity-card-copy"><div className="activity-card-title-row"><h3 tabIndex={approval || questionOpen ? -1 : undefined}
            ref={node => {
              if (node) decisionHeadings.current.set(item.id, node);
              else {
                if (decisionHeadings.current.get(item.id) === document.activeElement) removedFocusedDecision.current = item.id;
                decisionHeadings.current.delete(item.id);
              }
            }}
            onFocus={() => { if (approval || questionOpen) setSelectedDecisionId(item.id); }}
            onKeyDown={event => {
              if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !decisionIds.includes(item.id) || !['PageUp', 'PageDown'].includes(event.key)) return;
              const direction = event.key === 'PageUp' ? 'previous' : 'next';
              if (inboxDecisionTarget(decisionIds, item.id, direction)) { event.preventDefault(); moveDecision(direction, item.id); }
            }}>{item.title}</h3>
            <span className={'activity-badge ' + (approval || questionOpen ? 'approval-badge' : questionAnswered ? 'question-answered-badge' :
              questionDismissed ? 'question-dismissed-badge' : report ? 'report-badge' : 'notification-badge')}>
              {approval ? 'Needs review' : questionOpen ? 'Needs your answer' : questionAnswered ? 'Answered' : questionDismissed ? 'Dismissed' :
                report ? 'Completed report' : notification ? 'Agent update' : ''}</span></div>
            {item.description && <p>{item.description}</p>}
            {question && item.question && <p className="activity-question-copy" id={answerInputId + '-question'}>{item.question}</p>}
            {questionAnswered && item.answer && <div className="activity-question-answer">
              <strong>Your answer</strong><p>{item.answer}</p>
              {item.answeredAt && <time dateTime={item.answeredAt}>Answered {timeLabel(item.answeredAt)}</time>}
            </div>}
            {questionDismissed && <p className="activity-question-state" role="status">This question was dismissed. The task remains stopped until you choose another task action.</p>}
            {notification && item.localReceiptState && <div>
              <p>Local receipt · {({ available: 'Optional', delivered: 'Saved', pending: 'Pending recovery', conflict: 'Conflicting file requires review',
                cleaned: 'Removed', 'cleanup-pending': 'Cleanup pending', 'cleanup-conflict': 'Cleanup conflict requires review' })[item.localReceiptState]}</p>
              {(item.localReceiptState === 'available' || item.localReceiptState === 'pending') && onSaveNotificationReceipt && <>
                <p>Save notification identifiers and time to ECHA’s private local receipt folder. Task text is excluded.</p>
                <button type="button" className="activity-secondary-button" disabled={!!busyReceiptId}
                  onClick={() => void saveReceipt(item.id)}>{busyReceiptId === item.id ? 'Saving…' : item.localReceiptState === 'pending' ? 'Retry local receipt' : 'Save local receipt'}</button>
              </>}
              {(item.localReceiptState === 'delivered' || item.localReceiptState === 'pending' || item.localReceiptState === 'conflict' ||
                item.localReceiptState === 'cleanup-pending' || item.localReceiptState === 'cleanup-conflict') && onCleanNotificationReceipt && <>
                {cleanupTarget !== item.id ? <button type="button" id={'receipt-cleanup-' + item.id.replace(/[^A-Za-z0-9_-]/gu, '-')} className="activity-secondary-button" disabled={!!busyReceiptId}
                  aria-label={`Remove local receipt: ${item.title}`} onClick={event => { cleanupOpenerId.current = event.currentTarget.id; setCleanupTarget(item.id); }}>Remove local receipt</button> : <div ref={cleanupGroup} role="group" aria-label="Confirm local receipt removal"
                    onKeyDown={event => { if (event.key === 'Escape' && !busyReceiptId) { event.preventDefault(); event.stopPropagation(); closeCleanup(); } }}>
                    <p>Remove this managed receipt? Changed files will be preserved.</p>
                    <button type="button" ref={cleanupCancel} className="activity-secondary-button" disabled={!!busyReceiptId} onClick={closeCleanup}>Cancel</button>{' '}
                    <button type="button" className="activity-secondary-button" disabled={!!busyReceiptId} onClick={() => void cleanReceipt(item.id)}>Confirm removal</button>
                  </div>}
              </>}
              {receiptFeedback[item.id] && <p role={receiptFeedback[item.id]!.error ? 'alert' : 'status'}>{receiptFeedback[item.id]!.message}</p>}
            </div>}
            {questionOpen && onAnswerQuestion && <form className="activity-question-form" aria-label={`Answer: ${item.title}`} onSubmit={event => void answerQuestion(event, item)}>
              <label htmlFor={answerInputId}>Your answer</label>
              <textarea id={answerInputId} ref={item.id === focusedQuestionId ? questionInputRef : undefined} value={questionDrafts[item.id] ?? ''} maxLength={4000} rows={3} required
                aria-describedby={(item.question ? answerInputId + '-question ' : '') + answerInputId + '-hint' + (feedback?.kind === 'error' ? ' ' + answerInputId + '-error' : '')}
                disabled={anyQuestionBusy} onChange={event => setQuestionDrafts(current => ({ ...current, [item.id]: event.target.value }))} />
              <p className="activity-question-hint" id={answerInputId + '-hint'}>
                Saving your answer returns this task to the queue. Continuing it is a separate action.
              </p>
              {feedback?.kind === 'error' && <p className="activity-question-error" id={answerInputId + '-error'} role="alert">{feedback.message}</p>}
              <div className="activity-question-actions">
                <button type="submit" className="activity-primary-button" aria-label={`Save answer: ${item.title}`} disabled={anyQuestionBusy || !(questionDrafts[item.id] ?? '').trim()}>
                  {itemBusy ? 'Saving…' : 'Save answer'}
                </button>
                {onDismissQuestion && confirmDismissId !== item.id && <button type="button" id={answerInputId + '-dismiss'} className="activity-secondary-button" disabled={anyQuestionBusy}
                  aria-label={`Dismiss question: ${item.title}`} onClick={() => { dismissTriggerId.current = answerInputId + '-dismiss'; setConfirmDismissId(item.id); }}>Dismiss question</button>}
              </div>
              {onDismissQuestion && confirmDismissId === item.id && <div className="activity-dismiss-confirm" role="group" aria-label="Confirm question dismissal"
                onKeyDown={event => { if (event.key === 'Escape' && !anyQuestionBusy) { event.preventDefault(); cancelDismiss(); } }}>
                <p>Dismiss this question? The task will stay stopped for your review.</p>
                <div className="activity-question-actions">
                  <button type="button" ref={dismissCancelRef} className="activity-secondary-button" disabled={anyQuestionBusy} onClick={cancelDismiss}>Cancel</button>
                  <button type="button" className="activity-secondary-button" disabled={anyQuestionBusy} onClick={() => void dismissQuestion(item)}>
                    {itemBusy ? 'Dismissing…' : 'Confirm dismissal'}</button>
                </div>
              </div>}
              {feedback?.kind === 'status' && <p className="activity-question-status" role="status">{feedback.message}</p>}
            </form>}
            {questionAnswered && feedback?.kind === 'error' && <p className="activity-question-error" role="alert">{feedback.message}</p>}
            {questionAnswered && feedback?.kind === 'status' && <p className="activity-question-status" role="status">{feedback.message}</p>}
            <time dateTime={item.createdAt}>{timeLabel(item.createdAt)}</time>
          </div>
          {approval && onReviewApproval && <button type="button" className="activity-primary-button" aria-label={`Review: ${item.title}`} onClick={() => onReviewApproval(item.id)}>Review</button>}
          {questionAnswered && onContinueTask && item.taskId && taskQueued && <button type="button" className="activity-primary-button"
            aria-label={continueTaskAccessibleName(item.title)} disabled={taskBusy} onClick={() => void continueQuestionTask(item)}>{taskBusy ? 'Starting…' : 'Continue task'}</button>}
          {!approval && item.taskId && onTaskSelect && <button type="button" className="activity-event-link"
            data-task-id={item.taskId} aria-label={'Open task: ' + item.title} onClick={() => onTaskSelect(item.taskId!)}>Open task</button>}
        </li>;
      })}</ul>
    </section> : <>
      <ActivityCurrentWork tasks={tasks} events={recentEvents} streamStatus={streamStatus} onTaskSelect={onTaskSelect}
        onTaskActivity={showTaskActivity} loading={taskStatesLoading} error={taskStatesError} />
      <ActivityDecisions items={inboxItems} tasks={tasks} events={recentEvents} onReview={onReviewApproval} onAnswerQuestion={onOpenQuestion} />
      <ActivitySpecialists runs={agentRuns} events={recentEvents} tasks={tasks} truncated={agentRunsTruncated} loading={agentRunsLoading}
        loadingMore={agentRunsLoadingMore} onLoadMore={onLoadMoreAgentRuns} error={agentRunsError} onRetry={onRetryAgentRuns} onTaskSelect={onTaskSelect} />
      <div className="activity-columns">
      <section className="activity-section activity-feed-section" aria-labelledby="event-list-title">
        <div className="activity-section-heading"><div><p className="activity-eyebrow">LATEST UPDATES</p><h2 id="event-list-title" ref={timelineHeadingRef} tabIndex={-1}>Activity timeline</h2></div>
          <span aria-label={`${visibleEvents.length} displayed updates`} className="activity-count">{visibleEvents.length}</span></div>
        <div className="activity-timeline-controls">
          <button type="button" className="activity-secondary-button" onClick={() => {
            if (pausedTimeline) {
              setPausedTimeline(null); setActivityAnnouncement({ key: 'resumed', text: 'Activity timeline resumed.' });
            }
            else { setPausedTimeline(pauseActivityTimeline(recentEvents)); setActivityAnnouncement({ key: 'paused', text: 'Activity timeline paused.' }); }
          }}>{pausedTimeline ? 'Resume timeline updates' : 'Pause timeline updates'}</button>
          {pausedTimeline && <span role="status">Timeline paused. {pendingTimelineCount} newer loaded {pendingTimelineCount === 1 ? 'update' : 'updates'}. Current work continues updating.</span>}
        </div>
        <fieldset className="activity-filters">
          <legend className="sr-only">Filter activity timeline</legend>
          <label className="activity-search">Search updates
            <input ref={activitySearchRef} type="search" value={activitySearch} maxLength={200} placeholder="Search updates or task names"
              onChange={event => setActivitySearch(event.target.value)} />
          </label>
          <label>Update type
            <select value={activityCategory} onChange={event => setActivityCategory(event.target.value as ActivityCategory)}>
              {activityCategories.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>Task
            <select value={activityTaskId} onChange={event => setActivityTaskId(event.target.value)}>
              <option value="">All tasks</option>
              {taskOptions.map(task => <option key={task.id} value={task.id}>{task.title}</option>)}
            </select>
          </label>
          {activityFiltered && <button type="button" className="activity-secondary-button" onClick={() => {
            setActivityCategory('all'); setActivityTaskId(''); setActivitySearch(''); activitySearchRef.current?.focus();
          }}>Clear filters</button>}
          <p className="activity-filter-hint" role="status">{activityFiltered
            ? `Showing ${visibleEvents.length} of ${timelineEvents.length} loaded updates.${historyHasMore && !pausedTimeline ? ' Load older activity to search earlier updates.' : ''}`
            : 'Filters apply to loaded activity.'}</p>
        </fieldset>
        {!isLoading && !error && timelineEvents.length === 0 && <p className="activity-empty">Your activity will appear here as ECHA works on tasks.</p>}
        {activityFiltered && visibleEvents.length === 0 && !isLoading && !error && <p className="activity-empty">No loaded updates match these filters.</p>}
        <ol className="activity-event-list" ref={timelineRef} data-history-pages={historyPageCount}>{visibleEvents.map(event => {
          const taskId = activityEventTaskId(event);
          const artifactId = activityEventArtifactId(event);
          const artifact = artifactId ? artifacts.find(item => item.id === artifactId) : undefined;
          const description = activityEventDescription(event, tasks);
          return <li className="activity-event" key={event.id} data-sequence={event.sequence} data-task-id={taskId ?? undefined}>
            <span className="activity-marker" aria-hidden="true">·</span>
            <div className="activity-card-copy"><h3 tabIndex={-1}>{activityEventLabel(event.type, event.payload)}</h3>
              {description && <p>{description}</p>}
              <time dateTime={event.createdAt}>{timeLabel(event.createdAt)}</time>
              {taskId && onTaskSelect && <button type="button" className="activity-event-link"
                aria-label={`Open task: ${tasks.find(task => task.id === taskId)?.title ?? `Task ${taskId.slice(0, 8)}`}`}
                onClick={() => onTaskSelect(taskId)}>Open task</button>}
              {artifact && onArtifactSelect && <button type="button" className="activity-event-link"
                aria-label={`Open artifact: ${artifact.name}`} onClick={() => onArtifactSelect(artifact.id)}>Open artifact</button>}
            </div>
          </li>;
        })}</ol>
        {!pausedTimeline && historyError && <div className="activity-history-error" role="alert">
          <span>Older activity could not be loaded. Your latest updates are still available. {historyError}</span>
          {onLoadOlderActivity && <button type="button" className="activity-secondary-button" disabled={historyLoadingMore}
            onClick={event => loadHistoryFrom(event.currentTarget)}>{historyLoadingMore ? 'Retrying…' : 'Retry history'}</button>}
        </div>}
        {!pausedTimeline && !historyError && historyLoading && <p className="activity-loading" role="status">Loading activity history…</p>}
        {!pausedTimeline && !historyError && !historyLoading && historyHasMore && onLoadOlderActivity && <button type="button" className="activity-load-older-button"
          disabled={historyLoadingMore} onClick={event => loadHistoryFrom(event.currentTarget)}>
          {historyLoadingMore ? 'Loading older activity…' : 'Load older activity'}
        </button>}
        {!pausedTimeline && !historyError && !historyLoading && !historyHasMore && timelineEvents.length > 0 && <p className="activity-history-end" role="status">
          You’re all caught up. This project has no older activity to load.
        </p>}
      </section>
      <section className="activity-section" aria-labelledby="open-tasks-title">
        <div className="activity-section-heading"><div><p className="activity-eyebrow">OPEN WORK</p><h2 id="open-tasks-title">Open tasks</h2></div>
          <span className="activity-count">{openTasks.length}</span></div>
        {!isLoading && !error && openTasks.length === 0 && <p className="activity-empty">No open tasks right now.</p>}
        <ul className="activity-task-list">{openTasks.map(task => <li key={task.id}>
          <button type="button" onClick={() => onTaskSelect?.(task.id)} disabled={!onTaskSelect}>
            <span className="activity-task-status"><span aria-hidden="true" />{stateLabel(task)}</span>
            {task.agentName && <span className="activity-agent-name">{task.agentName}</span>}
            <strong>{task.title}</strong><time dateTime={task.updatedAt}>Updated {timeLabel(task.updatedAt)}</time>
          </button>
        </li>)}</ul>
        <p className="activity-approval-note">Only unresolved review items returned by the project Inbox are shown here.</p>
      </section>
      </div>
    </>}
  </section>;
}
