import assert from 'node:assert/strict';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';

test('project memory pages reach older records and bind cursors to project and query', async () => {
  const store = new Store(':memory:'), token = 'pagination-fixture-'.repeat(3), app = createApi(store, token);
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    for (let i = 0; i < 113; i++) store.createMemory(a.id, `Fixture ${i}`, 'manual');
    store.createMemory(b.id, 'Other project', 'manual');
    const get = (project: string, query = '', cursor?: string) => app.request(
      `/v1/projects/${project}/memories?page=1&q=${encodeURIComponent(query)}${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`,
      { headers: { authorization: `Bearer ${token}` } });
    type Page = { memories: Array<{ id: string; projectId: string }>; nextCursor: string | null };
    const first = await (await get(a.id, 'Fixture')).json() as Page;
    assert.equal(first.memories.length, 50); assert.ok(first.nextCursor);
    assert.equal((await get(b.id, 'Fixture', first.nextCursor)).status, 400);
    assert.equal((await get(a.id, 'different', first.nextCursor)).status, 400);
    assert.equal((await get(a.id, '', 'invalid')).status, 400);
    const second = await (await get(a.id, 'Fixture', first.nextCursor)).json() as Page; assert.ok(second.nextCursor);
    const third = await (await get(a.id, 'Fixture', second.nextCursor)).json() as Page;
    assert.equal(third.nextCursor, null); assert.equal(third.memories.length, 13);
    const all = [...first.memories, ...second.memories, ...third.memories];
    assert.equal(new Set(all.map(item => item.id)).size, 113);
    assert.ok(all.every(item => item.projectId === a.id));
  } finally { await app.dispose(); store.close(); }
});
