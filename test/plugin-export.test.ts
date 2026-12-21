import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { exportImportedPlugin, pluginImportPreviewResponseSchema } from '../src/plugin-import.js';
import { getBundledPlugin, hashPluginManifest } from '../src/plugins.js';
import { Store } from '../src/storage.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';

const manifest = () => ({ ...getBundledPlugin('echa.sample.research-tools', '1.0.0')!,
  id: 'echa.user.review', name: 'Review', publisher: 'Project owner' });

test('project plugin export is authenticated, isolated and portable without installation state', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const app = createApi(store, token), headers = { authorization: `Bearer ${token}` };
  try {
    const project = store.createProject('Owner'), other = store.createProject('Other');
    const initial = manifest();
    store.installProjectPlugin(project.id, initial);
    store.setProjectPluginConfiguration(project.id, initial.id, { maxSources: 4 });
    store.setProjectPluginStatus(project.id, initial.id, 'enabled', ['skills.read']);
    const path = `/v1/projects/${project.id}/plugins/${initial.id}/export`;
    assert.equal((await app.request(path)).status, 401);
    assert.equal((await app.request(`/v1/projects/${other.id}/plugins/${initial.id}/export`, { headers })).status, 404);
    assert.equal((await app.request(`/v1/projects/${project.id}/plugins/echa.sample.research-tools/export`, { headers })).status, 403);
    const response = await app.request(path, { headers });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const exported = await response.json();
    assert.ok(Value.Check(pluginImportPreviewResponseSchema, exported));
    assert.deepEqual(exported, { manifest: initial, sha256: hashPluginManifest(initial) });
    assert.deepEqual(Object.keys(exported as object).sort(), ['manifest', 'sha256']);
    const imported = await app.request(`/v1/projects/${other.id}/plugins/import`, { method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ ...exported, action: 'install' }) });
    assert.equal(imported.status, 201);
    assert.equal(store.getProjectPlugin(other.id, initial.id)?.status, 'disabled');
    assert.equal(store.getProjectPlugin(other.id, initial.id)?.configuration.maxSources, 8);
    assert.deepEqual(store.getProjectPlugin(other.id, initial.id)?.grantedPermissions, []);
    store.db.prepare('UPDATE project_plugins SET manifest_sha256=? WHERE project_id=? AND plugin_id=?')
      .run('0'.repeat(64), project.id, initial.id);
    assert.equal((await app.request(path, { headers })).status, 404, 'corrupt stored manifest fails closed');
    const op = generateGatewayOpenApi().paths['/v1/projects/{projectId}/plugins/{pluginId}/export']!.get;
    assert.ok(op);
  } finally { app.dispose(); store.close(); }
});

test('plugin export independently rejects namespace, hash and secret violations', () => {
  const initial = manifest(), stored = { pluginId: initial.id, manifest: initial, manifestSha256: hashPluginManifest(initial) };
  assert.ok(exportImportedPlugin(initial.id, stored));
  assert.equal(exportImportedPlugin('echa.sample.test', stored), undefined);
  assert.equal(exportImportedPlugin(initial.id, { ...stored, manifestSha256: '0'.repeat(64) }), undefined);
  const privateMaterial = ['-----BEGIN ', 'PRIVATE KEY-----', '\nexample'].join('');
  const unsafe = { ...initial, skills: [{ ...initial.skills[0]!, instructions: privateMaterial }] };
  assert.equal(exportImportedPlugin(initial.id, { ...stored, manifest: unsafe, manifestSha256: hashPluginManifest(unsafe) }), undefined);
});
