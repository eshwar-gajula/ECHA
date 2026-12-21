import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { comparePluginVersions, getBundledPlugin, isPluginInstallInput, isPluginManifest, isPluginUpdateInput, resolvePluginConfiguration } from '../src/plugins.js';
import { Store } from '../src/storage.js';

const token = 'plugin-config-test-token-at-least-32-bytes';

function setup() {
  const store = new Store(':memory:');
  const project = store.createProject('Plugin configuration');
  const otherProject = store.createProject('Other plugin project');
  const app = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const base = `/v1/projects/${project.id}/plugins`;
  return { store, project, otherProject, app, headers, base };
}

test('plugin configuration is manifest constrained, project scoped and value-redacted in audit events', async () => {
  const { store, project, otherProject, app, headers, base } = setup();
  try {
    assert.equal((await app.request(`${base}/echa.sample.research-tools/configuration`)).status, 401);
    assert.equal((await app.request(`${base}/echa.sample.research-tools/configuration`, { headers })).status, 404);
    assert.equal((await app.request(`${base}/install`, { method: 'POST', headers, body: JSON.stringify({ pluginId: 'echa.sample.research-tools' }) })).status, 201);

    const initial = await app.request(`${base}/echa.sample.research-tools/configuration`, { headers });
    assert.equal(initial.status, 200);
    const defaults = (await initial.json()) as { configuration: Record<string, unknown>; configurationSchema: unknown[]; manifestSha256: string };
    assert.deepEqual(defaults.configuration, { maxSources: 8, includeSnippets: false });
    assert.equal(defaults.configurationSchema.length, 2);
    assert.match(defaults.manifestSha256, /^[a-f0-9]{64}$/);

    const saved = await app.request(`${base}/echa.sample.research-tools/configuration`, {
      method: 'PUT', headers, body: JSON.stringify({ configuration: { maxSources: 14 } })
    });
    assert.equal(saved.status, 200);
    assert.deepEqual((await saved.json() as { configuration: Record<string, unknown> }).configuration,
      { maxSources: 14, includeSnippets: false });

    const audit = store.events(project.id).find(event => event.type === 'plugin.configured');
    assert.ok(audit);
    assert.deepEqual((audit.payload as { keys: string[] }).keys, ['includeSnippets', 'maxSources']);
    assert.equal(JSON.stringify(audit.payload).includes('"maxSources":14'), false);

    assert.equal((await app.request(`/v1/projects/${otherProject.id}/plugins/echa.sample.research-tools/configuration`, { headers })).status, 404);
    assert.equal((await app.request(`/v1/projects/${otherProject.id}/plugins/install`, { method: 'POST', headers,
      body: JSON.stringify({ pluginId: 'echa.sample.research-tools' }) })).status, 201);
    const other = await app.request(`/v1/projects/${otherProject.id}/plugins/echa.sample.research-tools/configuration`, { headers });
    assert.deepEqual((await other.json() as { configuration: Record<string, unknown> }).configuration,
      { maxSources: 8, includeSnippets: false });
  } finally { app.dispose(); store.close(); }
});

test('plugin configuration survives a process-style Store reopen', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-plugin-config-persist-'));
  const filename = join(directory, 'state.sqlite');
  let first: Store | undefined;
  let second: Store | undefined;
  try {
    first = new Store(filename);
    const project = first.createProject('Persisted plugin config');
    const manifest = getBundledPlugin('echa.sample.research-tools')!;
    first.installProjectPlugin(project.id, manifest);
    first.setProjectPluginConfiguration(project.id, manifest.id, { maxSources: 17, includeSnippets: true });
    first.close(); first = undefined;

    second = new Store(filename);
    assert.deepEqual(second.getProjectPlugin(project.id, manifest.id)?.configuration,
      { maxSources: 17, includeSnippets: true });
  } finally { first?.close(); second?.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('configuration writes reject unknown fields, wrong types, out-of-range values and oversized request shapes', async () => {
  const { store, app, headers, base } = setup();
  try {
    assert.equal((await app.request(`${base}/install`, { method: 'POST', headers, body: JSON.stringify({ pluginId: 'echa.sample.research-tools' }) })).status, 201);
    const invalidBodies = [
      { configuration: { apiKey: 'sensitive-values-are-not-supported' } },
      { configuration: { maxSources: 26 } },
      { configuration: { includeSnippets: 'yes' } },
      { configuration: { maxSources: 3.5 } },
      { configuration: { maxSources: 10 }, extra: true }
    ];
    for (const body of invalidBodies) {
      const response = await app.request(`${base}/echa.sample.research-tools/configuration`, { method: 'PUT', headers, body: JSON.stringify(body) });
      assert.equal(response.status, 400);
    }
    const before = await app.request(`${base}/echa.sample.research-tools/configuration`, { headers });
    assert.deepEqual((await before.json() as { configuration: Record<string, unknown> }).configuration,
      { maxSources: 8, includeSnippets: false });

    store.db.exec(`CREATE TRIGGER reject_plugin_config BEFORE INSERT ON events WHEN NEW.type='plugin.configured' BEGIN SELECT RAISE(ABORT,'injected config failure'); END`);
    const failed = await app.request(`${base}/echa.sample.research-tools/configuration`, { method: 'PUT', headers,
      body: JSON.stringify({ configuration: { maxSources: 12 } }) });
    assert.equal(failed.status, 409);
    const unchanged = await app.request(`${base}/echa.sample.research-tools/configuration`, { headers });
    assert.deepEqual((await unchanged.json() as { configuration: Record<string, unknown> }).configuration,
      { maxSources: 8, includeSnippets: false });
  } finally { app.dispose(); store.close(); }
});

test('revoked plugins cannot be reconfigured and config changes roll back with plugin updates', async () => {
  const { store, app, headers, base } = setup();
  try {
    assert.equal((await app.request(`${base}/install`, { method: 'POST', headers, body: JSON.stringify({ pluginId: 'echa.sample.research-tools', version: '1.0.0' }) })).status, 201);
    assert.equal((await app.request(`${base}/echa.sample.research-tools/configuration`, { method: 'PUT', headers,
      body: JSON.stringify({ configuration: { maxSources: 20 } }) })).status, 200);
    store.db.exec(`CREATE TRIGGER reject_plugin_update BEFORE INSERT ON events WHEN NEW.type='plugin.updated' BEGIN SELECT RAISE(ABORT,'injected update failure'); END`);
    assert.equal((await app.request(`${base}/echa.sample.research-tools/update`, { method: 'POST', headers,
      body: JSON.stringify({ version: '1.1.0' }) })).status, 409);
    let current = await app.request(`${base}/echa.sample.research-tools/configuration`, { headers });
    assert.deepEqual((await current.json() as { configuration: Record<string, unknown> }).configuration,
      { maxSources: 20, includeSnippets: false });
    store.db.exec('DROP TRIGGER reject_plugin_update');
    assert.equal((await app.request(`${base}/echa.sample.research-tools/update`, { method: 'POST', headers,
      body: JSON.stringify({ version: '1.1.0' }) })).status, 200);
    current = await app.request(`${base}/echa.sample.research-tools/configuration`, { headers });
    assert.deepEqual((await current.json() as { configuration: Record<string, unknown> }).configuration,
      { maxSources: 8, includeSnippets: false });
    assert.equal((await app.request(`${base}/echa.sample.research-tools/revoke`, { method: 'POST', headers })).status, 200);
    assert.equal((await app.request(`${base}/echa.sample.research-tools/configuration`, { method: 'PUT', headers,
      body: JSON.stringify({ configuration: { maxSources: 10 } }) })).status, 409);
  } finally { app.dispose(); store.close(); }
});

test('legacy v15 manifests migrate with their immutable hash and no newly granted configuration capability', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-plugin-config-migration-'));
  const filename = join(directory, 'state.sqlite');
  let first: Store | undefined;
  let second: Store | undefined;
  try {
    first = new Store(filename);
    const project = first.createProject('Legacy plugin project');
    const manifest = getBundledPlugin('echa.sample.research-tools', '1.0.0')!;
    first.installProjectPlugin(project.id, manifest);
    first.setProjectPluginStatus(project.id, manifest.id, 'enabled', manifest.permissions);
    const legacyManifest = { ...manifest } as Record<string, unknown>;
    delete legacyManifest.configurationSchema;
    const legacyJson = JSON.stringify(legacyManifest);
    const legacyHash = createHash('sha256').update(legacyJson).digest('hex');
    first.db.prepare('UPDATE project_plugins SET manifest_json=?,manifest_sha256=? WHERE project_id=? AND plugin_id=?')
      .run(legacyJson, legacyHash, project.id, manifest.id);
    first.db.exec('DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP INDEX codex_runs_single_active_task; DROP INDEX codex_runs_project_task_attempt; DROP TABLE codex_runs; DROP INDEX tasks_id_project; DROP TABLE message_feedback_operations; DROP TABLE message_feedback; DROP TABLE message_attachments; DROP TABLE conversation_attachments; ALTER TABLE project_plugins DROP COLUMN granted_permissions_json; ALTER TABLE project_plugins DROP COLUMN configuration_json; DROP TABLE task_run_leases; DROP TABLE task_plan_step_runs; DROP TABLE task_plan_revisions; DROP INDEX conversations_temporary_expiry; DROP INDEX conversations_project_lifecycle; DROP TRIGGER IF EXISTS active_message_search_message_insert; DROP TRIGGER IF EXISTS active_message_search_message_update; DROP TRIGGER IF EXISTS active_message_search_conversation_update; DROP TRIGGER IF EXISTS active_message_search_insert; DROP TRIGGER IF EXISTS active_message_search_delete; DROP TABLE IF EXISTS active_message_search_fts; DROP TABLE IF EXISTS active_message_search_documents; ALTER TABLE conversations DROP COLUMN expires_at; ALTER TABLE conversations DROP COLUMN is_temporary; ALTER TABLE conversations DROP COLUMN deleted_at; DROP INDEX conversations_project_archive_created; ALTER TABLE conversations DROP COLUMN archived_at; DROP TABLE message_citations; DROP INDEX IF EXISTS agent_assignment_conflict_reviews_current; DROP TABLE IF EXISTS agent_assignment_conflict_reviews; DROP TABLE IF EXISTS agent_supervisor_child_retries; DROP TABLE IF EXISTS agent_supervisor_run_child_snapshots; DROP TABLE IF EXISTS agent_assignment_attempt_counters; ALTER TABLE agent_supervisor_run_children DROP COLUMN plan_revision; DROP INDEX IF EXISTS agent_supervisor_syntheses_one_active; DROP INDEX IF EXISTS agent_supervisor_syntheses_source; DROP TABLE IF EXISTS agent_supervisor_syntheses; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_one_approved; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_source; DROP TABLE IF EXISTS agent_supervisor_parent_recoveries; DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=15');
    first.close(); first = undefined;

    second = new Store(filename);
    const plugin = second.getProjectPlugin(project.id, manifest.id);
    assert.ok(plugin);
    assert.equal(plugin.manifestSha256, legacyHash);
    assert.deepEqual(plugin.configuration, {});
    assert.deepEqual(plugin.manifest.configurationSchema, []);
    assert.equal(plugin.status, 'disabled');
    assert.deepEqual(plugin.grantedPermissions, []);
    assert.ok(second.events(project.id).some(event => event.type === 'plugin.permissions-review-required'));
    assert.equal((second.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, DATABASE_SCHEMA_VERSION);
  } finally { first?.close(); second?.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('research guidance uses only the authorized project plugin settings', async () => {
  const { store, project, otherProject, app, headers } = setup();
  const manifest = getBundledPlugin('echa.sample.research-tools')!;
  const path = (id: string) => `/v1/projects/${id}/plugins/${manifest.id}/skills/research-brief`;
  try {
    for (const id of [project.id, otherProject.id]) {
      store.installProjectPlugin(id, manifest);
    }
    store.setProjectPluginConfiguration(project.id, manifest.id, { maxSources: 19, includeSnippets: true });
    store.setProjectPluginStatus(project.id, manifest.id, 'enabled', []);
    assert.equal((await app.request(path(project.id), { headers })).status, 403);
    for (const id of [project.id, otherProject.id]) {
      store.setProjectPluginStatus(id, manifest.id, 'enabled', ['skills.read']);
    }
    const configured = await (await app.request(path(project.id), { headers })).json() as { instructions: string };
    const defaults = await (await app.request(path(otherProject.id), { headers })).json() as { instructions: string };
    assert.match(configured.instructions, /at most 19 sources/);
    assert.match(configured.instructions, /Include short supporting source excerpts/);
    assert.match(defaults.instructions, /at most 8 sources/);
    assert.match(defaults.instructions, /Omit source excerpts/);
    store.setProjectPluginStatus(project.id, manifest.id, 'revoked');
    assert.equal((await app.request(path(project.id), { headers })).status, 403);
  } finally {
    app.dispose();
    store.close();
  }
});

test('task run resolves selected plugin guidance from its project before contacting the model', async () => {
  const { store, project, otherProject, app, headers } = setup();
  const requests: string[] = [];
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    async (url, init) => {
      if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'test-model', capabilities: ['chat', 'tools'] }] });
      requests.push(String(init?.body));
      return Response.json({ choices: [{ message: { content: 'Review the research evidence.' } }] });
    });
  const taskApi = createApi(store, token, registry, undefined, new Harness(store, registry));
  try {
    const plugin = getBundledPlugin('echa.sample.research-tools')!;
    store.installProjectPlugin(project.id, plugin);
    store.setProjectPluginConfiguration(project.id, plugin.id, { maxSources: 17 });
    store.setProjectPluginStatus(project.id, plugin.id, 'enabled', ['skills.read']);
    store.createTask(project.id, 'Summarize the evidence');
    store.createTask(otherProject.id, 'Other project evidence');
    const run = (id: string) => taskApi.request(`/v1/projects/${id}/tasks/run-next`, {
      method: 'POST', headers, body: JSON.stringify({ pluginSkill: { pluginId: plugin.id, skillId: 'research-brief' } })
    });
    assert.equal((await run(otherProject.id)).status, 403);
    assert.equal(requests.length, 0);
    assert.equal((await run(project.id)).status, 200);
    assert.match(requests[0] ?? '', /at most 17 sources/);
    store.setProjectPluginStatus(project.id, plugin.id, 'revoked');
    const before = requests.length;
    assert.equal((await run(project.id)).status, 403);
    assert.equal(requests.length, before);
  } finally {
    taskApi.dispose();
    app.dispose();
    store.close();
  }
});

test('configuration manifest validation rejects duplicate or secret-shaped fields and semver compares prerelease identifiers correctly', () => {
  const manifest = getBundledPlugin('echa.sample.research-tools', '1.0.0')!;
  assert.equal(isPluginManifest({ ...manifest, configurationSchema: [manifest.configurationSchema[0], manifest.configurationSchema[0]] }), false);
  assert.equal(isPluginManifest({ ...manifest, configurationSchema: [{ key: 'apiKey', type: 'string', description: 'Secret', defaultValue: '', maxLength: 20 }] }), false);
  assert.equal(resolvePluginConfiguration(manifest, { maxSources: 10, unknown: true }), undefined);
  assert.equal(isPluginUpdateInput({ version: '1.2.3-alpha.01' }), false);
  assert.equal(isPluginInstallInput({ pluginId: 'echa.sample.research-tools', version: '1.2.3-alpha..2' }), false);
  assert.equal(comparePluginVersions('1.2.3-beta.2', '1.2.3-beta.10'), -1);
  assert.equal(comparePluginVersions('1.2.3-beta.10', '1.2.3-beta.2'), 1);
  assert.equal(comparePluginVersions('1.2.3-beta.2', '1.2.3-beta.2.1'), -1);
  assert.equal(comparePluginVersions('1.2.3-beta.2', '1.2.3-beta.x'), -1);
  assert.equal(comparePluginVersions('1.2.3-beta', '1.2.3'), -1);
  assert.equal(comparePluginVersions('1.2.3', '1.2.3-beta'), 1);
});
