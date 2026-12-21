import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError, createApi } from '../src/api';
import { RemoteWorkersPanel, remoteReviewDescription, remoteWorkerActionError } from '../src/ui/remote-workers-panel';

test('review descriptions identify the new job and distinguish cancellation', () => {
  assert.match(remoteReviewDescription({ jobId: 'old', decision: 'retry', retryJobId: 'new', reviewedAt: '2026-01-01' }), /New job: new/u);
  assert.match(remoteReviewDescription({ jobId: 'old', decision: 'cancel', retryJobId: null, reviewedAt: '2026-01-01' }), /No retry/u);
  assert.match(remoteWorkerActionError(new ApiError(403, 'PRIVATE')), /privacy/u);
  assert.match(remoteWorkerActionError(new ApiError(409, 'PRIVATE')), /changed/u);
  assert.doesNotMatch(remoteWorkerActionError(new Error('secret')), /secret/u);
});

test('review endpoints are explicit, scoped and authenticated', async () => {
  const original = globalThis.fetch;
  const calls: Array<{ path: string; options: RequestInit }> = [];
  globalThis.fetch = async (input, options = {}) => {
    calls.push({ path: String(input), options });
    return Response.json({ id: 'new', state: 'queued', review: { jobId: 'old', decision: 'retry', retryJobId: 'new', reviewedAt: '2026-01-01' } });
  };
  try {
    const api = createApi('fixture');
    assert.equal((await api.retryReviewedRemoteJob('a/b', 'j/1')).review.retryJobId, 'new');
    await api.cancelReviewedRemoteJob('a/b', 'j/1');
    assert.deepEqual(calls.map(call => call.path), [
      '/v1/projects/a%2Fb/remote-jobs/j%2F1/retry-reviewed',
      '/v1/projects/a%2Fb/remote-jobs/j%2F1/cancel-reviewed'
    ]);
    for (const { options } of calls) {
      assert.equal(options.method, 'POST');
      assert.equal(new Headers(options.headers).get('authorization'), 'Bearer fixture');
    }
  } finally { globalThis.fetch = original; }
});

test('remote execution controls wait for privacy and do not expose credentials', () => {
  const cache = new QueryClient();
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: cache },
    createElement(RemoteWorkersPanel, { client: createApi('fixture-secret'), projectId: 'project' })));
  assert.match(html, /disabled="">Register worker/u);
  assert.match(html, /disabled="">Queue remote summary/u);
  assert.doesNotMatch(html, /fixture-secret/u);
});

test('remote job pages encode state and exclusive cursor with cancellation and authentication', async () => {
  const original = globalThis.fetch;
  const calls: Array<{ path: string; options: RequestInit }> = [];
  globalThis.fetch = async (input, options = {}) => {
    calls.push({ path: String(input), options });
    return Response.json({ jobs: [], nextBefore: null });
  };
  try {
    const controller = new AbortController();
    await createApi('fixture').remoteJobs('a/b', 'review', 50, 'cursor value', controller.signal);
    assert.equal(calls[0]!.path, '/v1/projects/a%2Fb/remote-jobs?state=review&limit=50&before=cursor+value');
    assert.equal(calls[0]!.options.signal, controller.signal);
    assert.equal(new Headers(calls[0]!.options.headers).get('authorization'), 'Bearer fixture');
  } finally { globalThis.fetch = original; }
});

test('forgetting sends the exact job confirmation through the authenticated project route', async () => {
  const original = globalThis.fetch;
  let path = '', options: RequestInit = {};
  globalThis.fetch = async (input, init = {}) => {
    path = String(input); options = init;
    return Response.json({ jobId: 'job', forgotten: true });
  };
  try {
    assert.deepEqual(await createApi('fixture').forgetRemoteJob('a/b', 'job'), { jobId: 'job', forgotten: true });
    assert.equal(path, '/v1/projects/a%2Fb/remote-jobs/job/forget');
    assert.equal(options.method, 'POST');
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer fixture');
    assert.deepEqual(JSON.parse(String(options.body)), { confirmId: 'job' });
  } finally { globalThis.fetch = original; }
});
