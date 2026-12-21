import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApi } from '../src/api';
import { KnowledgeRefreshControls, refreshTime } from '../src/ui/knowledge-refresh-controls';

test('refresh controls explain local consent and show accessible loading and disabled states', () => {
  const client = new QueryClient();
  const render = () => renderToStaticMarkup(createElement(QueryClientProvider, { client },
    createElement(KnowledgeRefreshControls, { client: createApi('test-token'), projectId: 'project', hasRoot: true })));
  assert.match(render(), /role="status"[^>]*>Loading refresh status/u);
  client.setQueryData(['project', 'project', 'knowledge-refresh'], { enabled: false, approvedAt: null, generation: null, state: 'disabled' });
  const html = render();
  assert.match(html, /No model or network requests are made/u);
  assert.match(html, /disabled=""[^>]*>Approve background refresh/u);
});

test('refresh status renders valid scan times and ignores invalid dates', () => {
  const client = new QueryClient();
  const date = '2026-12-20T09:00:00.000Z';
  client.setQueryData(['project', 'project', 'knowledge-refresh'], { enabled: true, approvedAt: date, generation: 'gen',
    state: 'ready', lastSuccessfulScan: date, nextAttempt: 'invalid' });
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client },
    createElement(KnowledgeRefreshControls, { client: createApi(''), projectId: 'project', hasRoot: true })));
  assert.match(html, /Last successful scan/u);
  assert.match(html, /dateTime="2026-12-20T09:00:00.000Z"/u);
  assert.doesNotMatch(html, /Next eligible scan/u);
  assert.equal(refreshTime(null), null);
  assert.equal(refreshTime('invalid'), null);
});

test('refresh API sends explicit consent and revision with authenticated project-scoped requests', async () => {
  const original = globalThis.fetch;
  const credential = randomBytes(32).toString('hex');
  const calls: Array<{ path: string; options: RequestInit }> = [];
  globalThis.fetch = async (input, options = {}) => {
    calls.push({ path: String(input), options });
    return Response.json({ enabled: true, approvedAt: 'now', generation: 'gen', state: 'pending' });
  };
  try {
    const api = createApi(credential);
    await api.knowledgeRefreshStatus('a/b');
    await api.enableKnowledgeRefresh('a/b', 'gen');
    await api.disableKnowledgeRefresh('a/b');
    assert.ok(calls.every(call => call.path.endsWith('/a%2Fb/knowledge/refresh') &&
      new Headers(call.options.headers).get('Authorization') === `Bearer ${credential}`));
    assert.equal(calls[1]?.options.method, 'POST');
    assert.deepEqual(JSON.parse(String(calls[1]?.options.body)), { expectedGeneration: 'gen', consent: true });
    assert.equal(calls[2]?.options.method, 'DELETE');
  } finally { globalThis.fetch = original; }
});
