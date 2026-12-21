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

const token = 'project-artifact-xlsx-test-token-00000000000000000000';

test('XLSX export is authenticated, project-scoped, bounded and rendered from the exact immutable revision', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-artifact-xlsx-'));
  const store = new Store(join(directory, 'echa.db'));
  const project = store.createProject('XLSX export project');
  const foreignProject = store.createProject('Foreign XLSX project');
  const conversation = store.createConversation(project.id, 'XLSX source');
  const source = store.addMessage(project.id, conversation.id, 'assistant',
    '# Revision One\n\nThe **first revision** has a structured table.\n\n| Name | Count | Notes |\n| --- | ---: | --- |\n| Alpha | 42 | First cell |\n| Beta | 7 | =SUM(1,2) |\n\n<script>must not execute</script>\n\n[visible label](https://links.invalid/private)\n',
    'artifact-xlsx-source');
  const created = store.createProjectArtifactFromMessage(project.id, conversation.id, source.id, 'artifact-xlsx-create');
  assert.ok(created);
  const artifact = created.artifact;
  const secondContent = '# Revision Two\n\nThis newer revision must not appear in the version one spreadsheet.\n';
  assert.ok(store.saveProjectArtifactVersion(project.id, artifact.id, {
    content: secondContent, expectedVersion: artifact.version, expectedSha256: artifact.sha256
  }, 'artifact-xlsx-version-two'));
  const manyTables = Array.from({ length: 41 }, (_, index) => `| A | B |\n| --- | --- |\n| ${index} | row |`).join('\n\n');
  const complexSource = store.addMessage(project.id, conversation.id, 'assistant', manyTables, 'artifact-xlsx-complex-source');
  const complexArtifact = store.createProjectArtifactFromMessage(project.id, conversation.id, complexSource.id, 'artifact-xlsx-complex-create')?.artifact;
  assert.ok(complexArtifact);
  const app = createApi(store, token);
  const auth = { authorization: `Bearer ${token}` };
  const exportPath = (projectId: string, version: string) =>
    `/v1/projects/${projectId}/artifacts/${artifact.id}/versions/${version}/export.xlsx`;
  try {
    assert.equal((await app.request(exportPath(project.id, '1'))).status, 401);
    assert.equal((await app.request(exportPath(project.id, '1e0'), { headers: auth })).status, 400);
    assert.equal((await app.request(exportPath(foreignProject.id, '1'), { headers: auth })).status, 404);
    assert.equal((await app.request(exportPath(project.id, '3'), { headers: auth })).status, 404);
    const tooComplex = await app.request(`/v1/projects/${project.id}/artifacts/${complexArtifact.id}/versions/1/export.xlsx`, { headers: auth });
    assert.equal(tooComplex.status, 413);
    assert.deepEqual(await tooComplex.json(), { error: 'PROJECT_ARTIFACT_XLSX_LIMIT_EXCEEDED' });

    const versionOne = await app.request(exportPath(project.id, '1'), { headers: auth });
    assert.equal(versionOne.status, 200);
    assert.equal(versionOne.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    assert.equal(versionOne.headers.get('content-disposition'), `attachment; filename="echa-response-${artifact.id.slice(0, 8)}-v1.xlsx"`);
    assert.equal(versionOne.headers.get('cache-control'), 'private, no-store');
    assert.equal(versionOne.headers.get('x-content-type-options'), 'nosniff');
    const bytes = new Uint8Array(await versionOne.arrayBuffer());
    assert.equal(versionOne.headers.get('content-length'), String(bytes.byteLength));
    assert.deepEqual([...bytes.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
    const archive = unzipSync(bytes);
    const workbookXml = strFromU8(archive['xl/workbook.xml']!);
    const tableXml = strFromU8(archive['xl/worksheets/sheet2.xml']!);
    assert.match(workbookXml, /<sheet name="Summary" sheetId="1" r:id="rId1"\/>/u);
    assert.match(workbookXml, /<sheet name="Table 1" sheetId="2" r:id="rId2"\/>/u);
    assert.match(tableXml, /<c r="A2"[^>]*t="inlineStr"><is><t xml:space="preserve">Alpha<\/t>/u);
    assert.match(tableXml, /<c r="C3"[^>]*t="inlineStr"><is><t xml:space="preserve">=SUM\(1,2\)<\/t>/u);
    assert.doesNotMatch(tableXml, /<f(?:\s|>)/u, 'Formula-like Markdown content is never emitted as an Excel formula.');
    const parsed = await parseDocument({ name: 'revision-one.xlsx', bytes });
    const text = parsed.chunks.map(chunk => chunk.text).join('\n');
    assert.match(text, /Revision One/u);
    assert.match(text, /First cell/u);
    assert.match(text, /visible label/u);
    assert.doesNotMatch(text, /Revision Two|newer revision|links\.invalid|must not execute/u);

    const versionTwo = await app.request(exportPath(project.id, '2'), { headers: auth });
    assert.equal(versionTwo.status, 200);
    const parsedTwo = await parseDocument({ name: 'revision-two.xlsx', bytes: new Uint8Array(await versionTwo.arrayBuffer()) });
    const textTwo = parsedTwo.chunks.map(chunk => chunk.text).join('\n');
    assert.match(textTwo, /Revision Two/u);
    assert.doesNotMatch(textTwo, /Revision One|first revision/u);

    const openApi = generateGatewayOpenApi();
    const route = openApi.paths['/v1/projects/{projectId}/artifacts/{artifactId}/versions/{version}/export.xlsx']?.get;
    assert.equal(route?.operationId, 'exportProjectArtifactVersionXlsx');
    assert.equal(route?.responses[200]?.content['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']?.schema.format, 'binary');

    assert.ok(store.deleteProjectArtifact(project.id, artifact.id));
    assert.equal((await app.request(exportPath(project.id, '1'), { headers: auth })).status, 404);
  } finally {
    app.dispose();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
