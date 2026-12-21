import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocalDatasetProfileApi } from '../src/local-dataset-profile-api.js';

const app = createLocalDatasetProfileApi({ getProject: (id: string) => id === 'project' ? { id } : undefined });
const path = '/v1/projects/project/datasets/profile';
const post = (body: string, type = 'text/csv') => ({ method: 'POST', headers: { 'content-type': type }, body });

test('dataset profile returns scoped typed statistics with private caching', async () => {
  const response = await app.request(path + '?format=csv', post('name,value\nAlpha,2\nBeta,4'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const body = await response.json() as { profile: { rows: number; columns: Array<{ numeric?: unknown }> } };
  assert.equal(body.profile.rows, 2);
  assert.deepEqual(body.profile.columns[1]?.numeric, { count: 2, min: 2, max: 4, mean: 3 });
  assert.doesNotMatch(JSON.stringify(body), /Alpha|Beta/u);
  assert.equal((await app.request(path + '?format=tsv', post('a\tb\n1\t2', 'text/tab-separated-values'))).status, 200);
});

test('dataset profile validates project, format, MIME, bounds and malformed data', async () => {
  assert.equal((await app.request(path.replace('/project/', '/missing/') + '?format=csv', post('a\n1'))).status, 404);
  for (const query of ['', '?format=json', '?format=csv&format=tsv', '?format=csv&path=x'])
    assert.equal((await app.request(path + query, post('a\n1'))).status, 400);
  assert.equal((await app.request(path + '?format=tsv', post('a\n1'))).status, 400);
  assert.equal((await app.request(path + '?format=csv', post('a,b\n"bad'))).status, 400);
  assert.equal((await app.request(path + '?format=csv', post('a,b\n1'))).status, 400);
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(2 * 1024 * 1024 + 1)); controller.close(); } });
  assert.equal((await app.request(path + '?format=csv', { method: 'POST', headers: { 'content-type': 'text/csv' },
    body: stream, duplex: 'half' } as RequestInit)).status, 413);
});

test('dataset profile handles cancellation', async () => {
  const abort = new AbortController(); abort.abort();
  assert.equal((await app.request(path + '?format=csv', { ...post('a\n1'), signal: abort.signal })).status, 408);
});
