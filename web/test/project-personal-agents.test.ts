import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApi, type PersonalAgent } from '../src/api';
import { queryKeys } from '../src/query';
import { ProjectPersonalAgents, projectOwnedAgents } from '../src/ui/project-personal-agents';

function agent(id: string, projectId: string, state: PersonalAgent['state'] = 'active'): PersonalAgent {
  return { id, projectId, name: `Agent ${id}`, goal: 'private goal', personality: '', instructions: '', privacy: 'local-only', state,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
}

test('project agent projection excludes foreign records', () => {
  assert.deepEqual(projectOwnedAgents([agent('a', 'one'), agent('b', 'two')], 'one').map(item => item.id), ['a']);
});

test('project agent panel renders scoped navigation and omits profile bodies and archived entries', () => {
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  query.setQueryData(queryKeys.personalAgents('one'), [agent('a', 'one'), agent('b', 'two'), agent('c', 'one', 'archived'), agent('d', 'one', 'paused')]);
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: query, children:
    createElement(ProjectPersonalAgents, { client: createApi('fixture'), projectId: 'one', onSelectAgent() {}, onBrowseAgents() {} }) }));
  assert.match(html, /Open personal agent: Agent a/u);
  assert.match(html, /Open personal agent: Agent d/u);
  assert.match(html, /Browse all agents/u);
  assert.doesNotMatch(html, /Agent b|Agent c|private goal/u);
  query.clear();
});

test('disconnected panel exposes a status without navigation to nonexistent data', () => {
  const query = new QueryClient();
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: query, children:
    createElement(ProjectPersonalAgents, { client: null, projectId: 'one', onSelectAgent() {}, onBrowseAgents() {} }) }));
  assert.match(html, /Connect to ECHA/u);
  assert.doesNotMatch(html, /Browse all agents/u);
  query.clear();
});
