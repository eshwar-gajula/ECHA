import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { projectArtifactListResponseSchema, projectArtifactResponseSchema, projectArtifactSaveResponseSchema,
  projectArtifactVersionsResponseSchema } from '../src/artifacts.js';
import { projectArtifactOpenApiPaths } from '../src/project-artifact-api-contracts.js';

test('artifact CRUD and revision contracts match authenticated project-scoped gateway responses', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const app = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const project = store.createProject('Artifacts'), other = store.createProject('Other');
    const conversation = store.createConversation(project.id, 'Fixture');
    const message = store.addMessage(project.id, conversation.id, 'assistant', '# Fixture\n', 'fixture-message');
    const base = `/v1/projects/${project.id}/artifacts`;
    const create = () => app.request(base + '/from-message', { method: 'POST', headers: { ...headers, 'idempotency-key': 'create' },
      body: JSON.stringify({ conversationId: conversation.id, messageId: message.id }) });
    assert.equal((await app.request(base)).status, 401);
    const created = await create(); assert.equal(created.status, 201);
    const first = await created.json() as { artifact: { id: string; name: string; sha256: string } };
    assert.equal(Value.Check(projectArtifactResponseSchema, first), true);
    assert.equal((await create()).status, 200);
    const path = `${base}/${first.artifact.id}`;
    const list = await (await app.request(base, { headers })).json();
    assert.equal(Value.Check(projectArtifactListResponseSchema, list), true);
    assert.equal(Object.hasOwn((list as { artifacts: object[] }).artifacts[0]!, 'content'), false);
    const save = await app.request(path, { method: 'PUT', headers: { ...headers, 'idempotency-key': 'edit' },
      body: JSON.stringify({ content: '# Updated\n', expectedVersion: 1, expectedSha256: first.artifact.sha256 }) });
    assert.equal(save.status, 201);
    assert.equal(Value.Check(projectArtifactSaveResponseSchema, await save.json()), true);
    const versions = await (await app.request(path + '/versions', { headers })).json();
    assert.equal(Value.Check(projectArtifactVersionsResponseSchema, versions), true);
    assert.equal(Value.Check(projectArtifactResponseSchema, await (await app.request(path + '/versions/1', { headers })).json()), true);
    assert.equal((await app.request(path + '/versions/1e0', { headers })).status, 400);
    const download = await app.request(path + '/download', { headers }); assert.equal(download.status, 200);
    assert.equal(download.headers.get('content-type'), 'text/markdown; charset=utf-8');
    assert.equal(download.headers.get('content-disposition'), `attachment; filename="${first.artifact.name}"`);
    assert.equal(await download.text(), '# Updated\n');
    assert.equal((await app.request(path.replace(project.id, other.id), { method: 'DELETE', headers })).status, 404);
    assert.equal((await app.request(path, { method: 'DELETE', headers })).status, 204);
    assert.equal((await app.request(path, { headers })).status, 404);
  } finally { app.dispose(); store.close(); }
});

test('artifact OpenAPI reuses runtime schemas and documents binary and empty responses', () => {
  const paths = projectArtifactOpenApiPaths;
  assert.equal(paths['/v1/projects/{projectId}/artifacts'].get.responses[200].content['application/json'].schema, projectArtifactListResponseSchema);
  assert.equal(paths['/v1/projects/{projectId}/artifacts/{artifactId}'].put.responses[201].content['application/json'].schema, projectArtifactSaveResponseSchema);
  assert.ok(paths['/v1/projects/{projectId}/artifacts/{artifactId}'].delete.responses[204]);
  assert.equal(paths['/v1/projects/{projectId}/artifacts/{artifactId}/download'].get.responses[200].content['text/markdown'].schema.format, 'binary');
});
