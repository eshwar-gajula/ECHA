import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname } from 'node:path';
import { join } from 'node:path';
import { createApi } from '../src/api.js';
import { getBundledPlugin, isPluginManifest, isPluginToolCallInput } from '../src/plugins.js';
import { Store } from '../src/storage.js';

const token = 'plugin-lifecycle-test-token-at-least-32-bytes';
const mcpServer = `let pending=''; process.stdin.setEncoding('utf8'); process.stdin.on('data', chunk => { pending += chunk; let i; while ((i=pending.indexOf('\\n'))>=0) { const line=pending.slice(0,i); pending=pending.slice(i+1); const m=JSON.parse(line); if (m.id===undefined) continue; let result; const schema={type:'object',additionalProperties:false,required:['value'],properties:{value:{type:'string',maxLength:100}}}; if(m.method==='initialize') result={protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'plugin-fixture',version:'1'}}; else if(m.method==='tools/list') result={tools:[{name:'echo',inputSchema:schema}]}; else if(m.method==='tools/call') result={content:[{type:'text',text:String(m.params.arguments.value)}]}; process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n'); } });`;

const mcpVariables = ['ECHA_MCP_EXECUTABLE', 'ECHA_MCP_ROOT', 'ECHA_MCP_ARGS_JSON', 'ECHA_MCP_ALLOWED_TOOLS', 'ECHA_MCP_AGENT_READ_TOOLS'] as const;
const originalMcpVariables = Object.fromEntries(mcpVariables.map(name => [name, process.env[name]]));
afterEach(() => {
  for (const name of mcpVariables) {
    const value = originalMcpVariables[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

function useMcpFixture(): void {
  process.env.ECHA_MCP_EXECUTABLE = process.execPath;
  process.env.ECHA_MCP_ROOT = dirname(process.execPath);
  process.env.ECHA_MCP_ARGS_JSON = JSON.stringify(['-e', mcpServer]);
  process.env.ECHA_MCP_ALLOWED_TOOLS = 'echo';
  process.env.ECHA_MCP_AGENT_READ_TOOLS = 'echo';
}

function setup() {
  const store = new Store(':memory:');
  const project = store.createProject('Plugin fixture');
  const otherProject = store.createProject('Other project');
  const app = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const base = `/v1/projects/${project.id}/plugins`;
  return { store, project, otherProject, app, headers, base };
}

test('plugin catalog installs an approved declaration with a strict authenticated project API', async () => {
  const { store, project, otherProject, app, headers, base } = setup();
  try {
    const catalog = await app.request('/v1/plugins/catalog', { headers });
    assert.equal(catalog.status, 200);
    const entries = (await catalog.json() as { plugins: Array<{ id: string; versions: string[]; executableCodeSupported: boolean }> }).plugins;
    assert.deepEqual(entries.map(entry => entry.id), ['echa.sample.research-tools']);
    assert.equal(entries[0]?.executableCodeSupported, false);

    assert.equal((await app.request(base)).status, 401);
    const extraProperty = await app.request(`${base}/install`, { method: 'POST', headers, body: JSON.stringify({ pluginId: 'echa.sample.research-tools', executable: 'anything' }) });
    assert.equal(extraProperty.status, 400);
    const installed = await app.request(`${base}/install`, { method: 'POST', headers, body: JSON.stringify({ pluginId: 'echa.sample.research-tools', version: '1.0.0' }) });
    assert.equal(installed.status, 201);
    const plugin = (await installed.json()) as { id: string; version: string; status: string; permissions: string[]; manifestSha256: string };
    assert.equal(plugin.id, 'echa.sample.research-tools');
    assert.equal(plugin.version, '1.0.0');
    assert.equal(plugin.status, 'disabled');
    assert.deepEqual(plugin.permissions, ['mcp.read', 'skills.read']);
    assert.match(plugin.manifestSha256, /^[a-f0-9]{64}$/);
    assert.equal((await app.request(`${base}/echa.sample.research-tools/skills/research-brief`, { headers })).status, 403);
    assert.equal((await app.request(`/v1/projects/${otherProject.id}/plugins/echa.sample.research-tools`, { headers })).status, 404);
    const listed = await app.request(base, { headers });
    assert.equal(((await listed.json()) as { plugins: Array<{ status: string }> }).plugins[0]?.status, 'disabled');
  } finally { app.dispose(); store.close(); }
});

test('manifest validation rejects unknown fields, oversized declarations, and undeclared capability data', () => {
  const manifest = getBundledPlugin('echa.sample.research-tools', '1.0.0');
  assert.ok(manifest);
  assert.equal(isPluginManifest(manifest), true);
  assert.equal(isPluginManifest({ ...manifest, run: 'process.exit(1)' }), false);
  assert.equal(isPluginManifest({ ...manifest, skills: [{ ...manifest.skills[0]!, instructions: 'x'.repeat(8_193) }] }), false);
  assert.equal(isPluginManifest({ ...manifest, mcpTools: Array.from({ length: 17 }, (_, index) => `tool${index}`) }), false);
  assert.equal(isPluginManifest({ ...manifest, permissions: ['mcp.read'], skills: manifest.skills }), false);
  assert.equal(isPluginManifest({ ...manifest, skills: [manifest.skills[0]!, { ...manifest.skills[0]!, description: 'duplicate id' }] }), false);
  assert.equal(isPluginToolCallInput({ args: { nested: Array.from({ length: 129 }, () => 'value') } }), false);
  assert.equal(isPluginToolCallInput({ args: { nested: { value: 'x'.repeat(8_193) } } }), false);
});

test('schema 12 migrates to project-scoped plugin storage without losing the project', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-plugin-migration-'));
  const filename = join(directory, 'state.sqlite');
  const before = new Store(filename);
  const project = before.createProject('Preserved project');
  before.db.exec('DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP INDEX codex_runs_single_active_task; DROP INDEX codex_runs_project_task_attempt; DROP TABLE codex_runs; DROP INDEX tasks_id_project; DROP TABLE message_feedback_operations; DROP TABLE message_feedback; DROP TABLE message_attachments; DROP TABLE conversation_attachments; DROP TABLE task_workspace_bindings; DROP TABLE project_plugins; DROP TABLE task_run_leases; DROP TABLE task_plan_step_runs; DROP TABLE task_plan_revisions; DROP INDEX conversations_temporary_expiry; DROP INDEX conversations_project_lifecycle; DROP TRIGGER IF EXISTS active_message_search_message_insert; DROP TRIGGER IF EXISTS active_message_search_message_update; DROP TRIGGER IF EXISTS active_message_search_conversation_update; DROP TRIGGER IF EXISTS active_message_search_insert; DROP TRIGGER IF EXISTS active_message_search_delete; DROP TABLE IF EXISTS active_message_search_fts; DROP TABLE IF EXISTS active_message_search_documents; ALTER TABLE conversations DROP COLUMN expires_at; ALTER TABLE conversations DROP COLUMN is_temporary; ALTER TABLE conversations DROP COLUMN deleted_at; DROP INDEX conversations_project_archive_created; ALTER TABLE conversations DROP COLUMN archived_at; DROP TABLE message_citations; DROP INDEX IF EXISTS agent_assignment_conflict_reviews_current; DROP TABLE IF EXISTS agent_assignment_conflict_reviews; DROP TABLE IF EXISTS agent_supervisor_child_retries; DROP TABLE IF EXISTS agent_supervisor_run_child_snapshots; DROP TABLE IF EXISTS agent_assignment_attempt_counters; ALTER TABLE agent_supervisor_run_children DROP COLUMN plan_revision; DROP INDEX IF EXISTS agent_supervisor_syntheses_one_active; DROP INDEX IF EXISTS agent_supervisor_syntheses_source; DROP TABLE IF EXISTS agent_supervisor_syntheses; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_one_approved; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_source; DROP TABLE IF EXISTS agent_supervisor_parent_recoveries; DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=12');
  before.close();
  try {
    const upgraded = new Store(filename);
    try {
      assert.equal((upgraded.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, DATABASE_SCHEMA_VERSION);
      assert.equal(upgraded.getProject(project.id)?.name, 'Preserved project');
      assert.deepEqual(upgraded.listProjectPlugins(project.id), []);
      assert.equal(upgraded.listProjectPlugins('missing-project'), undefined);
    } finally { upgraded.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('plugin installation and grant state persist on disk and remain isolated by project', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-plugin-state-'));
  const filename = join(directory, 'state.sqlite');
  const manifest = getBundledPlugin('echa.sample.research-tools', '1.0.0')!;
  let first: Store | undefined; let second: Store | undefined;
  try {
    first = new Store(filename);
    const project = first.createProject('Persistent plugin project');
    const other = first.createProject('Isolated project');
    first.installProjectPlugin(project.id, manifest);
    first.setProjectPluginStatus(project.id, manifest.id, 'enabled', manifest.permissions);
    first.close(); first = undefined;
    second = new Store(filename);
    assert.equal(second.getProjectPlugin(project.id, manifest.id)?.status, 'enabled');
    assert.deepEqual(second.listProjectPlugins(other.id), []);
    assert.equal(second.hasProjectPluginPermission(project.id, manifest.id, 'skills.read'), true);
    assert.equal(second.hasProjectPluginPermission(other.id, manifest.id, 'skills.read'), false);
  } finally { first?.close(); second?.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('enabled sample uses only its granted skill and configured MCP tool; revoke rejects both', async () => {
  useMcpFixture();
  const { store, project, app, headers, base } = setup();
  try {
    const installed = await app.request(`${base}/install`, { method: 'POST', headers, body: JSON.stringify({ pluginId: 'echa.sample.research-tools', version: '1.0.0' }) });
    assert.equal(installed.status, 201);
    const enable = await app.request(`${base}/echa.sample.research-tools/enable`, { method: 'POST', headers, body: JSON.stringify({ permissions: ['mcp.read', 'skills.read'] }) });
    assert.equal(enable.status, 200);
    const enabled = await enable.json() as { status: string; grantedPermissions: string[] };
    assert.equal(enabled.status, 'enabled');
    assert.deepEqual(enabled.grantedPermissions, ['mcp.read', 'skills.read']);

    const skill = await app.request(`${base}/echa.sample.research-tools/skills/research-brief`, { headers });
    assert.equal(skill.status, 200);
    assert.match(((await skill.json()) as { instructions: string }).instructions, /trace each claim to a source/);
    const call = await app.request(`${base}/echa.sample.research-tools/mcp-tools/echo`, { method: 'POST', headers, body: JSON.stringify({ args: { value: 'plugin-scope-ok' } }) });
    assert.equal(call.status, 200);
    assert.equal(((await call.json()) as { content: Array<{ text: string }> }).content[0]?.text, 'plugin-scope-ok');
    assert.ok(store.events(project.id).some(event => event.type === 'plugin.tool-call' && (event.payload as { toolName?: string }).toolName === 'echo'));

    const revoked = await app.request(`${base}/echa.sample.research-tools/revoke`, { method: 'POST', headers });
    assert.equal(revoked.status, 200);
    const revokedRecord = await revoked.json() as { status: string; grantedPermissions: string[] };
    assert.equal(revokedRecord.status, 'revoked');
    assert.deepEqual(revokedRecord.grantedPermissions, []);
    assert.equal((await app.request(`${base}/echa.sample.research-tools/skills/research-brief`, { headers })).status, 403);
    const rejected = await app.request(`${base}/echa.sample.research-tools/mcp-tools/echo`, { method: 'POST', headers, body: JSON.stringify({ args: { value: 'must-not-run' } }) });
    assert.equal(rejected.status, 403);
    assert.equal((await rejected.json() as { error: string }).error, 'PLUGIN_PERMISSION_REVOKED');
    assert.equal(store.events(project.id).filter(event => event.type === 'plugin.tool-call').length, 1);
    assert.equal((await app.request(`${base}/echa.sample.research-tools/enable`, { method: 'POST', headers, body: JSON.stringify({ permissions: ['mcp.read', 'skills.read'] }) })).status, 409);
  } finally { app.dispose(); store.close(); }
});

test('plugin enable requires explicit grants and ungranted skills/tools stay denied', async () => {
  useMcpFixture();
  const { store, project, app, headers, base } = setup();
  try {
    assert.equal((await app.request(`${base}/install`, { method: 'POST', headers, body: JSON.stringify({ pluginId: 'echa.sample.research-tools' }) })).status, 201);
    assert.equal((await app.request(`${base}/echa.sample.research-tools/enable`, { method: 'POST', headers })).status, 400);
    assert.equal((await app.request(`${base}/echa.sample.research-tools/enable`, { method: 'POST', headers,
      body: JSON.stringify({ permissions: ['terminal.execute'] }) })).status, 400);

    const empty = await app.request(`${base}/echa.sample.research-tools/enable`, { method: 'POST', headers,
      body: JSON.stringify({ permissions: [] }) });
    assert.equal(empty.status, 200);
    assert.deepEqual((await empty.json() as { grantedPermissions: string[] }).grantedPermissions, []);
    assert.equal((await app.request(`${base}/echa.sample.research-tools/skills/research-brief`, { headers })).status, 403);
    assert.equal((await app.request(`${base}/echa.sample.research-tools/mcp-tools/echo`, { method: 'POST', headers,
      body: JSON.stringify({ args: { value: 'must-not-run' } }) })).status, 403);

    const skillsOnly = await app.request(`${base}/echa.sample.research-tools/enable`, { method: 'POST', headers,
      body: JSON.stringify({ permissions: ['skills.read'] }) });
    assert.equal(skillsOnly.status, 200);
    assert.deepEqual((await skillsOnly.json() as { grantedPermissions: string[] }).grantedPermissions, ['skills.read']);
    assert.equal((await app.request(`${base}/echa.sample.research-tools/skills/research-brief`, { headers })).status, 200);
    const deniedTool = await app.request(`${base}/echa.sample.research-tools/mcp-tools/echo`, { method: 'POST', headers,
      body: JSON.stringify({ args: { value: 'must-not-run' } }) });
    assert.equal(deniedTool.status, 403);
    assert.equal((await deniedTool.json() as { error: string }).error, 'PLUGIN_PERMISSION_DENIED');
    assert.equal(store.events(project.id).filter(event => event.type === 'plugin.tool-call').length, 0);
  } finally { app.dispose(); store.close(); }
});

test('plugin read permission cannot call an allowed MCP tool outside the configured agent read subset', async () => {
  useMcpFixture();
  process.env.ECHA_MCP_AGENT_READ_TOOLS = '';
  const { store, project, app, headers, base } = setup();
  try {
    assert.equal((await app.request(`${base}/install`, { method: 'POST', headers, body: JSON.stringify({ pluginId: 'echa.sample.research-tools' }) })).status, 201);
    assert.equal((await app.request(`${base}/echa.sample.research-tools/enable`, { method: 'POST', headers, body: JSON.stringify({ permissions: ['mcp.read'] }) })).status, 200);
    const response = await app.request(`${base}/echa.sample.research-tools/mcp-tools/echo`, {
      method: 'POST', headers, body: JSON.stringify({ args: { value: 'must-not-run' } })
    });
    assert.equal(response.status, 403);
    assert.equal((await response.json() as { error: string }).error, 'MCP_TOOL_DENIED');
    assert.equal(store.events(project.id).filter(event => event.type === 'plugin.tool-call').length, 0);
  } finally { app.dispose(); store.close(); }
});

test('failed plugin update rolls back metadata and activation; successful update requires re-approval', async () => {
  const { store, app, headers, base } = setup();
  try {
    assert.equal((await app.request(`${base}/install`, { method: 'POST', headers, body: JSON.stringify({ pluginId: 'echa.sample.research-tools', version: '1.0.0' }) })).status, 201);
    assert.equal((await app.request(`${base}/echa.sample.research-tools/enable`, { method: 'POST', headers, body: JSON.stringify({ permissions: ['mcp.read', 'skills.read'] }) })).status, 200);
    store.db.exec(`CREATE TRIGGER reject_plugin_update BEFORE INSERT ON events WHEN NEW.type='plugin.updated' BEGIN SELECT RAISE(ABORT,'injected update failure'); END`);
    const failed = await app.request(`${base}/echa.sample.research-tools/update`, { method: 'POST', headers, body: JSON.stringify({ version: '1.1.0' }) });
    assert.equal(failed.status, 409);
    const unchanged = await app.request(base, { headers });
    const existing = (await unchanged.json() as { plugins: Array<{ version: string; status: string; manifestSha256: string }> }).plugins[0]!;
    assert.equal(existing.version, '1.0.0');
    assert.equal(existing.status, 'enabled');
    assert.match(existing.manifestSha256, /^[a-f0-9]{64}$/);
    store.db.exec('DROP TRIGGER reject_plugin_update');

    const updated = await app.request(`${base}/echa.sample.research-tools/update`, { method: 'POST', headers, body: JSON.stringify({ version: '1.1.0' }) });
    assert.equal(updated.status, 200);
    const plugin = (await updated.json()) as { version: string; status: string };
    assert.equal(plugin.version, '1.1.0');
    assert.equal(plugin.status, 'disabled');
    const plugins = await app.request(base, { headers });
    assert.deepEqual(((await plugins.json()) as { plugins: Array<{ grantedPermissions: string[] }> }).plugins[0]?.grantedPermissions, []);
    assert.equal((await app.request(`${base}/echa.sample.research-tools/skills/research-brief`, { headers })).status, 403);
  } finally { app.dispose(); store.close(); }
});
