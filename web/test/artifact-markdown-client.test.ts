import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { ApiError, createApi, MAX_PROJECT_ARTIFACT_BYTES } from '../src/api';

const fetchOriginal = globalThis.fetch;
const id = '12345678-1234-4234-8234-123456789abc';
afterEach(() => { globalThis.fetch = fetchOriginal; });

test('Markdown exports request the exact revision and support all authored names', async () => {
  const api = createApi('fixture'), controller = new AbortController();
  for (const kind of ['response', 'chart', 'diagram']) {
    const name = `echa-${kind}-12345678-v3.md`;
    globalThis.fetch = (async (input, init) => {
      assert.equal(String(input), `/v1/projects/project%20%2F%20one/artifacts/${id}/versions/3/export.md`);
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture');
      assert.equal(init?.cache, 'no-store'); assert.equal(init?.signal, controller.signal);
      return new Response('# Revision 3\n', { headers: { 'content-type': 'text/markdown; charset=utf-8',
        'content-disposition': `attachment; filename="${name}"`, 'content-length': '13' } });
    }) as typeof fetch;
    const result = await api.downloadProjectArtifactMarkdown('project / one', id, 3, controller.signal);
    assert.equal(result.fileName, name); assert.equal(await result.blob.text(), '# Revision 3\n');
  }
});

test('Markdown export rejects malformed requests and mismatched or oversized responses', async () => {
  const api = createApi('fixture'); let calls = 0;
  globalThis.fetch = (async () => { calls++; return new Response(); }) as typeof fetch;
  for (const version of [0, -1, 1.5, NaN, 1_000_001]) {
    await assert.rejects(api.downloadProjectArtifactMarkdown('project', id, version), error =>
      error instanceof ApiError && error.code === 'PROJECT_ARTIFACT_VERSION_INVALID');
  }
  await assert.rejects(api.downloadProjectArtifactMarkdown('project', 'bad', 1), error =>
    error instanceof ApiError && error.code === 'PROJECT_ARTIFACT_ID_INVALID');
  assert.equal(calls, 0);
  for (const [name, type, length] of [
    ['echa-response-12345678-v2.md', 'text/markdown', '3'], ['echa-response-deadbeef-v3.md', 'text/markdown', '3'],
    ['../../evil.md', 'text/markdown', '3'], ['echa-response-12345678-v3.md', 'text/html', '3'],
    ['echa-response-12345678-v3.md', 'text/markdown', String(MAX_PROJECT_ARTIFACT_BYTES + 1)],
    ['echa-response-12345678-v3.md', 'text/markdown', '2'], ['echa-response-12345678-v3.md', 'text/markdown', '4']
  ]) {
    globalThis.fetch = (async () => new Response('abc', { headers: { 'content-type': type!,
      'content-disposition': `attachment; filename="${name}"`, 'content-length': length! } })) as typeof fetch;
    await assert.rejects(api.downloadProjectArtifactMarkdown('project', id, 3), error =>
      error instanceof ApiError && error.status === 502 && error.code === 'PROJECT_ARTIFACT_DOWNLOAD_INVALID');
  }
});

test('latest Markdown download accepts chart and diagram names', async () => {
  for (const kind of ['chart', 'diagram']) {
    const name = `echa-${kind}-12345678.md`;
    globalThis.fetch = (async () => new Response('abc', { headers: { 'content-type': 'text/markdown',
      'content-disposition': `attachment; filename="${name}"` } })) as typeof fetch;
    assert.equal((await createApi('token').downloadProjectArtifact('project', id)).fileName, name);
  }
});
