import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApi } from '../src/api';
import { ArtifactVerification } from '../src/ui/artifact-verification';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('artifact verification requests scoped revision evidence with bearer authentication', async () => {
  const requests: Array<{ path: string; method: string; auth: string | null }> = [];
  globalThis.fetch = (async (input, init) => {
    requests.push({ path: String(input), method: init?.method ?? 'GET', auth: new Headers(init?.headers).get('authorization') });
    return Response.json({ verification: { outcome: 'passed' } });
  }) as typeof fetch;
  const client = createApi('test-token');
  await client.verifyProjectArtifactVersion('project/a', 'artifact/b', 2);
  await client.getArtifactVerification('project/a', 'artifact/b', 2);
  assert.deepEqual(requests, [
    { path: '/v1/projects/project%2Fa/artifacts/artifact%2Fb/versions/2/verify', method: 'POST', auth: 'Bearer test-token' },
    { path: '/v1/projects/project%2Fa/artifacts/artifact%2Fb/versions/2/verification', method: 'GET', auth: 'Bearer test-token' }
  ]);
  const html = renderToStaticMarkup(createElement(ArtifactVerification, { client, projectId: 'a', artifactId: 'b', version: 2 }));
  assert.match(html, /Verify revision 2/);
  assert.match(html, /Unsaved edits are excluded/);
});
