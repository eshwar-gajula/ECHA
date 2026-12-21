import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PersonalAgentMemoryPanel } from '../src/ui/personal-agent-memory.js';

test('agent memory editor defaults to local notes and remains disabled offline', () => {
  const client = new QueryClient();
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client, children:
    createElement(PersonalAgentMemoryPanel, { client: null, projectId: 'project', agentId: 'agent' }) }));
  assert.match(html, /Agent memory/u);
  assert.match(html, /Allow this note to be sent to a cloud model/u);
  assert.doesNotMatch(html, /type="checkbox" checked/u);
  assert.match(html, /disabled=""[^>]*>Save memory/u);
  client.clear();
});
