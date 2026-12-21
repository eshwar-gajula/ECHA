import assert from 'node:assert/strict';
import test from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { projectMemorySchema } from '../src/privacy-contracts.js';
import { Store } from '../src/storage.js';

test('published memory collection contracts describe authenticated scoped records', async () => {
  const store = new Store(':memory:');
  const token = 'memory-contract-test-'.repeat(3), app = createApi(store, token);
  const request = (path: string, method = 'GET', body?: unknown) => app.request(path, { method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  try {
    const a = store.createProject('Memory A'), b = store.createProject('Memory B');
    const path = `/v1/projects/${a.id}/memories`;
    assert.equal((await app.request(path)).status, 401);
    const created = await request(path, 'POST', { content: 'Scoped project preference' });
    assert.equal(created.status, 201);
    const item = await created.json(); assert.equal(Value.Check(projectMemorySchema, item), true);
    const list = await (await request(path + '?q=preference')).json() as { memories: unknown[] };
    assert.deepEqual(list.memories, [item]);
    const other = await (await request(`/v1/projects/${b.id}/memories?q=preference`)).json() as { memories: unknown[] };
    assert.deepEqual(other.memories, []);
    assert.equal((await request(path + '?q=' + 'x'.repeat(201))).status, 400);
    const doc = await (await request('/v1/openapi.json')).json() as { paths: Record<string, { get?: unknown; post?: unknown }> };
    assert.ok(doc.paths['/v1/projects/{projectId}/memories']?.get);
    assert.ok(doc.paths['/v1/projects/{projectId}/memories']?.post);
    for (const suffix of ['/memories/semantic', '/memories/semantic/search', '/memories/retrieve', '/knowledge/semantic']) {
      const template = '/v1/projects/{projectId}' + suffix;
      assert.ok(doc.paths[template]?.get);
      const concrete = `/v1/projects/${a.id}${suffix}`;
      assert.equal((await app.request(concrete)).status, 401);
    }
    const status = await (await request(path + '/semantic')).json() as { status: { state: string; configured: boolean; memories: number } };
    assert.deepEqual(status.status, { state: 'missing', configured: false, memories: 1 });
    assert.equal((await request(path + '/semantic', 'POST')).status, 409);
    const retrieved = await (await request(path + '/retrieve?q=preference')).json() as { memories: unknown[] };
    assert.deepEqual(retrieved.memories, [item]);
    const knowledge = await (await request(`/v1/projects/${a.id}/knowledge/semantic`)).json() as { status: { state: string; configured: boolean } };
    assert.equal(knowledge.status.state, 'missing');
    assert.equal(knowledge.status.configured, false);
  } finally { app.dispose(); store.close(); }
});
