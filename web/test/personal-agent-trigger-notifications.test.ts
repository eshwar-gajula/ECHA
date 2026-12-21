import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PersonalAgentTriggerNotifications } from '../src/ui/personal-agent-trigger-notifications.js';
import type { PersonalAgentEventTrigger } from '../src/api.js';

test('notification editor is available only for enabled triggers with a connected client', () => {
  const client = new QueryClient();
  const trigger: PersonalAgentEventTrigger = { id: 'trigger', projectId: 'project', agentId: 'agent', eventType: 'task.failed',
    objective: 'Review failure', backgroundAllowed: false, notificationsEnabled: true, quietHours: null, state: 'enabled',
    lastSequence: 1, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client, children:
    createElement(PersonalAgentTriggerNotifications, { client: null, trigger }) }));
  assert.match(html, /disabled=""[^>]*>Edit notification settings/u);
  client.clear();
});
