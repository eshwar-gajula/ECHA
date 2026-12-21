import assert from 'node:assert/strict';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';

test('authenticated gateway profiles a project dataset without storing or returning cell values', async () => {
  const store = new Store(':memory:');
  const token = 'dataset-profile-integration-test-token-123456789';
  const app = createApi(store, token);
  try {
    const project = store.createProject('Dataset profile');
    const path = `/v1/projects/${project.id}/datasets/profile?format=csv`;
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'text/csv' };
    const body = 'person,amount\nPrivate name,2\nAnother name,4';
    assert.equal((await app.request(path, { method: 'POST', body })).status, 401);
    const response = await app.request(path, { method: 'POST', headers, body });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const result = await response.text();
    assert.doesNotMatch(result, /Private name|Another name/u);
    const parsed = JSON.parse(result) as { profile: { rows: number; columns: Array<{ numeric?: unknown }> } };
    assert.equal(parsed.profile.rows, 2);
    assert.deepEqual(parsed.profile.columns[1]?.numeric, { count: 2, min: 2, max: 4, mean: 3 });
    assert.equal((await app.request(path.replace(project.id, 'missing'), { method: 'POST', headers, body })).status, 404);
    assert.equal((await app.request(path, { method: 'POST', headers, body: 'a,b\n1' })).status, 400);
    assert.equal((await app.request(path, { method: 'POST', headers, body: 'a'.repeat(2 * 1024 * 1024 + 1) })).status, 413);
  } finally { app.dispose(); store.close(); }
});
