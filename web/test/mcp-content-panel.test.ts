import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApi } from '../src/api';
import { McpContentPanel } from '../src/ui/mcp-content-panel';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('MCP content panel requires explicit loading and describes its boundaries', () => {
  const html = renderToStaticMarkup(createElement(McpContentPanel, {
    projectId: 'project', client: createApi('fixture'), privacy: 'local-only'
  }));
  assert.match(html, /MCP resources and prompts/u);
  assert.match(html, /Load MCP content/u);
  assert.match(html, /never run automatically/u);
  assert.doesNotMatch(html, /fixture/u);
});

test('MCP content requests encode scope and propagate cancellation and authentication', async () => {
  const calls: Array<{ path: string; options: RequestInit }> = [];
  globalThis.fetch = (async (input, options = {}) => {
    calls.push({ path: String(input), options }); return Response.json({});
  }) as typeof fetch;
  const client = createApi('fixture'), controller = new AbortController();
  await client.mcpContent('a/b', controller.signal);
  await client.readMcpResource('a/b', 'file:///project/readme', controller.signal);
  await client.getMcpPrompt('a/b', 'review', { subject: 'code' }, controller.signal);
  assert.deepEqual(calls.map(call => call.path), ['/v1/projects/a%2Fb/mcp/content', '/v1/projects/a%2Fb/mcp/content/read', '/v1/projects/a%2Fb/mcp/content/prompt']);
  assert.deepEqual(JSON.parse(String(calls[1].options.body)), { uri: 'file:///project/readme' });
  assert.deepEqual(JSON.parse(String(calls[2].options.body)), { name: 'review', arguments: { subject: 'code' } });
  for (const { options } of calls) {
    assert.equal(options.signal, controller.signal);
    assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer fixture');
    assert.equal(options.cache, 'no-store');
  }
});
