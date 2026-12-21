import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createApi } from '../src/api.js';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('task creation preserves an explicit key across retries and generates fresh default keys', async () => {
  const requests: Array<{ path: string; method?: string; authorization: string | null; contentType: string | null;
    key: string | null; cache?: RequestCache; body: unknown }> = [];
  const task = { id: 'task-1', projectId: 'project / one', objective: 'Review tests', state: 'queued', revision: 0 };
  globalThis.fetch = (async (path, init) => {
    const headers = new Headers(init?.headers);
    requests.push({ path: String(path), method: init?.method, authorization: headers.get('authorization'),
      contentType: headers.get('content-type'), key: headers.get('idempotency-key'), cache: init?.cache,
      body: JSON.parse(String(init?.body)) as unknown });
    return Response.json(task);
  }) as typeof fetch;
  const api = createApi('fixture-token');
  assert.deepEqual(await api.createTask('project / one', task.objective, 'reviewed-operation-key'), task);
  await api.createTask('project / one', task.objective, 'reviewed-operation-key');
  await api.createTask('project / one', task.objective);
  await api.createTask('project / one', task.objective);
  assert.equal(requests.length, 4);
  for (const request of requests) {
    assert.equal(request.path, '/v1/projects/project%20%2F%20one/tasks');
    assert.equal(request.method, 'POST');
    assert.equal(request.authorization, 'Bearer fixture-token');
    assert.equal(request.contentType, 'application/json');
    assert.equal(request.cache, 'no-store');
    assert.deepEqual(request.body, { objective: task.objective });
  }
  assert.equal(requests[0]?.key, 'reviewed-operation-key');
  assert.equal(requests[1]?.key, 'reviewed-operation-key');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
  assert.match(requests[2]?.key ?? '', uuid);
  assert.match(requests[3]?.key ?? '', uuid);
  assert.notEqual(requests[2]?.key, requests[3]?.key);
});
