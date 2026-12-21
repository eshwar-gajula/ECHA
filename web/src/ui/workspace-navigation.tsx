import { Activity, Bot, Brain, Code2, FileText, FolderKanban, Home, Inbox, ListTodo, MessageSquare, Plug, Settings } from 'lucide-react';
import type { PrimaryView } from '../workspace-navigation-store';
import { inboxAttentionLabel, navigationCountLabel } from './workspace-navigation-counts';

export const workspaceNavigation = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'activity', label: 'Activity', icon: Activity },
  { id: 'tasks', label: 'Tasks', icon: ListTodo },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'memory', label: 'Memory', icon: Brain },
  { id: 'apps', label: 'Connected Apps', icon: Plug },
  { id: 'inbox', label: 'Inbox', icon: Inbox }
] as const;

const toolsNavigation = [
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'developer', label: 'Developer', icon: Code2 },
  { id: 'artifacts', label: 'Artifacts', icon: FileText },
  { id: 'settings', label: 'Settings', icon: Settings }
] as const;

/** Shared navigation for the personal workspace and the engineering tools. */
export function WorkspaceNavigation({ view, disabled, attentionCount, agentPresence, onNavigate }: {
  view: PrimaryView; disabled: boolean; attentionCount: number;
  agentPresence: { label: string; working: boolean }; onNavigate: (view: PrimaryView) => void;
}) {
  const item = ({ id, label, icon: Icon }: { id: PrimaryView; label: string; icon: typeof Home }) =>
    <button id={`workspace-${id}`} key={id} className={`primary-nav-item${view === id ? ' selected' : ''}`} type="button"
      aria-current={view === id ? 'page' : undefined}
      aria-label={id === 'inbox' && attentionCount > 0 ? `${label}, ${inboxAttentionLabel(attentionCount)}` : label}
      onClick={() => onNavigate(id)} disabled={disabled}>
      <Icon aria-hidden="true" /><span>{label}</span>
      {id === 'inbox' && attentionCount > 0 && <small aria-label={inboxAttentionLabel(attentionCount)}>{navigationCountLabel(attentionCount)}</small>}
    </button>;
  return <nav className="primary-navigation" aria-label="Main workspace">
    <p className="primary-navigation-label">WORKSPACE</p>
    {workspaceNavigation.map(item)}
    <p className="primary-navigation-label agent-navigation-label">PERSONAL AGENT</p>
    <button id="workspace-agents" className={`agent-presence${view === 'agents' ? ' selected' : ''}`} type="button"
      aria-current={view === 'agents' ? 'page' : undefined} aria-label="ECHA Agent" aria-describedby="workspace-agent-status"
      onClick={() => onNavigate('agents')} disabled={disabled}>
      <span className="agent-presence-mark" aria-hidden="true"><Bot /></span>
      <span className="agent-presence-copy"><strong>ECHA Agent</strong><small id="workspace-agent-status">{agentPresence.label}</small></span>
      {agentPresence.working && <i className="agent-presence-working" role="img" aria-label="Agent working" />}
      <span className="agent-presence-arrow" aria-hidden="true">›</span>
    </button>
    <p className="primary-navigation-label agent-navigation-label">TOOLS</p>
    {toolsNavigation.map(item)}
  </nav>;
}
