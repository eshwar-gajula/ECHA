import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { memoryCreateSchema, memoryCorrectionSchema, memoryDeletedResponseSchema, memoryListResponseSchema,
  memoryRetrievalResponseSchema, projectMemorySchema, semanticMemoryStatusResponseSchema } from '../src/api-schemas.js';
import { Store } from '../src/storage.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';

test('memory CRUD and retrieval publish shared schemas matching authenticated scoped responses', async () => {
  const paths = generateGatewayOpenApi().paths;
  const root = '/v1/projects/{projectId}/memories';
  const schema = (op: unknown, status: string) => (op as { responses: Record<string, { content: { 'application/json': { schema: unknown } } }> })
    .responses[status]!.content['application/json'].schema;
  const body = (op: unknown) => (op as { requestBody: { content: { 'application/json': { schema: unknown } } } })
    .requestBody.content['application/json'].schema;
  assert.deepEqual(body(paths[root]!.post), memoryCreateSchema);
  assert.deepEqual(schema(paths[root]!.get, '200'), memoryListResponseSchema);
  assert.deepEqual(schema(paths[root]!.post, '201'), projectMemorySchema);
  assert.deepEqual(body(paths[root + '/{memoryId}']!.put), memoryCorrectionSchema);
  assert.deepEqual(schema(paths[root + '/{memoryId}']!.delete, '200'), memoryDeletedResponseSchema);
  assert.deepEqual(schema(paths[root + '/retrieve']!.get, '200'), memoryRetrievalResponseSchema);
  assert.deepEqual(schema(paths[root + '/semantic']!.get, '200'), semanticMemoryStatusResponseSchema);

  const store = new Store(':memory:'), token = 'memory-crud-contract-test-000000000000';
  const app = createApi(store, token), headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const request = (path: string, method = 'GET', data?: unknown) => app.request(path, { method, headers,
    ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    const base = `/v1/projects/${a.id}/memories`;
    assert.equal((await app.request(base)).status, 401);
    assert.equal((await request(base, 'POST', { content: 'note', extra: true })).status, 400);
    assert.equal((await request(base, 'POST', { content: '   ' })).status, 400);
    assert.equal((await request(base, 'POST', { content: 'bad\u0000note' })).status, 400);
    const created = await request(base, 'POST', { content: 'Scoped preference' });
    assert.equal(created.status, 201);
    const item = await created.json() as { id: string; revision: number };
    assert.ok(Value.Check(projectMemorySchema, item));
    for (const [suffix, contract] of [['', memoryListResponseSchema], ['/retrieve?q=preference', memoryRetrievalResponseSchema],
      ['/semantic', semanticMemoryStatusResponseSchema]] as const) {
      const result = await request(base + suffix);
      assert.equal(result.status, 200);
      assert.ok(Value.Check(contract, await result.json()));
    }
    assert.equal((await request(`/v1/projects/${b.id}/memories/${item.id}`)).status, 404);
    const corrected = await request(`${base}/${item.id}`, 'PUT', { revision: item.revision, content: 'Updated preference' });
    assert.equal(corrected.status, 200);
    assert.ok(Value.Check(projectMemorySchema, await corrected.json()));
    assert.equal((await request(`${base}/${item.id}`, 'PUT', { revision: item.revision, content: 'Stale' })).status, 409);
    const deleted = await request(`${base}/${item.id}`, 'DELETE');
    assert.equal(deleted.status, 200);
    assert.ok(Value.Check(memoryDeletedResponseSchema, await deleted.json()));
    assert.equal((await request(`${base}/${item.id}`)).status, 404);
  } finally { app.dispose(); store.close(); }
});
