import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PersonalAgentTriggerHistory } from '../src/ui/personal-agent-trigger-history.js';

test('trigger history is a lazy disclosure scoped to the selected trigger', () => {
  const client = new QueryClient();
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client, children:
    createElement(PersonalAgentTriggerHistory, { client: null, projectId: 'project', agentId: 'agent', triggerId: 'trigger' }) }));
  assert.match(html, /<summary>Trigger history<\/summary>/u);
  assert.match(html, /source task and follow-up/u);
  assert.doesNotMatch(html, /No visible trigger events/u);
  client.clear();
});
