import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hono } from 'hono';
import { Value } from 'typebox/value';
import { artifactSecretScanResponseSchema, createArtifactSecretScanApi } from '../src/artifact-secret-scan-api.js';
import { Store } from '../src/storage.js';

test('saved revision scan is scoped, bounded, nondisclosing and integrity checked', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Scan project');
    const foreign = store.createProject('Other project');
    const conversation = store.createConversation(project.id, 'Source');
    const credential = 'sk-' + 'a'.repeat(32);
    const message = store.addMessage(project.id, conversation.id, 'assistant', `# Source\n${credential}`);
    const artifact = store.createProjectArtifactFromMessage(project.id, conversation.id, message.id, 'scan-create')!.artifact;
    store.saveProjectArtifactVersion(project.id, artifact.id,
      { content: '# Safe revision', expectedVersion: 1, expectedSha256: artifact.sha256 }, 'scan-save');
    const app = new Hono();
    app.use('/v1/*', async (c, next) => {
      if (c.req.header('authorization') !== 'Bearer test-fixture') return c.json({ error: 'UNAUTHORIZED' }, 401);
      await next();
    });
    app.route('/', createArtifactSecretScanApi(store));
    const headers = { authorization: 'Bearer test-fixture' };
    const endpoint = (projectId: string, version: string) =>
      `/v1/projects/${projectId}/artifacts/${artifact.id}/versions/${version}/secret-scan`;
    const post = (projectId: string, version: string) => app.request(endpoint(projectId, version), { method: 'POST', headers });
    assert.equal((await app.request(endpoint(project.id, '1'), { method: 'POST' })).status, 401);
    assert.equal((await post(foreign.id, '1')).status, 404);
    assert.equal((await post(project.id, '1e0')).status, 400);
    assert.equal((await post(project.id, '3')).status, 404);
    const response = await post(project.id, '1');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const body = await response.json();
    assert.equal(Value.Check(artifactSecretScanResponseSchema, body), true);
    assert.deepEqual(body.scan.findings, ['credential-pattern']);
    assert.equal(body.scan.sha256, artifact.sha256);
    assert.ok(!JSON.stringify(body).includes(credential));
    const safe = await (await post(project.id, '2')).json();
    assert.deepEqual(safe.scan.findings, []);
    store.db.prepare('UPDATE project_artifact_versions SET content=? WHERE project_id=? AND artifact_id=? AND version=1')
      .run(Buffer.alloc(artifact.byteLength, 0x78), project.id, artifact.id);
    const corrupt = await post(project.id, '1');
    assert.equal(corrupt.status, 409);
    assert.deepEqual(await corrupt.json(), { error: 'ARTIFACT_SECRET_SCAN_FAILED' });
  } finally { store.close(); }
});
