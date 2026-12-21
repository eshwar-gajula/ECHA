import type { PersonalAgentDaemonStatus, PersonalAgentTaskActivity } from '../api';

/** Presence is based on project-scoped activity and the actual daemon lease. */
export function personalAgentPresence(projectId: string | null, agents: number, activity: readonly PersonalAgentTaskActivity[],
  daemon: PersonalAgentDaemonStatus | undefined, loading: boolean, error: boolean) {
  if (!projectId) return { label: 'Choose a project', working: false };
  if (error) return { label: 'Activity unavailable', working: false };
  if (loading) return { label: 'Loading agent activity', working: false };
  const running = activity.filter(item => item.state === 'running');
  const active = daemon?.running && daemon.activeProjectId === projectId && daemon.activeTaskId
    ? running.find(item => item.taskId === daemon.activeTaskId) : undefined;
  if (active) return { label: `${active.agentName} is working`, working: true };
  if (running.length) return { label: `${running.length} ${running.length === 1 ? 'task running' : 'tasks running'}`, working: true };
  return { label: `${agents} ${agents === 1 ? 'personal agent' : 'personal agents'} in this project`, working: false };
}
