import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppsWorkspace } from '../src/ui/apps-workspace.js';

const props = { projectId: 'project', client: null, catalog: [], plugins: [], onInstall: () => {},
  onBeginEnable: () => {}, onCancelEnable: () => {}, onConfirmEnable: () => {}, onPluginAction: () => {}, onUpdate: () => {} };

test('Connected Apps links to real project sections and exposes accessible plugin filters', () => {
  const html = renderToStaticMarkup(createElement(AppsWorkspace, props));
  for (const id of ['local-browser-title', 'github-connector-title', 'calendar-connector-title', 'plugin-directory-title']) {
    assert.ok(html.includes(`href="#${id}"`));
    assert.ok(html.includes(`id="${id}"`));
  }
  assert.match(html, /aria-labelledby="plugin-directory-title"/u);
  assert.match(html, /aria-label="Connected app sections"/u);
  assert.match(html, /Access status/u);
  assert.match(html, /No plugins are currently available for this project/u);
});

test('Connected Apps hides section links without a project and avoids linking to a loading directory', () => {
  const noProject = renderToStaticMarkup(createElement(AppsWorkspace, { ...props, projectId: null }));
  assert.doesNotMatch(noProject, /Connected app sections/u);
  assert.match(noProject, /Choose a project/u);
  const loading = renderToStaticMarkup(createElement(AppsWorkspace, { ...props, loading: true }));
  assert.doesNotMatch(loading, /href="#plugin-directory-title"/u);
  assert.match(loading, /Loading project connections/u);
});
