import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkspaceNavigation } from '../src/ui/workspace-navigation';

test('Inbox announces its full attention count even when the visible badge is capped', () => {
  const html = renderToStaticMarkup(createElement(WorkspaceNavigation, { view: 'inbox', disabled: false,
    attentionCount: 103, agentPresence: { label: 'No personal agents in this project', working: false }, onNavigate() {} }));
  assert.match(html, /id="workspace-inbox"[^>]*aria-current="page"[^>]*aria-label="Inbox, 103 items need attention"/u);
  assert.match(html, />99\+</u);
});

test('personal agent has a stable name and a separately associated status description', () => {
  const html = renderToStaticMarkup(createElement(WorkspaceNavigation, { view: 'agents', disabled: false,
    attentionCount: 0, agentPresence: { label: 'Research agent is working', working: true }, onNavigate() {} }));
  assert.match(html, /id="workspace-agents"[^>]*aria-current="page"[^>]*aria-label="ECHA Agent"[^>]*aria-describedby="workspace-agent-status"/u);
  assert.match(html, /id="workspace-agent-status">Research agent is working/u);
  assert.match(html, /role="img" aria-label="Agent working"/u);
});
