import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PluginScopeConfirmation } from '../src/ui/plugin-scope-confirmation.js';

test('plugin access confirmation starts with every requested permission unchecked', () => {
  const html = renderToStaticMarkup(createElement(PluginScopeConfirmation, {
    pluginId: 'echa.sample.research-tools',
    pluginName: 'Research tools',
    requestedPermissions: ['mcp.read', 'skills.read'],
    onConfirm: () => {},
    onCancel: () => {}
  }));

  assert.match(html, /Choose access for Research tools/);
  assert.match(html, /Nothing is selected by default/);
  assert.match(html, /Use approved MCP read tools/);
  assert.match(html, /Load declared skill instructions/);
  assert.equal([...html.matchAll(/type="checkbox"/g)].length, 2);
  assert.doesNotMatch(html, /type="checkbox"[^>]*checked/);
  assert.match(html, /Enable with no permissions/);
  assert.match(html, />Cancel<\/button>/);
});

test('plugin with no declared scopes still requires an explicit no-permissions enable action', () => {
  const html = renderToStaticMarkup(createElement(PluginScopeConfirmation, {
    pluginId: 'echa.sample.empty',
    pluginName: 'No-scope plugin',
    requestedPermissions: [],
    onConfirm: () => {},
    onCancel: () => {}
  }));

  assert.match(html, /requests no permissions/);
  assert.match(html, /Enable with no permissions/);
  assert.equal([...html.matchAll(/type="checkbox"/g)].length, 0);
});
