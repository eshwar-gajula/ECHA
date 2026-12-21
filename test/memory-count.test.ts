import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { memoryListResponseSchema } from '../src/api-schemas.js';
import { Store } from '../src/storage.js';

test('memory list reports the exact active project total independently of search and limit', async () => {
  const store = new Store(':memory:');
  const token = 'memory-count-test-'.repeat(3), api = createApi(store, token);
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    for (let i = 0; i < 61; i++) store.createMemory(a.id, `Memory ${i}`, 'manual');
    store.createMemory(b.id, 'Other project memory', 'manual');
    const get = (project: string, query = '') => api.request(`/v1/projects/${project}/memories?q=${encodeURIComponent(query)}`,
      { headers: { authorization: `Bearer ${token}` } });
    const all = await (await get(a.id)).json() as { memories: unknown[]; total: number };
    assert.equal(Value.Check(memoryListResponseSchema, all), true);
    assert.equal(all.memories.length, 50); assert.equal(all.total, 61);
    const filtered = await (await get(a.id, 'Memory 60')).json() as typeof all;
    assert.equal(filtered.memories.length, 1); assert.equal(filtered.total, 61);
    const empty = await (await get(a.id, 'no match')).json() as typeof all;
    assert.equal(empty.memories.length, 0); assert.equal(empty.total, 61);
    const other = await (await get(b.id)).json() as typeof all;
    assert.equal(other.total, 1);
    const first = store.listMemories(a.id, 'Memory 60')![0]!;
    store.correctMemory(a.id, first.id, first.revision, 'Corrected memory');
    assert.equal(store.listMemoriesWithCount(a.id)?.total, 61, 'superseded versions do not count');
    store.deleteMemory(a.id, first.id);
    assert.equal(store.listMemoriesWithCount(a.id)?.total, 60, 'forgetting a version removes its active family');
    assert.equal((await api.request(`/v1/projects/${a.id}/memories`)).status, 401);
    assert.equal((await get('missing')).status, 404);
  } finally { await api.dispose(); store.close(); }
});
