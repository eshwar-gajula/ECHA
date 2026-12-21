import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { artifactSearchResponseSchema } from '../src/artifact-library-search.js';
import { Store } from '../src/storage.js';

test('artifact search covers older documents with scoped, literal, query-bound pagination', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex'), api = createApi(store, token);
  const headers = { authorization: `Bearer ${token}` };
  try {
    const project = store.createProject('Search'), other = store.createProject('Other');
    const insert = store.db.prepare(`INSERT INTO project_artifacts(id,project_id,conversation_id,source_message_id,name,format,
      media_type,byte_length,sha256,content,idempotency_key,created_at,current_version,updated_at)
      VALUES(?,?,NULL,NULL,?,'markdown','text/markdown',?,?,?,?,?,1,?)`);
    const ids: string[] = [];
    for (let i = 0; i < 57; i++) {
      const id = randomUUID(), bytes = Buffer.from(`Report ${i} literal %_ needle`), time = new Date(1700000000000 + i).toISOString(); ids.push(id);
      insert.run(id, project.id, `echa-response-${id.slice(0, 8)}.md`, bytes.length, createHash('sha256').update(bytes).digest('hex'), bytes, id, time, time);
    }
    const foreignId = randomUUID(), foreign = Buffer.from('private foreign needle'), time = new Date().toISOString();
    insert.run(foreignId, other.id, `echa-response-${foreignId.slice(0, 8)}.md`, foreign.length, createHash('sha256').update(foreign).digest('hex'), foreign, foreignId, time, time);
    const path = `/v1/projects/${project.id}/artifacts/search`;
    const get = (query: string, base = path) => api.request(`${base}?${query}`, { headers });
    assert.equal((await api.request(path)).status, 401);
    assert.equal((await get('q=needle', '/v1/projects/missing/artifacts/search')).status, 404);
    const response = await get('q=NEEDLE'); assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const first = await response.json() as { artifacts: { id: string }[]; nextCursor: string | null };
    assert.ok(Value.Check(artifactSearchResponseSchema, first)); assert.equal(first.artifacts.length, 50); assert.ok(first.nextCursor);
    const second = await (await get(new URLSearchParams({ q: 'NEEDLE', cursor: first.nextCursor! }).toString())).json() as typeof first;
    assert.equal(second.artifacts.length, 7); assert.equal(second.nextCursor, null);
    assert.equal(new Set([...first.artifacts, ...second.artifacts].map(item => item.id)).size, 57);
    assert.ok(second.artifacts.some(item => item.id === ids[0]));
    assert.equal((await get(new URLSearchParams({ q: 'different', cursor: first.nextCursor! }).toString())).status, 400);
    assert.equal((await get(new URLSearchParams({ q: 'NEEDLE', cursor: first.nextCursor! }).toString(), `/v1/projects/${other.id}/artifacts/search`)).status, 400);
    assert.equal((await get('q=a&q=b')).status, 400);
    assert.equal((await get('cursor=bad')).status, 400);
    const literal = await (await get('q=%25_')).json() as typeof first;
    assert.equal(literal.artifacts.length, 50);
    const noWildcard = await (await get('q=%25z')).json() as typeof first;
    assert.equal(noWildcard.artifacts.length, 0);
    assert.equal((await api.request(`${path.replace('/search', '')}/${ids[0]}`, { headers })).status, 200);
  } finally { await api.dispose(); store.close(); }
});

test('artifact search respects source conversation visibility and restoration', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex'), api = createApi(store, token);
  const headers = { authorization: `Bearer ${token}` };
  try {
    const project = store.createProject('Visibility'), conversation = store.createConversation(project.id, 'Source');
    const message = store.addMessage(project.id, conversation.id, 'assistant', 'Private searchable phrase');
    const linked = store.createProjectArtifactFromMessage(project.id, conversation.id, message.id, randomUUID())!.artifact;
    const detached = store.createAuthoredProjectArtifact(project.id, 'chart', { type: 'bar', title: 'Visibility', labels: ['A'], series: [{ name: 'Series', values: [1] }] }, randomUUID())!.artifact;
    const search = async (q = '') => {
      const response = await api.request(`/v1/projects/${project.id}/artifacts/search?q=${encodeURIComponent(q)}`, { headers });
      assert.equal(response.status, 200);
      return (await response.json() as { artifacts: { id: string }[] }).artifacts.map(item => item.id);
    };
    assert.ok((await search('Private searchable')).includes(linked.id));
    store.deleteConversation(project.id, conversation.id);
    assert.deepEqual(await search('Private searchable'), []);
    assert.deepEqual(await search(), [detached.id]);
    store.undeleteConversation(project.id, conversation.id);
    assert.ok((await search('Private searchable')).includes(linked.id));
    store.db.prepare('UPDATE conversations SET expires_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z', conversation.id);
    assert.deepEqual(await search('Private searchable'), []);
    store.db.prepare('UPDATE conversations SET expires_at=NULL,is_temporary=1 WHERE id=?').run(conversation.id);
    assert.deepEqual(await search('Private searchable'), []);
    assert.deepEqual(await search(), [detached.id]);
  } finally { await api.dispose(); store.close(); }
});
