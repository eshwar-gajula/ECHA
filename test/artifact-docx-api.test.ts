import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { parseDocument } from '../src/documents.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';
import { Store } from '../src/storage.js';

const token = 'project-artifact-docx-test-token-00000000000000000000';

test('DOCX export is authenticated, project-scoped, bounded, and renders the requested immutable revision', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-artifact-docx-'));
  const store = new Store(join(directory, 'echa.db'));
  const project = store.createProject('DOCX export project');
  const foreignProject = store.createProject('Foreign DOCX project');
  const conversation = store.createConversation(project.id, 'DOCX source');
  const source = store.addMessage(project.id, conversation.id, 'assistant',
    '# Revision One\n\nThe **immutable first revision** includes a table.\n\n| Name | Value |\n| --- | --- |\n| One | First cell |\n\n<script>must not execute</script>\n\n[visible label](https://example.invalid/private)\n',
    'artifact-docx-source');
  const created = store.createProjectArtifactFromMessage(project.id, conversation.id, source.id, 'artifact-docx-create');
  assert.ok(created);
  const artifact = created.artifact;
  const secondContent = '# Revision Two\n\nThis newer revision must not appear in the version one export.\n';
  assert.ok(store.saveProjectArtifactVersion(project.id, artifact.id, {
    content: secondContent, expectedVersion: artifact.version, expectedSha256: artifact.sha256
  }, 'artifact-docx-version-two'));
  const complexSource = store.addMessage(project.id, conversation.id, 'assistant', '# section\n\n'.repeat(4_100), 'artifact-docx-complex-source');
  const complexArtifact = store.createProjectArtifactFromMessage(project.id, conversation.id, complexSource.id, 'artifact-docx-complex-create')?.artifact;
  assert.ok(complexArtifact);
  const app = createApi(store, token);
  const auth = { authorization: `Bearer ${token}` };
  const exportPath = (projectId: string, version: string) =>
    `/v1/projects/${projectId}/artifacts/${artifact.id}/versions/${version}/export.docx`;
  try {
    assert.equal((await app.request(exportPath(project.id, '1'))).status, 401);
    assert.equal((await app.request(exportPath(project.id, '1e0'), { headers: auth })).status, 400);
    assert.equal((await app.request(exportPath(foreignProject.id, '1'), { headers: auth })).status, 404);
    assert.equal((await app.request(exportPath(project.id, '3'), { headers: auth })).status, 404);
    const tooComplex = await app.request(`/v1/projects/${project.id}/artifacts/${complexArtifact.id}/versions/1/export.docx`, { headers: auth });
    assert.equal(tooComplex.status, 413);
    assert.deepEqual(await tooComplex.json(), { error: 'PROJECT_ARTIFACT_DOCX_LIMIT_EXCEEDED' });

    const versionOne = await app.request(exportPath(project.id, '1'), { headers: auth });
    assert.equal(versionOne.status, 200);
    assert.equal(versionOne.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    assert.equal(versionOne.headers.get('content-disposition'), `attachment; filename="echa-response-${artifact.id.slice(0, 8)}-v1.docx"`);
    assert.equal(versionOne.headers.get('cache-control'), 'private, no-store');
    assert.equal(versionOne.headers.get('x-content-type-options'), 'nosniff');
    const bytes = new Uint8Array(await versionOne.arrayBuffer());
    assert.equal(versionOne.headers.get('content-length'), String(bytes.byteLength));
    assert.deepEqual([...bytes.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
    const parsed = await parseDocument({ name: 'revision-one.docx', bytes });
    const text = parsed.chunks.map(chunk => chunk.text).join('\n');
    assert.match(text, /Revision One/u);
    assert.match(text, /first revision/u);
    assert.match(text, /First cell/u);
    assert.match(text, /visible label/u);
    assert.doesNotMatch(text, /Revision Two|newer revision|example\.invalid|must not execute/u);

    const versionTwo = await app.request(exportPath(project.id, '2'), { headers: auth });
    assert.equal(versionTwo.status, 200);
    const parsedTwo = await parseDocument({ name: 'revision-two.docx', bytes: new Uint8Array(await versionTwo.arrayBuffer()) });
    const textTwo = parsedTwo.chunks.map(chunk => chunk.text).join('\n');
    assert.match(textTwo, /Revision Two/u);
    assert.doesNotMatch(textTwo, /Revision One|first revision/u);

    const openApi = generateGatewayOpenApi();
    const route = openApi.paths['/v1/projects/{projectId}/artifacts/{artifactId}/versions/{version}/export.docx']?.get;
    assert.equal(route?.operationId, 'exportProjectArtifactVersionDocx');
    assert.equal(route?.responses[200]?.content['application/vnd.openxmlformats-officedocument.wordprocessingml.document']?.schema.format, 'binary');

    assert.ok(store.deleteProjectArtifact(project.id, artifact.id));
    assert.equal((await app.request(exportPath(project.id, '1'), { headers: auth })).status, 404,
      'Deleting an artifact removes historical revisions from future project-scoped exports.');
  } finally {
    app.dispose();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
