import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import { createApi } from '../src/api.js';
import { parseDocument } from '../src/documents.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';
import { Store } from '../src/storage.js';

const token = 'project-artifact-pptx-test-token-00000000000000000000';

test('PPTX export is authenticated, project-scoped and generated from the exact immutable artifact revision', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-artifact-pptx-'));
  const store = new Store(join(directory, 'echa.db'));
  const project = store.createProject('PowerPoint project');
  const foreignProject = store.createProject('Foreign PowerPoint project');
  const conversation = store.createConversation(project.id, 'Presentation source');
  const source = store.addMessage(project.id, conversation.id, 'assistant',
    '# Original slide\n\nThis **saved revision** contains a useful deck outline.\n\n- Prepare the brief\n- Review the result\n\n[visible label](https://private.invalid/path)\n\n<script>never execute</script>\n',
    'artifact-pptx-source');
  const created = store.createProjectArtifactFromMessage(project.id, conversation.id, source.id, 'artifact-pptx-create');
  assert.ok(created);
  const artifact = created.artifact;
  assert.ok(store.saveProjectArtifactVersion(project.id, artifact.id, {
    content: '# Updated slide\n\nThis newer revision must not appear in revision one.\n',
    expectedVersion: artifact.version, expectedSha256: artifact.sha256
  }, 'artifact-pptx-version-two'));
  const tooManySlides = store.addMessage(project.id, conversation.id, 'assistant',
    Array.from({ length: 401 }, (_, index) => `# Slide ${index}`).join('\n\n'), 'artifact-pptx-complex-source');
  const complexArtifact = store.createProjectArtifactFromMessage(project.id, conversation.id, tooManySlides.id, 'artifact-pptx-complex-create')?.artifact;
  assert.ok(complexArtifact);
  const app = createApi(store, token);
  const auth = { authorization: `Bearer ${token}` };
  const exportPath = (projectId: string, version: string) =>
    `/v1/projects/${projectId}/artifacts/${artifact.id}/versions/${version}/export.pptx`;
  try {
    assert.equal((await app.request(exportPath(project.id, '1'))).status, 401);
    assert.equal((await app.request(exportPath(project.id, '1e0'), { headers: auth })).status, 400);
    assert.equal((await app.request(exportPath(foreignProject.id, '1'), { headers: auth })).status, 404);
    assert.equal((await app.request(exportPath(project.id, '3'), { headers: auth })).status, 404);
    const tooComplex = await app.request(`/v1/projects/${project.id}/artifacts/${complexArtifact.id}/versions/1/export.pptx`, { headers: auth });
    assert.equal(tooComplex.status, 413);
    assert.deepEqual(await tooComplex.json(), { error: 'PROJECT_ARTIFACT_PPTX_LIMIT_EXCEEDED' });

    const response = await app.request(exportPath(project.id, '1'), { headers: auth });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    assert.equal(response.headers.get('content-disposition'), `attachment; filename="echa-response-${artifact.id.slice(0, 8)}-v1.pptx"`);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.equal(response.headers.get('content-length'), String(bytes.byteLength));
    const archive = unzipSync(bytes);
    const allXml = Object.entries(archive).filter(([name]) => name.endsWith('.xml') || name.endsWith('.rels'))
      .map(([, value]) => strFromU8(value)).join('\n');
    assert.match(allXml, /Original slide/u);
    assert.match(allXml, /visible label/u);
    assert.doesNotMatch(allXml, /Updated slide|newer revision|private\.invalid|never execute/u);
    const parsed = await parseDocument({ name: 'revision-one.pptx', bytes });
    const text = parsed.chunks.map(chunk => chunk.text).join('\n');
    assert.match(text, /Original slide/u);
    assert.match(text, /Prepare the brief/u);
    assert.doesNotMatch(text, /Updated slide|newer revision|private\.invalid|never execute/u);

    const versionTwo = await app.request(exportPath(project.id, '2'), { headers: auth });
    const parsedTwo = await parseDocument({ name: 'revision-two.pptx', bytes: new Uint8Array(await versionTwo.arrayBuffer()) });
    const textTwo = parsedTwo.chunks.map(chunk => chunk.text).join('\n');
    assert.match(textTwo, /Updated slide/u);
    assert.doesNotMatch(textTwo, /Original slide|saved revision/u);

    const openApi = generateGatewayOpenApi();
    const route = openApi.paths['/v1/projects/{projectId}/artifacts/{artifactId}/versions/{version}/export.pptx']?.get;
    assert.equal(route?.operationId, 'exportProjectArtifactVersionPptx');
    assert.equal(route?.responses[200]?.content['application/vnd.openxmlformats-officedocument.presentationml.presentation']?.schema.format, 'binary');

    assert.ok(store.deleteProjectArtifact(project.id, artifact.id));
    assert.equal((await app.request(exportPath(project.id, '1'), { headers: auth })).status, 404);
  } finally {
    app.dispose();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
