import { useLayoutEffect, useRef, useState } from 'react';
import type { ActivityEvent, ActivityInboxItem, ActivityTask } from './activity-center';
import { activityEventDescription, activityEventLabel, activityEventTaskId } from './activity-events';

/** The project Inbox is authoritative for pending decisions. Timeline events
 * provide context only and never create an approval action. */
export function activityDecisions(items: readonly ActivityInboxItem[]) {
  return items.filter(item => item.state === 'pending' || (item.kind === 'agent-question' && item.state === 'open')).sort((a, b) =>
    (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
}

export const INITIAL_ACTIVITY_DECISIONS = 5;

export function ActivityDecisions({ items, tasks, events, onReview, onAnswerQuestion }: {
  items: readonly ActivityInboxItem[]; tasks: readonly ActivityTask[]; events: readonly ActivityEvent[];
  onReview?: (id: string) => void;
  onAnswerQuestion?: (id: string) => void;
}) {
  const decisions = activityDecisions(items);
  const [expanded, setExpanded] = useState(false);
  const nextHeading = useRef<HTMLHeadingElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const focusTarget = useRef<'next' | 'toggle' | null>(null);
  useLayoutEffect(() => {
    const target = focusTarget.current; focusTarget.current = null;
    if (target === 'next') nextHeading.current?.focus();
    if (target === 'toggle') toggle.current?.focus();
  }, [expanded]);
  const visible = expanded ? decisions : decisions.slice(0, INITIAL_ACTIVITY_DECISIONS);
  if (!decisions.length) return null;
  return <section className="activity-section activity-decisions" aria-labelledby="activity-decisions-title">
    <div className="activity-section-heading"><div><p className="activity-eyebrow">YOUR ATTENTION</p>
      <h2 id="activity-decisions-title">Needs your decision</h2></div>
      <span className="activity-count">{decisions.length}</span></div>
    <ul className="activity-inbox-list" id="activity-decision-list">{visible.map((item, index) => {
      const task = tasks.find(candidate => candidate.id === item.taskId);
      const latest = events.filter(event => activityEventTaskId(event) === item.taskId && !!item.taskId)
        .reduce<ActivityEvent | undefined>((previous, event) => !previous || event.sequence > previous.sequence ? event : previous, undefined);
      const update = latest ? activityEventDescription(latest, tasks) ?? activityEventLabel(latest.type, latest.payload) : null;
      const question = item.kind === 'agent-question' && item.state === 'open';
      return <li className="activity-inbox-card" key={item.id}>
        <div className="activity-marker approval" aria-hidden="true">!</div>
        <div className="activity-card-copy">
          <div className="activity-card-title-row"><h3 ref={index === INITIAL_ACTIVITY_DECISIONS ? nextHeading : undefined} tabIndex={index === INITIAL_ACTIVITY_DECISIONS ? -1 : undefined}>{item.title}</h3><span className="activity-badge">{question ? 'Needs your answer' : 'Needs review'}</span></div>
          {item.description && <p>{item.description}</p>}
          {question && item.question && item.question !== item.description && <p>{item.question}</p>}
          {task && <p>Task · {task.title}</p>}
          {update && <p>Latest task update · {update}</p>}
        </div>
        {question && onAnswerQuestion && item.actionable !== false && <button type="button" className="activity-primary-button"
          aria-label={`Answer question: ${item.title}`} onClick={() => onAnswerQuestion(item.id)}>Answer question</button>}
        {!question && onReview && item.actionable !== false && <button type="button" className="activity-primary-button"
          aria-label={`Review: ${item.title}`} onClick={() => onReview(item.id)}>Review</button>}
      </li>;
    })}</ul>
    {decisions.length > INITIAL_ACTIVITY_DECISIONS && <button ref={toggle} type="button" className="activity-secondary-button"
      aria-expanded={expanded} aria-controls="activity-decision-list" onClick={() => {
        focusTarget.current = expanded ? 'toggle' : 'next'; setExpanded(!expanded);
      }}>{expanded ? 'Show fewer decisions' : `Show all ${decisions.length} decisions`}</button>}
  </section>;
}
