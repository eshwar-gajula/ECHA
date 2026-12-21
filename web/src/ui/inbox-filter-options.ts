import type { ActivityInboxItem, ActivityTask } from './activity-center';
import { filterInboxItems, type InboxFilter } from './inbox-filters';

export const inboxFilterOptions: readonly { value: InboxFilter; label: string }[] = [
  { value: 'all', label: 'All items' },
  { value: 'attention', label: 'Needs your attention' },
  { value: 'answered', label: 'Answered questions' },
  { value: 'updates', label: 'Other updates' }
];

/** Counts follow the current search so each filter previews its actual results. */
export function inboxFilterCounts(items: readonly ActivityInboxItem[], tasks: readonly ActivityTask[], search: string) {
  return Object.fromEntries(inboxFilterOptions.map(({ value }) => [value, filterInboxItems(items, tasks, value, search).length])) as Record<InboxFilter, number>;
}
