import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApi } from '../src/api';
import { ArtifactSecretScanPanel } from '../src/ui/artifact-secret-scan';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('secret scan client posts to the scoped revision with authentication and cancellation', async () => {
  const requests: Array<{ path: string; method: string; auth: string | null; signal: AbortSignal | null | undefined }> = [];
  const signal = new AbortController().signal;
  globalThis.fetch = (async (input, init) => {
    requests.push({ path: String(input), method: init?.method ?? 'GET', auth: new Headers(init?.headers).get('authorization'), signal: init?.signal });
    return Response.json({ scan: { projectId: 'project/a', artifactId: 'artifact/b', version: 2,
      sha256: 'a'.repeat(64), method: 'credential-patterns-v1', findings: [] } });
  }) as typeof fetch;
  const client = createApi('test-token');
  const result = await client.scanProjectArtifactVersionSecrets('project/a', 'artifact/b', 2, signal);
  assert.deepEqual(requests, [{ path: '/v1/projects/project%2Fa/artifacts/artifact%2Fb/versions/2/secret-scan',
    method: 'POST', auth: 'Bearer test-token', signal }]);
  assert.deepEqual(result.scan.findings, []);
  const html = renderToStaticMarkup(createElement(ArtifactSecretScanPanel, { client, projectId: 'project/a',
    artifactId: 'artifact/b', version: 2, sha256: 'a'.repeat(64) }));
  assert.match(html, /Scan revision 2 for secrets/u);
  assert.match(html, /Other secrets may remain undetected/u);
});
