import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';
import { Store } from '../src/storage.js';

test('published knowledge contracts match authenticated indexing, search and clear responses', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-knowledge-contract-'));
  const root = join(directory, 'workspace');
  const outside = join(directory, 'outside');
  mkdirSync(root);
  mkdirSync(outside);
  writeFileSync(join(root, 'design.md'), 'A verified local design decision.');
  const previousRoot = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = root;
  const store = new Store(':memory:');
  const project = store.createProject('Knowledge contract');
  const other = store.createProject('Other knowledge contract');
  const token = 'knowledge-contract-fixture-token-32';
  const app = createApi(store, token);
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  const base = '/v1/projects/' + project.id + '/knowledge';
  const otherBase = '/v1/projects/' + other.id + '/knowledge';

  try {
    const openApiResponse = await app.request('/v1/openapi.json', { headers });
    assert.equal(openApiResponse.status, 200);
    const openApi = await openApiResponse.json() as ReturnType<typeof generateGatewayOpenApi>;
    const knowledgePath = openApi.paths['/v1/projects/{projectId}/knowledge']!;
    const syncPath = openApi.paths['/v1/projects/{projectId}/knowledge/sync']!;
    const searchPath = openApi.paths['/v1/projects/{projectId}/knowledge/search']!;
    const sourceListPath = openApi.paths['/v1/projects/{projectId}/knowledge/sources']!;
    const sourcePath = openApi.paths['/v1/projects/{projectId}/knowledge/sources/{sourceId}']!;
    const errorSchema = knowledgePath.get.responses[404].content['application/json'].schema;

    const unauthenticated = await app.request(base);
    assert.equal(unauthenticated.status, 401);
    assert.ok(Value.Check(knowledgePath.get.responses[401].content['application/json'].schema, await unauthenticated.json()));

    const initial = await app.request(base, { headers });
    assert.equal(initial.status, 200);
    const initialBody = await initial.json();
    assert.ok(Value.Check(knowledgePath.get.responses[200].content['application/json'].schema, initialBody));
    assert.deepEqual(initialBody, { index: { rootPath: null, documentCount: 0, indexedAt: null } });

    assert.equal(Value.Check(syncPath.post.requestBody.content['application/json'].schema, { workspaceRoot: root }), true);
    assert.equal(Value.Check(syncPath.post.requestBody.content['application/json'].schema, { workspaceRoot: root, extra: true }), false);
    assert.equal(Value.Check(syncPath.post.requestBody.content['application/json'].schema, {
      workspaceRoot: root + String.fromCharCode(0)
    }), false);
    const malformed = await app.request(base + '/sync', {
      method: 'POST', headers, body: JSON.stringify({ workspaceRoot: root, extra: true })
    });
    assert.equal(malformed.status, 400);
    assert.ok(Value.Check(syncPath.post.responses[400].content['application/json'].schema, await malformed.json()));
    const nullRoot = await app.request(base + '/sync', {
      method: 'POST', headers, body: JSON.stringify({ workspaceRoot: root + String.fromCharCode(0) })
    });
    assert.equal(nullRoot.status, 400);
    assert.ok(Value.Check(syncPath.post.responses[400].content['application/json'].schema, await nullRoot.json()));

    const forbidden = await app.request(base + '/sync', {
      method: 'POST', headers, body: JSON.stringify({ workspaceRoot: outside })
    });
    assert.equal(forbidden.status, 403);
    assert.ok(Value.Check(syncPath.post.responses[403].content['application/json'].schema, await forbidden.json()));

    const synced = await app.request(base + '/sync', {
      method: 'POST', headers, body: JSON.stringify({ workspaceRoot: root })
    });
    assert.equal(synced.status, 200);
    const syncBody = await synced.json();
    assert.ok(Value.Check(syncPath.post.responses[200].content['application/json'].schema, syncBody));
    assert.deepEqual(Object.keys(syncBody.index).sort(),
      ['deleted', 'documentCount', 'indexed', 'indexedAt', 'rootPath', 'unchanged', 'updated']);

    const sourceListResponseSchema = sourceListPath.get.responses[200].content['application/json'].schema;
    assert.equal(sourceListPath.get.operationId, 'listProjectKnowledgeSources');
    assert.equal(sourceListPath.get.responses[200].description.includes('workspace roots are excluded'), true);
    const unauthenticatedSourceList = await app.request(base + '/sources');
    assert.equal(unauthenticatedSourceList.status, 401);
    const sourceListResponse = await app.request(base + '/sources', { headers });
    assert.equal(sourceListResponse.status, 200);
    assert.equal(sourceListResponse.headers.get('cache-control'), 'private, no-store');
    const sourceListBody = await sourceListResponse.json();
    assert.ok(Value.Check(sourceListResponseSchema, sourceListBody));
    assert.equal(sourceListBody.projectId, project.id);
    assert.equal(sourceListBody.truncated, false);
    assert.equal(sourceListBody.sources[0]?.path, 'design.md');
    assert.deepEqual(Object.keys(sourceListBody.sources[0]!).sort(), ['bytes', 'indexedAt', 'modifiedAt', 'path', 'sha256', 'sourceId']);
    const metadataSchema = sourceListResponseSchema.properties.sources.items;
    assert.equal(Value.Check(metadataSchema.properties.path, 'docs/guide.md'), true);
    assert.equal(Value.Check(metadataSchema.properties.path, '../private.md'), false);
    assert.equal(Value.Check(metadataSchema.properties.path, 'C:/private/secret.md'), false);
    assert.equal(Value.Check(metadataSchema, { ...sourceListBody.sources[0], content: 'must not be present' }), false);
    const missingSourceList = await app.request('/v1/projects/missing/knowledge/sources', { headers });
    assert.equal(missingSourceList.status, 404);
    assert.ok(Value.Check(sourceListPath.get.responses[404].content['application/json'].schema, await missingSourceList.json()));

    const queryParameter = searchPath.get.parameters.find(parameter => parameter.name === 'q')!;
    const querySchema = queryParameter.schema;
    assert.equal(Value.Check(querySchema, 'verified design'), true);
    assert.equal(Value.Check(querySchema, 'x'.repeat(201)), false);
    assert.equal(Value.Check(querySchema, 'verified' + String.fromCharCode(0) + 'design'), false);
    const badQuery = await app.request(base + '/search?q=' +
      encodeURIComponent('x' + String.fromCharCode(0) + 'y'), { headers });
    assert.equal(badQuery.status, 400);
    assert.ok(Value.Check(searchPath.get.responses[400].content['application/json'].schema, await badQuery.json()));

    const found = await app.request(base + '/search?q=verified%20design', { headers });
    assert.equal(found.status, 200);
    const foundBody = await found.json();
    assert.ok(Value.Check(searchPath.get.responses[200].content['application/json'].schema, foundBody));
    assert.equal(foundBody.results[0]?.path, 'design.md');
    assert.match(foundBody.results[0]?.sourceId ?? '', /^[1-9][0-9]{0,15}$/);
    assert.equal(foundBody.staleCount, 0);
    assert.equal(foundBody.needsSync, false);

    const sourceResponseSchema = sourcePath.get.responses[200].content['application/json'].schema;
    const sourceIdParameter = sourcePath.parameters.find(parameter => parameter.name === 'sourceId')!;
    const sourceVersionParameter = sourcePath.get.parameters.find(parameter => parameter.name === 'sha256')!;
    const startLineParameter = sourcePath.get.parameters.find(parameter => parameter.name === 'startLine')!;
    const endLineParameter = sourcePath.get.parameters.find(parameter => parameter.name === 'endLine')!;
    assert.equal(Value.Check(sourceIdParameter.schema, foundBody.results[0]!.sourceId), true);
    assert.equal(Value.Check(sourceIdParameter.schema, '../design.md'), false);
    assert.equal(Value.Check(sourceVersionParameter.schema, foundBody.results[0]!.sha256), true);
    assert.equal(Value.Check(startLineParameter.schema, 1_000_000_000), false);
    assert.match(startLineParameter.description ?? '', /limited to 200 lines/);
    assert.match(endLineParameter.description ?? '', /must not be less/);
    const openedSource = await app.request(`${base}/sources/${foundBody.results[0]!.sourceId}?sha256=${foundBody.results[0]!.sha256}`, { headers });
    assert.equal(openedSource.status, 200);
    assert.ok(Value.Check(sourceResponseSchema, await openedSource.json()));
    const invalidLocation = await app.request(`${base}/sources/${foundBody.results[0]!.sourceId}?sha256=${foundBody.results[0]!.sha256}&startLine=0`, { headers });
    assert.equal(invalidLocation.status, 400);
    assert.ok(Value.Check(sourcePath.get.responses[400].content['application/json'].schema, await invalidLocation.json()));
    const staleVersion = await app.request(`${base}/sources/${foundBody.results[0]!.sourceId}?sha256=${'0'.repeat(64)}`, { headers });
    assert.equal(staleVersion.status, 410);
    assert.ok(Value.Check(sourcePath.get.responses[410].content['application/json'].schema, await staleVersion.json()));

    const missing = await app.request('/v1/projects/missing/knowledge', { headers });
    assert.equal(missing.status, 404);
    assert.ok(Value.Check(errorSchema, await missing.json()));

    const cleared = await app.request(base, { method: 'DELETE', headers });
    assert.equal(cleared.status, 200);
    assert.ok(Value.Check(knowledgePath.delete.responses[200].content['application/json'].schema, await cleared.json()));
    const clearedSearch = await app.request(base + '/search?q=verified', { headers });
    assert.deepEqual(await clearedSearch.json(), { results: [], staleCount: 0, needsSync: false });
    const otherSearch = await app.request(otherBase + '/search?q=verified', { headers });
    assert.deepEqual(await otherSearch.json(), { results: [], staleCount: 0, needsSync: false });
  } finally {
    app.dispose();
    store.close();
    if (previousRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT;
    else process.env.ECHA_WORKSPACE_ROOT = previousRoot;
    rmSync(directory, { recursive: true, force: true });
  }
});
