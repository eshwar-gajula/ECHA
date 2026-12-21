import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkspaceNavigation, workspaceNavigation } from '../src/ui/workspace-navigation.js';

test('personal navigation follows the workspace order and exposes the selected page and attention count', () => {
  assert.deepEqual(workspaceNavigation.map(item => item.id), ['home', 'activity', 'tasks', 'projects', 'memory', 'apps', 'inbox']);
  const html = renderToStaticMarkup(createElement(WorkspaceNavigation, {
    view: 'inbox', disabled: false, attentionCount: 103, agentPresence: { label: 'Research agent is working', working: true }, onNavigate() {}
  }));
  for (const id of ['home', 'activity', 'tasks', 'projects', 'memory', 'apps', 'inbox', 'agents', 'chat', 'developer', 'artifacts', 'settings']) {
    assert.equal((html.match(new RegExp(`id="workspace-${id}"`, 'gu')) ?? []).length, 1);
  }
  assert.match(html, /id="workspace-inbox"[^>]*aria-current="page"/u);
  assert.match(html, /103 items need attention/u);
  assert.match(html, />99\+</u);
  assert.match(html, /Research agent is working/u);
  assert.match(html, /Agent working/u);
});

test('navigation disables every action during a protected edit and omits empty attention badges', () => {
  const html = renderToStaticMarkup(createElement(WorkspaceNavigation, {
    view: 'home', disabled: true, attentionCount: 0, agentPresence: { label: 'Choose a project', working: false }, onNavigate() {}
  }));
  assert.equal((html.match(/<button /gu) ?? []).length, (html.match(/ disabled=""/gu) ?? []).length);
  assert.doesNotMatch(html, /items? needs? attention|Agent working/u);
});
