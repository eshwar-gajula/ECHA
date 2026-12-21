import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { getBundledPlugin, hashPluginManifest } from '../src/plugins.js';

const token = randomBytes(32).toString('hex');
const manifest = () => ({ ...getBundledPlugin('echa.sample.research-tools', '1.0.0')!,
  id: 'echa.user.project-review', name: 'Project review', publisher: 'Project owner',
  permissions: ['skills.read' as const], mcpTools: [],
  skills: [{ id: 'review', description: 'Review project evidence', instructions: 'Review the evidence and report uncertainties.' }] });

test('declarative plugin import requires exact preview hash, explicit grants and project isolation', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Import fixture'), other = store.createProject('Other');
  const app = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const base = `/v1/projects/${project.id}/plugins`;
  const post = (path: string, body: unknown, authenticated = true) => app.request(path, { method: 'POST',
    headers: authenticated ? headers : { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const initial = manifest();
    assert.equal((await post(`${base}/import/preview`, { manifest: initial }, false)).status, 401);
    assert.equal((await post(`${base}/import/preview`, { manifest: { ...initial, id: 'echa.sample.research-tools' } })).status, 400);
    assert.equal((await post(`${base}/import/preview`, { manifest: { ...initial, executable: 'run' } })).status, 400);
    const privateKeyFixture = ['-----BEGIN ', 'PRIVATE KEY-----', '\nabc'].join('');
    assert.equal((await post(`${base}/import/preview`, { manifest: { ...initial, skills: [{ ...initial.skills[0], instructions: privateKeyFixture }] } })).status, 400);
    const previewResponse = await post(`${base}/import/preview`, { manifest: initial });
    assert.equal(previewResponse.status, 200);
    const preview = await previewResponse.json() as { manifest: typeof initial; sha256: string };
    assert.equal(preview.sha256, hashPluginManifest(initial));
    assert.equal((await post(`${base}/import`, { ...preview, manifest: { ...initial, name: 'Changed' }, action: 'install' })).status, 400);
    const installed = await post(`${base}/import`, { ...preview, action: 'install' });
    assert.equal(installed.status, 201);
    assert.equal(store.getProjectPlugin(project.id, initial.id)?.status, 'disabled');
    assert.equal(store.hasProjectPluginPermission(project.id, initial.id, 'skills.read'), false);
    assert.equal(store.getProjectPlugin(other.id, initial.id), undefined);
    assert.equal((await post(`${base}/import`, { ...preview, action: 'install' })).status, 409);
    assert.equal((await post(`${base}/${initial.id}/enable`, { permissions: ['skills.read'] })).status, 200);
    assert.equal((await app.request(`${base}/${initial.id}/skills/review`, { headers })).status, 200);
    const updated = { ...initial, version: '1.1.0', description: 'Updated review' };
    const next = await (await post(`${base}/import/preview`, { manifest: updated })).json() as { manifest: typeof initial; sha256: string };
    assert.equal((await post(`${base}/import`, { ...next, action: 'update' })).status, 200);
    assert.equal(store.getProjectPlugin(project.id, initial.id)?.status, 'disabled');
    assert.equal(store.hasProjectPluginPermission(project.id, initial.id, 'skills.read'), false);
    assert.equal((await post(`${base}/import`, { ...next, action: 'update' })).status, 409);
    assert.equal((await post(`/v1/projects/${other.id}/plugins/import`, { ...next, action: 'update' })).status, 404);
  } finally { app.dispose(); store.close(); }
});
