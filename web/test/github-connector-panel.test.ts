import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GitHubConnectorPanel } from '../src/ui/github-connector-panel.js';
import { createApi } from '../src/api.js';

test('GitHub connector starts with no remote request or credential input during render', () => {
  let calls = 0;
  const client = { githubConnector: () => { calls++; throw new Error('unexpected'); } } as unknown as ReturnType<typeof createApi>;
  const html = renderToStaticMarkup(createElement(GitHubConnectorPanel, { projectId: 'project', client }));
  assert.match(html, /aria-labelledby="github-connector-title"/u);
  assert.match(html, /Repository metadata/u);
  assert.match(html, /Refresh GitHub status/u);
  assert.doesNotMatch(html, /type="password"|Connect GitHub/u);
  assert.equal(calls, 0);
});

test('GitHub client scopes requests and sends consent without credentials in the request body', async () => {
  const original = globalThis.fetch;
  const calls: Array<{ path: string; options?: RequestInit }> = [];
  globalThis.fetch = async (input, options) => {
    calls.push({ path: String(input), options });
    return new Response(JSON.stringify({ configured: true, connected: true }), { status: 200 });
  };
  try {
    const api = createApi('local-test-token');
    const signal = new AbortController().signal;
    await api.githubConnector('project/id', signal);
    await api.connectGitHub('project/id', signal);
    await api.githubRepositories('project/id', 2, signal);
    await api.disconnectGitHub('project/id', signal);
    assert.deepEqual(calls.map(call => call.path), [
      '/v1/projects/project%2Fid/connectors/github',
      '/v1/projects/project%2Fid/connectors/github/connect',
      '/v1/projects/project%2Fid/connectors/github/repositories?page=2',
      '/v1/projects/project%2Fid/connectors/github'
    ]);
    assert.equal(calls[1]?.options?.body, '{}');
    assert.equal(calls[3]?.options?.method, 'DELETE');
    assert.equal(calls[2]?.options?.signal, signal);
    assert.equal(new Headers(calls[0]?.options?.headers).get('authorization'), 'Bearer local-test-token');
  } finally { globalThis.fetch = original; }
});
