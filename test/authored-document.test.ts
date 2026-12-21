import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';

test('standalone documents validate, replay, edit, reopen and export within project scope', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const api = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': 'document-create' };
  try {
    const project = store.createProject('Document project'), other = store.createProject('Foreign');
    const root = `/v1/projects/${project.id}/artifacts`;
    const post = (data: unknown, key = 'document-create') => api.request(root + '/authored', {
      method: 'POST', headers: { ...headers, 'idempotency-key': key }, body: JSON.stringify({ kind: 'document', data })
    });
    const data = { title: 'Release notes', content: 'First draft\n\n| Name | Value |\n| --- | --- |\n| Count | `12` |' };
    assert.equal((await api.request(root + '/authored', { method: 'POST', body: JSON.stringify({ kind: 'document', data }) })).status, 401);
    const response = await post(data); assert.equal(response.status, 201);
    const { artifact } = await response.json() as { artifact: { id: string; name: string; content: string; version: number; sha256: string; conversationId: null } };
    assert.equal(artifact.content, '# Release notes\n\n' + data.content);
    assert.equal(artifact.conversationId, null);
    assert.match(artifact.name, /^echa-document-[a-f0-9]{8}\.md$/u);
    assert.equal((await post(data)).status, 200);
    assert.equal((await post({ ...data, title: 'Different' })).status, 409);
    for (const invalid of [{ ...data, title: '../unsafe' }, { ...data, title: ' ' }, { ...data, content: '' },
      { ...data, content: '\0' }, { ...data, content: 'é'.repeat(125_001) }, { ...data, extra: true }]) {
      assert.equal((await post(invalid, 'invalid-key')).status, 400);
    }
    const url = root + '/' + artifact.id;
    const saved = await api.request(url, { method: 'PUT', headers: { ...headers, 'idempotency-key': 'document-edit' },
      body: JSON.stringify({ content: artifact.content + '\nSecond draft', expectedVersion: 1, expectedSha256: artifact.sha256 }) });
    assert.equal(saved.status, 201);
    const current = await api.request(url, { headers });
    assert.equal((await current.json() as { artifact: { version: number } }).artifact.version, 2);
    const original = await api.request(url + '/versions/1', { headers });
    assert.equal((await original.json() as { artifact: { content: string } }).artifact.content, artifact.content);
    const markdown = await api.request(url + '/versions/2/export.md', { headers });
    assert.equal(markdown.status, 200); assert.match(await markdown.text(), /Second draft/u);
    const xlsx = await api.request(url + '/versions/2/export.xlsx', { headers });
    assert.equal(xlsx.status, 200);
    assert.equal((await api.request(url.replace(project.id, other.id), { headers })).status, 404);
    assert.equal((await api.request(url.replace(project.id, other.id) + '/versions/2/export.xlsx', { headers })).status, 404);
  } finally { await api.dispose(); store.close(); }
});
