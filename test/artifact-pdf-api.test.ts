import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { createApi } from '../src/api.js';
import { parseDocument } from '../src/documents.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';
import { Store } from '../src/storage.js';

const token = 'project-artifact-pdf-test-token-00000000000000000000';

test('PDF export is authenticated, project-scoped, bounded by exact immutable revision, and parseable', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-artifact-pdf-'));
  const store = new Store(join(directory, 'echa.db'));
  const project = store.createProject('PDF export project');
  const foreignProject = store.createProject('Foreign PDF project');
  const conversation = store.createConversation(project.id, 'PDF source');
  const source = store.addMessage(project.id, conversation.id, 'assistant',
    '# Revision One\n\nThe immutable **first revision** is preserved.\n\nUnicode: café, नमस्ते.\n\n<script>must not execute</script>\n\n[unsafe](javascript:alert(1))\n',
    'artifact-pdf-source');
  const created = store.createProjectArtifactFromMessage(project.id, conversation.id, source.id, 'artifact-pdf-create');
  assert.ok(created);
  const artifact = created.artifact;
  const secondContent = '# Revision Two\n\nThis newer revision must not appear in the version one export.\n';
  const saved = store.saveProjectArtifactVersion(project.id, artifact.id, {
    content: secondContent, expectedVersion: artifact.version, expectedSha256: artifact.sha256
  }, 'artifact-pdf-version-two');
  assert.ok(saved);
  const complexSource = store.addMessage(project.id, conversation.id, 'assistant', '# section\n\n'.repeat(5_000), 'artifact-pdf-complex-source');
  const complexArtifact = store.createProjectArtifactFromMessage(project.id, conversation.id, complexSource.id, 'artifact-pdf-complex-create')?.artifact;
  assert.ok(complexArtifact);
  const app = createApi(store, token);
  const auth = { authorization: `Bearer ${token}` };
  const exportPath = (projectId: string, version: string) =>
    `/v1/projects/${projectId}/artifacts/${artifact.id}/versions/${version}/export.pdf`;
  try {
    assert.equal((await app.request(exportPath(project.id, '1'))).status, 401);
    assert.equal((await app.request(exportPath(project.id, '1e0'), { headers: auth })).status, 400);
    assert.equal((await app.request(exportPath(foreignProject.id, '1'), { headers: auth })).status, 404);
    assert.equal((await app.request(exportPath(project.id, '3'), { headers: auth })).status, 404);
    const tooComplex = await app.request(`/v1/projects/${project.id}/artifacts/${complexArtifact.id}/versions/1/export.pdf`, { headers: auth });
    assert.equal(tooComplex.status, 413);
    assert.deepEqual(await tooComplex.json(), { error: 'PROJECT_ARTIFACT_PDF_LIMIT_EXCEEDED' });

    const v1 = await app.request(exportPath(project.id, '1'), { headers: auth });
    assert.equal(v1.status, 200);
    assert.equal(v1.headers.get('content-type'), 'application/pdf');
    assert.equal(v1.headers.get('content-disposition'), `attachment; filename="echa-response-${artifact.id.slice(0, 8)}-v1.pdf"`);
    assert.equal(v1.headers.get('cache-control'), 'private, no-store');
    assert.equal(v1.headers.get('x-content-type-options'), 'nosniff');
    const v1Bytes = new Uint8Array(await v1.arrayBuffer());
    assert.equal(v1.headers.get('content-length'), String(v1Bytes.byteLength));
    assert.equal(new TextDecoder().decode(v1Bytes.subarray(0, 5)), '%PDF-');
    const parsedV1 = await parseDocument({ name: 'echa-response-v1.pdf', bytes: v1Bytes });
    const v1Text = parsedV1.chunks.map(chunk => chunk.text).join('\n');
    assert.match(v1Text, /Revision One/u);
    assert.match(v1Text, /first revision/u);
    assert.match(v1Text, /café/u);
    assert.match(v1Text, /नमस्ते/u);
    assert.doesNotMatch(v1Text, /Revision Two|newer revision|javascript:|must not execute/u);

    const v2 = await app.request(exportPath(project.id, '2'), { headers: auth });
    assert.equal(v2.status, 200);
    const parsedV2 = await parseDocument({ name: 'echa-response-v2.pdf', bytes: new Uint8Array(await v2.arrayBuffer()) });
    const v2Text = parsedV2.chunks.map(chunk => chunk.text).join('\n');
    assert.match(v2Text, /Revision Two/u);
    assert.doesNotMatch(v2Text, /Revision One|first revision/u);

    const openApi = generateGatewayOpenApi();
    assert.equal(openApi.paths['/v1/projects/{projectId}/artifacts/{artifactId}/versions/{version}/export.pdf']?.get?.operationId,
      'exportProjectArtifactVersionPdf');
    const routeDoc = openApi.paths['/v1/projects/{projectId}/artifacts/{artifactId}/versions/{version}/export.pdf']?.get;
    assert.equal(routeDoc?.responses[200]?.content['application/pdf']?.schema.format, 'binary');

    const deleted = store.deleteProjectArtifact(project.id, artifact.id);
    assert.ok(deleted);
    assert.equal((await app.request(exportPath(project.id, '1'), { headers: auth })).status, 404,
      'Deleting an artifact removes historical revisions from future project-scoped exports.');
    assert.equal(createHash('sha256').update(artifact.content).digest('hex'), artifact.sha256);
  } finally {
    app.dispose();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
