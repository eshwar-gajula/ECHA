import type { ActivityInboxItem, ActivityTask } from './activity-center';

export type InboxFilter = 'all' | 'attention' | 'answered' | 'updates';

/** An explicit navigation target should be revealed before attempting to focus it. */
export function inboxFiltersForQuestionNavigation(filter: InboxFilter, search: string): { filter: InboxFilter; search: string } {
  return filter === 'all' && !search ? { filter, search } : { filter: 'all', search: '' };
}

export function needsInboxAttention(item: ActivityInboxItem): boolean {
  return item.state === 'pending' || (item.kind === 'agent-question' && item.state === 'open');
}

/** Search only text already shown in the inbox. Keep decisions at the top of the list. */
export function filterInboxItems(items: readonly ActivityInboxItem[], tasks: readonly ActivityTask[],
  filter: InboxFilter, query: string): ActivityInboxItem[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  const taskTitles = new Map(tasks.map(task => [task.id, task.title]));
  return items.filter(item => {
    if (filter === 'attention' && !needsInboxAttention(item)) return false;
    if (filter === 'answered' && !(item.kind === 'agent-question' && item.state === 'answered')) return false;
    if (filter === 'updates' && (needsInboxAttention(item) || (item.kind === 'agent-question' && item.state === 'answered'))) return false;
    const text = [item.title, item.description, item.question, item.taskId ? taskTitles.get(item.taskId) : '']
      .filter(Boolean).join(' ').toLocaleLowerCase();
    return terms.every(term => text.includes(term));
  }).sort((a, b) => Number(needsInboxAttention(b)) - Number(needsInboxAttention(a)) ||
    (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
}
