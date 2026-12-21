import type { ActivityEvent, ActivityTask } from './activity-center';
import { activityEventDescription, activityEventLabel, activityEventTaskId } from './activity-events';

export const activityCategories = [
  ['all', 'All activity'], ['tasks', 'Tasks'], ['agents', 'Agents'], ['tools', 'Tools'],
  ['browser', 'Browser'], ['workspace', 'Workspace'], ['terminal', 'Terminal'],
  ['approvals', 'Approvals'], ['knowledge', 'Knowledge and memory'], ['integrations', 'Apps and plugins'],
  ['conversations', 'Conversations'], ['desktop', 'Desktop'], ['artifacts', 'Artifacts'], ['remote', 'Remote work'], ['other', 'Other updates']
] as const;
export type ActivityCategory = typeof activityCategories[number][0];

export function activityCategory(type: string): Exclude<ActivityCategory, 'all'> {
  const prefix = type.split('.')[0];
  switch (prefix) {
    case 'task': return 'tasks';
    case 'agent': case 'personal-agent': return 'agents';
    case 'tool': case 'mcp': return 'tools';
    case 'browser': return 'browser';
    case 'workspace': case 'patch': return 'workspace';
    case 'terminal': return 'terminal';
    case 'approval': return 'approvals';
    case 'knowledge': case 'memory': case 'research': return 'knowledge';
    case 'plugin': case 'connector': return 'integrations';
    case 'conversation': case 'message': return 'conversations';
    case 'computer': return 'desktop';
    case 'artifact': case 'image-asset': return 'artifacts';
    case 'remote': return 'remote';
    default: return 'other';
  }
}

/** Filter the loaded timeline only. Unknown payload fields never supply task links. */
export function filterActivity(events: readonly ActivityEvent[], category: ActivityCategory, taskId: string,
  query = '', tasks: readonly ActivityTask[] = []): ActivityEvent[] {
  const search = query.trim().toLowerCase();
  const titles = new Map(tasks.map(task => [task.id, task.title]));
  return events.filter(event => (category === 'all' || activityCategory(event.type) === category) &&
    (!taskId || activityEventTaskId(event) === taskId) && (!search || [
      activityEventLabel(event.type, event.payload), activityEventDescription(event, tasks),
      titles.get(activityEventTaskId(event) ?? '')
    ].some(text => text?.toLowerCase().includes(search))));
}

export function activityTaskOptions(events: readonly ActivityEvent[], tasks: readonly ActivityTask[]): Array<{ id: string; title: string }> {
  const titles = new Map(tasks.map(task => [task.id, task.title]));
  const ids = new Set(events.map(activityEventTaskId).filter((id): id is string => id !== null));
  return [...ids].map(id => ({ id, title: titles.get(id) || `Task ${id.slice(0, 8)}` }));
}
