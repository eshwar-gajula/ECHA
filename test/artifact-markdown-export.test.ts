import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { projectArtifactOpenApiPaths } from '../src/project-artifact-api-contracts.js';
import { Store } from '../src/storage.js';

test('Markdown exports exact project revisions with safe names for every artifact kind', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex'), app = createApi(store, token);
  const headers = { authorization: `Bearer ${token}` };
  try {
    const project = store.createProject('Export'), other = store.createProject('Other');
    const conversation = store.createConversation(project.id, 'Source');
    const message = store.addMessage(project.id, conversation.id, 'assistant', '# First\n', 'source');
    const response = store.createProjectArtifactFromMessage(project.id, conversation.id, message.id, 'response')!.artifact;
    const chart = store.createAuthoredProjectArtifact(project.id, 'chart', {
      type: 'bar', title: 'Revenue', labels: ['Jan'], series: [{ name: 'Sales', values: [5] }]
    }, 'chart')!.artifact;
    const diagram = store.createAuthoredProjectArtifact(project.id, 'diagram', {
      title: 'Flow', nodes: [{ id: 'a', label: 'Start' }, { id: 'b', label: 'End' }], edges: [{ from: 'a', to: 'b' }]
    }, 'diagram')!.artifact;
    store.saveProjectArtifactVersion(project.id, response.id, {
      content: '# Second\n', expectedVersion: response.version, expectedSha256: response.sha256
    }, 'second');
    const path = (projectId: string, id: string, version: string) => `/v1/projects/${projectId}/artifacts/${id}/versions/${version}/export.md`;
    assert.equal((await app.request(path(project.id, response.id, '1'))).status, 401);
    assert.equal((await app.request(path(other.id, response.id, '1'), { headers })).status, 404);
    assert.equal((await app.request(path(project.id, response.id, '1e0'), { headers })).status, 400);
    assert.equal((await app.request(path(project.id, response.id, '0'), { headers })).status, 400);
    assert.equal((await app.request(path(project.id, response.id, '3'), { headers })).status, 404);
    for (const [artifact, version] of [[response, 1], [response, 2], [chart, 1], [diagram, 1]] as const) {
      const result = await app.request(path(project.id, artifact.id, String(version)), { headers });
      assert.equal(result.status, 200);
      assert.equal(result.headers.get('content-type'), 'text/markdown; charset=utf-8');
      assert.equal(result.headers.get('cache-control'), 'private, no-store');
      assert.equal(result.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(result.headers.get('content-disposition'), `attachment; filename="${artifact.name.replace('.md', `-v${version}.md`)}"`);
      const body = await result.text();
      assert.equal(body, artifact.id === response.id ? (version === 1 ? '# First\n' : '# Second\n') : artifact.content);
      assert.equal(result.headers.get('content-length'), String(Buffer.byteLength(body)));
    }
    assert.equal(projectArtifactOpenApiPaths['/v1/projects/{projectId}/artifacts/{artifactId}/versions/{version}/export.md']
      .get.responses[200].content['text/markdown'].schema.format, 'binary');
    store.deleteProjectArtifact(project.id, response.id);
    assert.equal((await app.request(path(project.id, response.id, '1'), { headers })).status, 404);
  } finally { app.dispose(); store.close(); }
});
