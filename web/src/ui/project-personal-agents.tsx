import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Bot } from 'lucide-react';
import { personalAgentsQueryOptions } from '../query';
import type { createApi, PersonalAgent } from '../api';
import { Button } from './button';

type Props = {
  client: ReturnType<typeof createApi> | null;
  projectId: string;
  disabled?: boolean;
  onSelectAgent(agentId: string): void;
  onBrowseAgents(): void;
};

/** Fail closed if a response contains a record from another project. */
export function projectOwnedAgents(agents: readonly PersonalAgent[], projectId: string): PersonalAgent[] {
  return agents.filter(agent => agent.projectId === projectId);
}

/** Selected-project navigation to existing personal-agent profiles. */
export function ProjectPersonalAgents({ client, projectId, disabled = false, onSelectAgent, onBrowseAgents }: Props) {
  const query = useQuery(personalAgentsQueryOptions(client, projectId));
  const agents = projectOwnedAgents(query.data ?? [], projectId).filter(agent => agent.state !== 'archived');
  return <section className="project-content-panel" aria-labelledby="project-personal-agents-title" data-project-id={projectId}>
    <header className="project-content-heading"><Bot aria-hidden="true" /><h4 id="project-personal-agents-title">Personal agents</h4>
      <span>{query.isPending ? '…' : query.isError ? 'Unavailable' : agents.length}</span></header>
    {!client ? <p className="project-content-state" role="status">Connect to ECHA to load project agents.</p>
      : query.isPending ? <p className="project-content-state" role="status">Loading project agents…</p>
      : query.isError ? <div className="project-content-error"><p role="alert">Could not load this project’s agents.</p>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}>Try again</Button></div>
      : agents.length === 0 ? <p className="project-content-state" role="status">No active or paused agents in this project.</p>
      : <ul className="project-content-list">{agents.slice(0, 6).map(agent => <li key={agent.id}>
        <button type="button" className="project-content-row" aria-label={`Open personal agent: ${agent.name}`}
          onClick={() => onSelectAgent(agent.id)} disabled={disabled}>
          <span><strong>{agent.name}</strong><small>{agent.state} · {agent.privacy === 'local-only' ? 'Local only' : 'Cloud-assisted'}</small></span>
          <ChevronRight aria-hidden="true" />
        </button>
      </li>)}</ul>}
    {client && !query.isPending && !query.isError && <Button variant="outline" size="sm" className="project-contents-action"
      onClick={onBrowseAgents} disabled={disabled}>Browse all agents</Button>}
  </section>;
}
