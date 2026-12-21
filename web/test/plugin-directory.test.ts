import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PluginCatalogEntry, ProjectEvent, ProjectPlugin } from '../src/api.js';
import { PluginDirectory } from '../src/ui/plugin-directory.js';
import { buildPluginDirectory, filterPluginDirectory, pluginHistoryEntry, readPluginHistory, recommendPlugins } from '../src/ui/plugin-directory-model.js';

const catalog: PluginCatalogEntry[] = [
  { id: 'research', name: 'Research', description: 'Find sources', publisher: 'ECHA', versions: ['1.0.0', '1.1.0'], permissions: ['skills.read', 'mcp.read'], executableCodeSupported: false },
  { id: 'notes', name: 'Notes', description: 'Read notes', publisher: 'Local', versions: ['1.0.0'], permissions: ['skills.read'], executableCodeSupported: false },
  { id: 'empty', name: 'Empty', description: 'No scopes', publisher: 'Local', versions: ['1.0.0'], permissions: [], executableCodeSupported: false }
];
const installed: ProjectPlugin = {
  id: 'research', name: 'Research', description: 'Find sources', publisher: 'ECHA', version: '1.0.0', status: 'disabled',
  permissions: ['skills.read', 'mcp.read'], grantedPermissions: [], manifestSha256: 'abc', installedAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z', revokedAt: null, executionMode: 'declarative', mcpTools: ['search'],
  skills: [{ id: 'research-guide', description: 'Review sources' }]
};
function event(sequence: number, type = 'plugin.installed', scopeId = 'project', pluginId = 'research'): ProjectEvent {
  return { version: 1, sequence, id: String(sequence), scopeId, correlationId: 'correlation', type,
    payload: { pluginId, secret: 'do not display' }, createdAt: '2026-01-01T00:00:00Z' };
}

test('directory merges catalog and installed records without hiding withdrawn entries', () => {
  const entries = buildPluginDirectory(catalog, [installed, { ...installed, id: 'withdrawn', name: 'Withdrawn' }]);
  assert.equal(entries.length, 4);
  assert.equal(entries.find(entry => entry.id === 'withdrawn')?.catalog, undefined);
  assert.deepEqual(entries.find(entry => entry.id === 'research')?.categories, ['skills', 'mcp']);
  assert.deepEqual(entries.find(entry => entry.id === 'empty')?.categories, ['other']);
});

test('search combines terms, capability categories and installed state', () => {
  const entries = buildPluginDirectory(catalog, [installed]);
  assert.deepEqual(filterPluginDirectory(entries, { search: 'review sources', availability: 'installed', category: 'mcp' }).map(e => e.id), ['research']);
  assert.deepEqual(filterPluginDirectory(entries, { search: 'local', availability: 'available', category: 'skills' }).map(e => e.id), ['notes']);
  assert.equal(filterPluginDirectory(entries, { search: 'research', availability: 'available', category: 'all' }).length, 0);
});

test('access status filters only installed records and composes with catalog filters', () => {
  const entries = buildPluginDirectory(catalog, [installed, { ...installed, id: 'notes', name: 'Notes', status: 'enabled' }]);
  assert.deepEqual(filterPluginDirectory(entries, { search: '', availability: 'all', category: 'all', status: 'enabled' }).map(e => e.id), ['notes']);
  assert.deepEqual(filterPluginDirectory(entries, { search: 'research', availability: 'installed', category: 'mcp', status: 'disabled' }).map(e => e.id), ['research']);
  assert.deepEqual(filterPluginDirectory(entries, { search: '', availability: 'available', category: 'all', status: 'disabled' }), []);
  assert.deepEqual(filterPluginDirectory(entries, { search: '', availability: 'all', category: 'all', status: 'revoked' }), []);
});

test('recommendations use declared capabilities and exclude revoked installations', () => {
  const entries = buildPluginDirectory(catalog, [{ ...installed, status: 'revoked' }]);
  assert.deepEqual(recommendPlugins(entries, 'skills').map(entry => entry.id), ['notes']);
  assert.deepEqual(recommendPlugins(entries, 'mcp'), []);
  const enabled = buildPluginDirectory(catalog, [{ ...installed, status: 'enabled' }]);
  assert.equal(recommendPlugins(enabled, 'skills')[0]?.id, 'research');
});

test('history only exposes allowlisted project and plugin events without payloads', () => {
  assert.deepEqual(pluginHistoryEntry(event(4, 'plugin.tool-call'), 'project', 'research'), {
    sequence: 4, createdAt: '2026-01-01T00:00:00Z', action: 'MCP tool called'
  });
  assert.equal(pluginHistoryEntry(event(3, 'plugin.installed', 'other'), 'project', 'research'), null);
  assert.equal(pluginHistoryEntry(event(3, 'plugin.installed', 'project', 'other'), 'project', 'research'), null);
  assert.equal(pluginHistoryEntry(event(3, 'plugin.untrusted'), 'project', 'research'), null);
  assert.equal(pluginHistoryEntry({ ...event(3), createdAt: 'invalid' }, 'project', 'research'), null);
  assert.equal(pluginHistoryEntry({ ...event(5, 'plugin.tool-call'), payload: { pluginId: 'research', outcome: 'failed', toolName: 'private' } },
    'project', 'research')?.action, 'MCP tool called (failed)');
  assert.equal(pluginHistoryEntry({ ...event(5, 'plugin.tool-call'), payload: { pluginId: 'research', outcome: 'private' } },
    'project', 'research')?.action, 'MCP tool called');
});

test('history scans bounded pages and reports truncation', async () => {
  const calls: Array<number | undefined> = [];
  const client = { eventHistory: async (_project: string, _limit?: number, cursor?: number) => {
    calls.push(cursor);
    const sequence = cursor === undefined ? 1000 : cursor - 100;
    return { events: [event(sequence)], hasMore: true, nextCursor: sequence };
  } };
  const history = await readPluginHistory(client, 'project', 'research');
  assert.equal(calls.length, 5);
  assert.equal(history.entries.length, 5);
  assert.equal(history.truncated, true);
  assert.deepEqual(history.entries.map(entry => entry.sequence), [1000, 900, 800, 700, 600]);
});

test('history stops on malformed cursor and propagates request failures', async () => {
  const stalled = { eventHistory: async () => ({ events: [], hasMore: true, nextCursor: 5 }) };
  assert.equal((await readPluginHistory(stalled, 'project', 'research')).truncated, true);
  await assert.rejects(readPluginHistory({ eventHistory: async () => { throw new Error('offline'); } }, 'project', 'research'), /offline/);
});

test('directory renders accessible filters and actual lifecycle actions', () => {
  const html = renderToStaticMarkup(createElement(PluginDirectory, {
    projectId: 'project', client: null, catalog, plugins: [installed], onInstall: () => {}, onBeginEnable: () => {},
    onCancelEnable: () => {}, onConfirmEnable: () => {}, onPluginAction: () => {}, onUpdate: () => {}
  }));
  assert.match(html, /Search plugins/);
  assert.match(html, /Installation state/);
  assert.match(html, /Category/);
  assert.match(html, /Recommend for a capability/);
  assert.match(html, /Review access and enable/);
  assert.match(html, /Update to 1.1.0/);
  assert.match(html, /Install for this project/);
  assert.match(html, /Revoke access/);
  assert.match(html, /Uninstall/);
});
