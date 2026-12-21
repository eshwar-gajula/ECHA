import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApi } from '../src/api.js';
import { DeveloperFollowUp } from '../src/ui/developer-follow-up.js';
import { followUpBlockedReasons, followUpReasonMessage, parseFollowUpEligibility } from '../src/project-task-follow-up.js';

test('eligibility accepts only recognized, consistent server decisions', () => {
  assert.deepEqual(parseFollowUpEligibility({ eligible: true, reason: null }), { eligible: true, reason: null });
  for (const reason of followUpBlockedReasons) assert.deepEqual(parseFollowUpEligibility({ eligible: false, reason }), { eligible: false, reason });
  for (const value of [null, {}, { eligible: true }, { eligible: true, reason: 'superseded' },
    { eligible: false, reason: null }, { eligible: false, reason: 'unknown' }, { eligible: 'true', reason: null }])
    assert.throws(() => parseFollowUpEligibility(value));
});

test('eligibility requests are project scoped, authenticated and cancellable', async () => {
  const original = globalThis.fetch, controller = new AbortController();
  const credential = randomBytes(32).toString('hex');
  let seen: { path: string; options?: RequestInit } | undefined;
  globalThis.fetch = (async (path: string | URL | Request, options?: RequestInit) => {
    seen = { path: String(path), ...(options ? { options } : {}) };
    return new Response(JSON.stringify({ eligible: false, reason: 'unresolved-patches' }), { status: 200 });
  }) as typeof fetch;
  try {
    assert.deepEqual(await createApi(credential).taskFollowUpEligibility('project a', 'task/b', controller.signal),
      { eligible: false, reason: 'unresolved-patches' });
    assert.equal(seen?.path, '/v1/projects/project%20a/tasks/task%2Fb/follow-up-eligibility');
    assert.equal(seen?.options?.signal, controller.signal);
    assert.equal(seen?.options?.cache, 'no-store');
    assert.equal(new Headers(seen?.options?.headers).get('Authorization'), `Bearer ${credential}`);
  } finally { globalThis.fetch = original; }
});

test('follow-up form is withheld for each blocked reason and shown for an eligible task', () => {
  const client = createApi(randomBytes(32).toString('hex'));
  for (const reason of [...followUpBlockedReasons, null]) {
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queries.setQueryData(['task-follow-up-eligibility', 'p', 't'], reason ? { eligible: false, reason } : { eligible: true, reason: null });
    const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: queries,
      children: createElement(DeveloperFollowUp, { client, projectId: 'p', taskId: 't', onSubmit: async () => {} }) }));
    if (reason) {
      assert.ok(html.includes(followUpReasonMessage[reason]));
      assert.ok(!html.includes('Queue follow-up'));
    } else assert.ok(html.includes('Queue follow-up'));
    queries.clear();
  }
});
