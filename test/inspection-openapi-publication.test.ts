import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { localImageOpenApiPaths } from '../src/local-image-contracts.js';
import { connectedAppOpenApiPaths } from '../src/connected-app-contracts.js';
import { researchOpenApiPaths } from '../src/research-api-contracts.js';
import { Store } from '../src/storage.js';
import { workspaceInspectionOpenApiPaths } from '../src/workspace-inspection-contracts.js';

test('published OpenAPI preserves every inspection contract without path or operation collisions', async () => {
  const store = new Store(':memory:');
  const token = 'openapi-publication-test-'.repeat(3);
  const app = createApi(store, token);
  try {
    const response = await app.request('/v1/openapi.json', { headers: { authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
    const doc = await response.json() as { paths: Record<string, Record<string, any>>; security: unknown[] };
    assert.deepEqual(doc.security, [{ bearerAuth: [] }]);
    const expected = new Set<string>();
    for (const family of [localImageOpenApiPaths, researchOpenApiPaths, workspaceInspectionOpenApiPaths, connectedAppOpenApiPaths]) {
      for (const [path, item] of Object.entries(family)) {
        assert.equal(expected.has(path), false, `Contract path collision: ${path}`);
        expected.add(path);
        const published = doc.paths[path];
        assert.ok(published, `Missing ${path}`);
        // Detect a later spread silently replacing an earlier path definition.
        assert.deepEqual(published, JSON.parse(JSON.stringify(item)), `Overwritten ${path}`);
        const declared = (published.parameters ?? []) as Array<{ name: string; in: string; required: boolean }>;
        for (const match of path.matchAll(/\{([^}]+)\}/gu)) {
          assert.equal(declared.filter(p => p.in === 'path' && p.name === match[1] && p.required).length, 1, path);
        }
      }
    }
    const operations = new Map<string, string>();
    for (const [path, item] of Object.entries(doc.paths)) {
      for (const method of ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace']) {
        const operation = item[method];
        if (!operation?.operationId) continue;
        const prior = operations.get(operation.operationId);
        assert.equal(prior, undefined, `Duplicate operationId ${operation.operationId}: ${prior}, ${method} ${path}`);
        operations.set(operation.operationId, `${method} ${path}`);
      }
    }
  } finally { app.dispose(); store.close(); }
});
