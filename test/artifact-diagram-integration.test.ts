import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { renderArtifactDiagram } from '../src/artifact-diagram.js';
import { Store } from '../src/storage.js';

test('authenticated diagram export validates scope and returns escaped SVG without storage', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const api = createApi(store, token);
  try {
    const project = store.createProject('Diagram workspace'), other = store.createProject('Other workspace');
    const before = store.events(project.id), otherBefore = store.events(other.id);
    const diagram = { title: '<script>Diagram</script>', nodes: [{ id: 'a', label: 'Start' }, { id: 'b', label: 'End' }],
      edges: [{ from: 'a', to: 'b', label: 'Next' }] };
    const path = `/v1/projects/${project.id}/artifacts/diagrams/export.svg`;
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const post = (url: string, body: unknown = diagram) => api.request(url, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal((await api.request(path, { method: 'POST', body: JSON.stringify(diagram) })).status, 401);
    assert.equal((await post('/v1/projects/missing/artifacts/diagrams/export.svg')).status, 404);
    assert.equal((await post(path, { ...diagram, edges: [{ from: 'a', to: 'missing' }] })).status, 400);
    const response = await post(path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.match(response.headers.get('content-security-policy') ?? '', /sandbox/u);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    const svg = await response.text();
    assert.equal(svg, renderArtifactDiagram(diagram).svg);
    assert.doesNotMatch(svg, /<script>/u);
    assert.deepEqual(store.events(project.id), before);
    assert.deepEqual(store.events(other.id), otherBefore);
  } finally { api.dispose(); store.close(); }
});
