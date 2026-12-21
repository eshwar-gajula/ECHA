import type { ActivityInboxItem } from './activity-center';
import { needsInboxAttention } from './inbox-filters';

/** Only unresolved decisions count as Inbox attention. Timeline entries are not unread messages. */
export function inboxAttentionCount(items: readonly ActivityInboxItem[]): number {
  return items.filter(needsInboxAttention).length;
}

export function navigationCountLabel(count: number): string {
  return count > 99 ? '99+' : String(count);
}

export function inboxAttentionLabel(count: number): string {
  return `${count} ${count === 1 ? 'item needs' : 'items need'} attention`;
}
